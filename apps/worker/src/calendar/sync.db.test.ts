import { CALENDAR_AGENT_KEY, CALENDAR_RESOURCE, type CalendarWarning } from '@iconweave/contracts';
import { calendarEventId, calendarWritePayload, desiredCalendarEvent, idempotencyKey } from '@iconweave/core';
import { and, eq, schema, seedOwner } from '@iconweave/database';
import { closeManually, GoogleCalendarProvider, setEmergencyStop, ToolGateway } from '@iconweave/integrations';
import { FakeGoogleCalendar } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CALENDAR_CREDENTIALS, type CalendarSetup, calendarSyncFor, grantCalendar, queueCalendarRun } from '../testing/calendar-bench.js';
import { databaseText, type FicBench, startFicBench } from '../testing/fic-bench.js';

// Sincronizzazione del calendario su PostgreSQL reale, contro il Google Calendar finto (nessuna rete, nessun servizio
// vero di Google). Il Governor non si simula: le capability si concedono come dalla pagina Impostazioni. Ogni prova ha
// la sua azienda. ID dei test dal catalogo della baseline (sezione 27) dove corrispondono.

const { calendarSyncRuns, calendarEventLinks, deadlines, externalActionLedger, auditEvents } = schema;

let bench: FicBench;

beforeAll(async () => {
  bench = await startFicBench();
});

afterAll(async () => {
  await bench?.close();
});

beforeEach(() => {
  bench.clock.set('2026-11-14T08:00:00.000Z');
});

async function company(grant: 'all' | 'reads' | 'none' = 'all'): Promise<{ org: string; user: string }> {
  const suffix = Math.random().toString(36).slice(2, 8);
  const seeded = await seedOwner(bench.db, { organizationName: `Calendario ${suffix}`, email: `${suffix}@example.test`, fullName: 'C' });
  if (grant !== 'none') await grantCalendar(bench, seeded.organizationId, seeded.userId, { writes: grant === 'all' });
  return { org: seeded.organizationId, user: seeded.userId };
}

async function deadline(org: string, fields: { title?: string; dueOn?: string; noticeDays?: number } = {}): Promise<string> {
  const now = bench.clock.now().toISOString();
  const [row] = await bench.db
    .insert(deadlines)
    .values({
      organizationId: org,
      kind: 'manual',
      title: fields.title ?? 'Rinnovo dominio',
      dueOn: fields.dueOn ?? '2026-12-01',
      noticeDays: fields.noticeDays ?? 7,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: deadlines.id });
  if (!row) throw new Error('Scadenza non creata');
  return row.id;
}

async function syncOnce(org: string, setup: CalendarSetup, user: string | null = null) {
  const runId = await queueCalendarRun(bench, org, user);
  const row = await setup.sync.run({ organizationId: org, runId });
  if (!row) throw new Error('Esecuzione non trovata');
  return row;
}

const linkOf = async (org: string, deadlineId: string) => {
  const [link] = await bench.db.select().from(calendarEventLinks).where(and(eq(calendarEventLinks.organizationId, org), eq(calendarEventLinks.deadlineId, deadlineId)));
  return link;
};
const ledgerOf = (org: string) => bench.db.select().from(externalActionLedger).where(eq(externalActionLedger.organizationId, org));
const warningsOf = (row: { warnings: unknown }) => row.warnings as CalendarWarning[];

describe('permessi e arresto di emergenza', () => {
  it('senza capability ⇒ «permesso mancante», nessuna richiesta al calendario', async () => {
    const { org, user } = await company('none');
    await deadline(org);
    const setup = calendarSyncFor(bench);
    const row = await syncOnce(org, setup, user);
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'DENIED', ruleCode: 'CAPABILITY_MISSING' });
    expect(row.message).toContain('Impostazioni');
    expect(setup.service.requests).toHaveLength(0);
    expect(await ledgerOf(org)).toHaveLength(0);
  });

  it('T03: la sola capability di lettura (L0) non basta per scrivere: letture sì, scritture negate', async () => {
    const { org } = await company('reads');
    await deadline(org);
    const setup = calendarSyncFor(bench);
    const row = await syncOnce(org, setup);
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'DENIED', ruleCode: 'CAPABILITY_MISSING' });
    expect(setup.service.requestsTo('list')).toHaveLength(1);
    expect(setup.service.writeRequests).toHaveLength(0);
    expect(await ledgerOf(org)).toHaveLength(0);
    const [only] = await bench.db.select().from(calendarEventLinks).where(eq(calendarEventLinks.organizationId, org));
    expect(only).toMatchObject({ status: 'pending', pendingActionId: null, eventState: null });
  });

  it('T07: arresto di emergenza prima ⇒ nessuna richiesta; a metà ⇒ ci si ferma alla prossima azione e lo si dice', async () => {
    const { org, user } = await company();
    const first = await deadline(org, { dueOn: '2026-11-20' });
    const second = await deadline(org, { dueOn: '2026-11-25' });
    await setEmergencyStop(bench.db, { organizationId: org, userId: user, active: true, reason: 'Prova', now: bench.clock.now() });
    const setup = calendarSyncFor(bench, { writePauseMs: 1 });
    const before = await syncOnce(org, setup);
    expect(before).toMatchObject({ status: 'failed', outcomeCode: 'DENIED', ruleCode: 'EMERGENCY_STOP' });
    expect(before.message).toContain('Arresto di emergenza');
    expect(setup.service.requests).toHaveLength(0);

    await setEmergencyStop(bench.db, { organizationId: org, userId: user, active: false, reason: 'Ripresa', now: bench.clock.now() });
    // L'arresto scatta tra la prima e la seconda scrittura (durante la pausa tra le due).
    setup.onSleep.hook = async () => {
      await setEmergencyStop(bench.db, { organizationId: org, userId: user, active: true, reason: 'A metà', now: bench.clock.now() });
    };
    const middle = await syncOnce(org, setup);
    expect(middle).toMatchObject({ status: 'failed', outcomeCode: 'DENIED', ruleCode: 'EMERGENCY_STOP', eventsCreated: 1 });
    expect(setup.service.requestsTo('insert')).toHaveLength(1);
    expect(await linkOf(org, first)).toMatchObject({ status: 'synced', eventState: 'present', pendingActionId: null });
    expect(await linkOf(org, second)).toMatchObject({ status: 'pending', eventState: null, pendingActionId: null });

    await setEmergencyStop(bench.db, { organizationId: org, userId: user, active: false, reason: 'Ripresa', now: bench.clock.now() });
    const after = await syncOnce(org, setup);
    expect(after).toMatchObject({ status: 'completed', eventsCreated: 1, eventsUnchanged: 1 });
    expect(setup.service.activeEvents).toHaveLength(2);
  });

  it('non configurato ⇒ chiusa «non configurato» senza azioni né richieste', async () => {
    const { org } = await company();
    await deadline(org);
    const setup = calendarSyncFor(bench, { configured: false });
    const row = await syncOnce(org, setup);
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'NOT_CONFIGURED' });
    expect(row.message).toContain('GCAL_');
    expect(setup.service.requests).toHaveLength(0);
    const audit = await bench.db.select().from(auditEvents).where(and(eq(auditEvents.organizationId, org), eq(auditEvents.kind, 'governor_decision')));
    expect(audit.filter((a) => a.operationType?.startsWith('calendar.'))).toHaveLength(0);
  });
});

describe('creazione, aggiornamento, annullamento', () => {
  it('T01: crea gli eventi delle scadenze aperte (L1, ledger COMPLETED); una seconda volta non scrive nulla', async () => {
    const { org, user } = await company();
    const a = await deadline(org, { title: 'Pagamento F24', dueOn: '2026-11-16' });
    const b = await deadline(org, { title: 'Rinnovo hosting', dueOn: '2027-01-10', noticeDays: 30 });
    const setup = calendarSyncFor(bench);
    const row = await syncOnce(org, setup, user);
    expect(row).toMatchObject({ status: 'completed', deadlinesExamined: 2, eventsCreated: 2, eventsUnchanged: 0, writeErrors: 0 });
    const event = setup.service.event(calendarEventId(a));
    expect(event).toMatchObject({
      summary: 'Pagamento F24',
      start: { date: '2026-11-16' },
      end: { date: '2026-11-17' },
      transparency: 'transparent',
      extendedProperties: { private: { iconweaveDeadline: a } },
    });
    expect(event?.attendees).toBeUndefined();
    // 30 giorni di preavviso: oltre il limite dei promemoria di Google (4 settimane) ⇒ nessun promemoria.
    expect(setup.service.event(calendarEventId(b))?.reminders).toEqual({ useDefault: false, overrides: [] });
    expect(await linkOf(org, a)).toMatchObject({ status: 'synced', eventState: 'present', actionSeq: 1, pendingActionId: null });
    const ledger = await ledgerOf(org);
    expect(ledger.map((r) => [r.operationType, r.status, r.riskLevel])).toEqual([
      ['calendar.event.create', 'COMPLETED', 'L1'],
      ['calendar.event.create', 'COMPLETED', 'L1'],
    ]);
    expect(ledger.every((r) => (r.payload as { calendarId: string }).calendarId === CALENDAR_RESOURCE)).toBe(true);

    const again = await syncOnce(org, setup);
    expect(again).toMatchObject({ status: 'completed', eventsCreated: 0, eventsUpdated: 0, eventsUnchanged: 2 });
    expect(setup.service.writeRequests).toHaveLength(2);
    expect(await ledgerOf(org)).toHaveLength(2);
  });

  it('data o titolo cambiati ⇒ aggiornamento (non una modifica manuale); chiusa o annullata ⇒ evento annullato', async () => {
    const { org } = await company();
    const a = await deadline(org, { dueOn: '2026-11-20' });
    const b = await deadline(org, { dueOn: '2026-11-21' });
    const setup = calendarSyncFor(bench);
    await syncOnce(org, setup);
    await bench.db.update(deadlines).set({ dueOn: '2026-11-27', title: 'Rinnovo dominio (spostato)' }).where(eq(deadlines.id, a));
    const now = bench.clock.now().toISOString();
    await bench.db
      .update(deadlines)
      .set({ status: 'closed', closedAt: now, closureEvidence: 'Pagato' })
      .where(eq(deadlines.id, b));
    const row = await syncOnce(org, setup);
    expect(row).toMatchObject({ status: 'completed', eventsUpdated: 1, eventsCancelled: 1, manualChangesRestored: 0 });
    expect(setup.service.event(calendarEventId(a))).toMatchObject({ status: 'confirmed', summary: 'Rinnovo dominio (spostato)', start: { date: '2026-11-27' } });
    expect(setup.service.event(calendarEventId(b))?.status).toBe('cancelled');
    expect(await linkOf(org, b)).toMatchObject({ status: 'synced', eventState: 'absent', manualChangeKind: null });
    expect(setup.service.requestsTo('update')[0]?.url.searchParams.get('sendUpdates')).toBe('none');
    // Già annullato: la volta dopo nessuna scrittura.
    const again = await syncOnce(org, setup);
    expect(again).toMatchObject({ eventsCancelled: 0, eventsUnchanged: 2 });
  });

  it('spostato, modificato o cancellato a mano ⇒ ripristinato e segnalato; ricomparso dopo l\'annullamento ⇒ annullato', async () => {
    const { org } = await company();
    const moved = await deadline(org, { dueOn: '2026-11-20' });
    const edited = await deadline(org, { dueOn: '2026-11-21' });
    const deleted = await deadline(org, { dueOn: '2026-11-22' });
    const closed = await deadline(org, { dueOn: '2026-11-23' });
    const setup = calendarSyncFor(bench);
    await syncOnce(org, setup);
    await bench.db.update(deadlines).set({ status: 'cancelled' }).where(eq(deadlines.id, closed));
    await syncOnce(org, setup);

    // Spostato lontano (fuori dalla finestra di lettura: si legge per identificativo), modificato, cancellato, ricomparso.
    setup.service.moveManually(calendarEventId(moved), '2027-06-01');
    setup.service.editManually(calendarEventId(edited), { summary: 'Titolo cambiato a mano' });
    setup.service.deleteManually(calendarEventId(deleted));
    setup.service.editManually(calendarEventId(closed), { status: 'confirmed' });
    const row = await syncOnce(org, setup);
    expect(row).toMatchObject({ status: 'completed', manualChangesRestored: 4, eventsUpdated: 3, eventsCancelled: 1 });
    expect(setup.service.event(calendarEventId(moved))?.start).toEqual({ date: '2026-11-20' });
    expect(setup.service.event(calendarEventId(edited))?.summary).toBe('Rinnovo dominio');
    expect(setup.service.event(calendarEventId(deleted))?.status).toBe('confirmed');
    expect(setup.service.event(calendarEventId(closed))?.status).toBe('cancelled');
    expect(await linkOf(org, moved)).toMatchObject({ status: 'restored', manualChangeKind: 'moved' });
    expect(await linkOf(org, edited)).toMatchObject({ status: 'restored', manualChangeKind: 'modified' });
    expect(await linkOf(org, deleted)).toMatchObject({ status: 'restored', manualChangeKind: 'deleted' });
    expect(await linkOf(org, closed)).toMatchObject({ status: 'restored', manualChangeKind: 'reappeared', eventState: 'absent' });
    expect(warningsOf(row).filter((w) => w.code === 'MANUAL_CHANGE_RESTORED')).toHaveLength(4);
    expect(setup.service.requestsTo('get').length).toBeGreaterThanOrEqual(1);
    // Ripristinato: la volta dopo resta segnalato, senza scritture.
    const again = await syncOnce(org, setup);
    expect(again).toMatchObject({ eventsUnchanged: 4, manualChangesRestored: 0 });
    expect(await linkOf(org, moved)).toMatchObject({ status: 'restored' });
  });

  it('tetto di scritture per esecuzione ⇒ le altre rimandate con l\'avviso; la ripresa le completa', async () => {
    const { org } = await company();
    for (const day of ['2026-11-20', '2026-11-21', '2026-11-22']) await deadline(org, { dueOn: day });
    const setup = calendarSyncFor(bench, { maxWrites: 2 });
    const row = await syncOnce(org, setup);
    expect(row).toMatchObject({ status: 'completed', eventsCreated: 2, writesDeferred: 1 });
    expect(warningsOf(row).map((w) => w.code)).toContain('LIMIT_REACHED');
    const resume = await syncOnce(org, setup);
    expect(resume).toMatchObject({ status: 'completed', eventsCreated: 1, eventsUnchanged: 2, writesDeferred: 0 });
  });
});

describe('esiti incerti e riconciliazione con prova', () => {
  it('T06: timeout dopo l\'effetto ⇒ UNKNOWN, sincronizzazione fermata, nessun doppio evento; si esce solo con la prova', async () => {
    const { org } = await company();
    const id = await deadline(org);
    const setup = calendarSyncFor(bench);
    setup.service.script({ on: 'insert', kind: 'effect_then_hang' });
    const first = await syncOnce(org, setup);
    expect(first).toMatchObject({ status: 'failed', outcomeCode: 'UNCERTAIN', actionsUncertain: 1 });
    const link = await linkOf(org, id);
    expect(link).toMatchObject({ status: 'uncertain', eventState: null });
    expect(link?.pendingActionId).toBe(`calendar:create:${id}:1`);
    const [unknown] = await ledgerOf(org);
    expect(unknown).toMatchObject({ status: 'UNKNOWN', logicalActionId: `calendar:create:${id}:1` });
    expect(setup.service.activeEvents).toHaveLength(1);

    const second = await syncOnce(org, setup);
    expect(second).toMatchObject({ status: 'completed', actionsReconciled: 1, eventsCreated: 0, eventsUnchanged: 1 });
    expect(warningsOf(second).map((w) => w.code)).toContain('ACTION_RECONCILED');
    const [reconciled] = await ledgerOf(org);
    expect(reconciled).toMatchObject({ status: 'COMPLETED', id: unknown?.id });
    expect(reconciled?.reconciliationEvidence).toMatchObject({ verification: 'found', eventFound: true, deadlineRefMatches: true, method: 'events.get' });
    expect(await linkOf(org, id)).toMatchObject({ status: 'synced', eventState: 'present', pendingActionId: null, actionSeq: 1 });
    // Una sola richiesta di inserimento, un solo evento, nessuna nuova chiave.
    expect(setup.service.requestsTo('insert')).toHaveLength(1);
    expect(setup.service.activeEvents).toHaveLength(1);
    expect(await ledgerOf(org)).toHaveLength(1);
  });

  it('timeout senza effetto ⇒ UNKNOWN; la prova dice «assente» e l\'azione riparte correttamente con un numero nuovo', async () => {
    const { org } = await company();
    const id = await deadline(org);
    const setup = calendarSyncFor(bench);
    setup.service.script({ on: 'insert', kind: 'hang' });
    expect(await syncOnce(org, setup)).toMatchObject({ status: 'failed', outcomeCode: 'UNCERTAIN' });
    expect(setup.service.activeEvents).toHaveLength(0);
    const second = await syncOnce(org, setup);
    expect(second).toMatchObject({ status: 'completed', actionsReconciled: 1, eventsCreated: 1 });
    const ledger = await ledgerOf(org);
    expect(ledger.map((r) => [r.logicalActionId, r.status]).sort()).toEqual([
      [`calendar:create:${id}:1`, 'FAILED'],
      [`calendar:create:${id}:2`, 'COMPLETED'],
    ]);
    expect(ledger.find((r) => r.status === 'FAILED')?.reconciliationEvidence).toMatchObject({ verification: 'absent', eventFound: false });
    expect(setup.service.activeEvents).toHaveLength(1);
  });

  it('lettura di prova non riuscita ⇒ resta incerto, nessuna scrittura su quella scadenza; le altre proseguono', async () => {
    const { org } = await company();
    const stuck = await deadline(org, { dueOn: '2026-11-20' });
    const setup = calendarSyncFor(bench);
    setup.service.script({ on: 'insert', kind: 'effect_then_network' });
    expect(await syncOnce(org, setup)).toMatchObject({ outcomeCode: 'UNCERTAIN' });
    const other = await deadline(org, { dueOn: '2026-11-21' });
    setup.service.script({ on: 'get', kind: 'network' });
    const row = await syncOnce(org, setup);
    expect(row).toMatchObject({ status: 'completed', actionsUncertain: 1, eventsCreated: 1 });
    expect(warningsOf(row).map((w) => w.code)).toContain('RECONCILIATION_INCONCLUSIVE');
    expect(await linkOf(org, stuck)).toMatchObject({ status: 'uncertain' });
    expect(await linkOf(org, other)).toMatchObject({ status: 'synced' });
    expect(setup.service.requestsTo('insert')).toHaveLength(2);
  });

  it('arresto di emergenza con un\'azione incerta: la riconciliazione (una verifica) si fa, le azioni no', async () => {
    const { org, user } = await company();
    const id = await deadline(org);
    const setup = calendarSyncFor(bench);
    setup.service.script({ on: 'insert', kind: 'effect_then_hang' });
    await syncOnce(org, setup);
    await setEmergencyStop(bench.db, { organizationId: org, userId: user, active: true, reason: 'Prova', now: bench.clock.now() });
    const row = await syncOnce(org, setup);
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'DENIED', ruleCode: 'EMERGENCY_STOP', actionsReconciled: 1 });
    expect(await linkOf(org, id)).toMatchObject({ status: 'synced', eventState: 'present' });
    expect(setup.service.requestsTo('list')).toHaveLength(1);
  });

  it('chiusa a mano «avvenuto» dopo una verifica non conclusa ⇒ la sincronizzazione riprende senza un secondo evento', async () => {
    const { org, user } = await company();
    const id = await deadline(org);
    const setup = calendarSyncFor(bench);
    setup.service.script({ on: 'insert', kind: 'effect_then_hang' });
    expect(await syncOnce(org, setup)).toMatchObject({ outcomeCode: 'UNCERTAIN' });
    const [unknown] = await ledgerOf(org);
    // verifica del proprietario: la lettura dell'evento non riesce ⇒ «non concluso», resta incerta
    setup.service.script({ on: 'get', kind: 'network' });
    expect((await setup.gateway.reconcile(org, unknown?.id ?? '')).status).toBe('UNKNOWN');
    await closeManually(bench.db, {
      organizationId: org,
      userId: user,
      ledgerId: unknown?.id ?? '',
      outcome: 'occurred',
      checked: 'Calendario dedicato aperto nel browser: evento presente nel giorno della scadenza',
      remoteReference: calendarEventId(id),
      now: bench.clock.now(),
    });
    const next = await syncOnce(org, setup);
    expect(next).toMatchObject({ status: 'completed', eventsCreated: 0, actionsUncertain: 0 });
    expect(await linkOf(org, id)).toMatchObject({ status: 'synced', eventState: 'present', pendingActionId: null, actionSeq: 1 });
    expect(setup.service.requestsTo('insert')).toHaveLength(1);
    expect(setup.service.activeEvents).toHaveLength(1);
    expect((await ledgerOf(org)).map((r) => [r.logicalActionId, r.status])).toEqual([[`calendar:create:${id}:1`, 'COMPLETED']]);
    // e la volta dopo resta allineata
    expect(await syncOnce(org, setup)).toMatchObject({ status: 'completed', eventsCreated: 0, eventsUnchanged: 1 });
  });

  it('chiusa a mano «non avvenuto» ⇒ la scadenza riprende con una nuova azione logica e un solo evento', async () => {
    const { org, user } = await company();
    const id = await deadline(org);
    const setup = calendarSyncFor(bench);
    setup.service.script({ on: 'insert', kind: 'hang' });
    expect(await syncOnce(org, setup)).toMatchObject({ outcomeCode: 'UNCERTAIN' });
    const [unknown] = await ledgerOf(org);
    setup.service.script({ on: 'get', kind: 'network' });
    expect((await setup.gateway.reconcile(org, unknown?.id ?? '')).status).toBe('UNKNOWN');
    await closeManually(bench.db, {
      organizationId: org,
      userId: user,
      ledgerId: unknown?.id ?? '',
      outcome: 'not_occurred',
      checked: 'Calendario dedicato aperto nel browser: nessun evento nel giorno della scadenza',
      duplicatePrevention: "L'identificativo dell'evento deriva dalla scadenza: un evento già presente non si duplica",
      now: bench.clock.now(),
    });
    const next = await syncOnce(org, setup);
    expect(next).toMatchObject({ status: 'completed', eventsCreated: 1, actionsUncertain: 0 });
    expect((await ledgerOf(org)).map((r) => [r.logicalActionId, r.status]).sort()).toEqual([
      [`calendar:create:${id}:1`, 'FAILED'],
      [`calendar:create:${id}:2`, 'COMPLETED'],
    ]);
    expect(await linkOf(org, id)).toMatchObject({ status: 'synced', eventState: 'present', pendingActionId: null, actionSeq: 2 });
    expect(setup.service.activeEvents).toHaveLength(1);
  });

  it('T05: worker fermato durante la scrittura (lease scaduto) ⇒ UNKNOWN, prova «assente», nuova azione; nessun doppio evento', async () => {
    const { org } = await company();
    const id = await deadline(org);
    const service = new FakeGoogleCalendar(CALENDAR_CREDENTIALS);
    // Primo esecutore: la richiesta di inserimento resta appesa (il worker «si ferma»); tempi lunghi, così non scade da sé.
    const slowProvider = new GoogleCalendarProvider({ credentials: CALENDAR_CREDENTIALS, fetch: service.fetch, timeoutMs: 1500, now: () => bench.clock.now().getTime() });
    const slow = calendarSyncFor(bench, {
      service,
      executorId: 'worker-fermo',
      gateway: new ToolGateway({ db: bench.db, providers: [slowProvider], executorId: 'worker-fermo', clock: bench.clock, timeoutMs: 5000 }),
    });
    service.script({ on: 'insert', kind: 'hang' });
    const runId = await queueCalendarRun(bench, org, null);
    const dangling = slow.sync.run({ organizationId: org, runId });
    for (let i = 0; i < 100 && service.requestsTo('insert').length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    expect(service.requestsTo('insert')).toHaveLength(1);
    const [executing] = await ledgerOf(org);
    expect(executing).toMatchObject({ status: 'EXECUTING', leaseOwner: 'worker-fermo' });

    // Cinque minuti dopo: lease e segni di vita scaduti. Un altro esecutore riprende.
    bench.clock.advance(300_000);
    const other = calendarSyncFor(bench, { service, executorId: 'worker-2' });
    const row = await syncOnce(org, other);
    expect(row).toMatchObject({ status: 'completed', actionsReconciled: 1, eventsCreated: 1 });
    const ledger = await ledgerOf(org);
    expect(ledger.map((r) => [r.logicalActionId, r.status]).sort()).toEqual([
      [`calendar:create:${id}:1`, 'FAILED'],
      [`calendar:create:${id}:2`, 'COMPLETED'],
    ]);
    // La risposta tardiva del primo esecutore non cambia nulla: un solo evento, esito già definito.
    expect((await dangling)?.status).toBe('failed');
    expect(service.activeEvents).toHaveLength(1);
    expect(await linkOf(org, id)).toMatchObject({ status: 'synced', actionSeq: 2, pendingActionId: null });
  });

  it('azione prenotata nel ledger e mai reclamata ⇒ portata a termine con la stessa azione logica e lo stesso payload', async () => {
    const { org } = await company();
    const id = await deadline(org);
    const setup = calendarSyncFor(bench);
    setup.service.script({ on: 'insert', kind: 'status', status: 400, reason: 'invalid' });
    expect(await syncOnce(org, setup)).toMatchObject({ status: 'completed', writeErrors: 1 });
    expect(await linkOf(org, id)).toMatchObject({ status: 'error', errorCode: 'REQUEST_REJECTED' });
    // Come se un worker si fosse fermato tra la prenotazione nel ledger e il reclamo: riga PENDING, azione in volo.
    const [failed] = await ledgerOf(org);
    const logicalActionId = `calendar:create:${id}:2`;
    await bench.db.insert(externalActionLedger).values({
      organizationId: org,
      logicalActionId,
      idempotencyKey: idempotencyKey({ organizationId: org, logicalActionId, operationType: failed!.operationType, payloadHash: failed!.payloadHash }),
      operationType: failed!.operationType,
      provider: failed!.provider,
      agentId: failed!.agentId,
      payload: failed!.payload,
      payloadHash: failed!.payloadHash,
      riskLevel: failed!.riskLevel,
      policyVersion: failed!.policyVersion,
    });
    await bench.db
      .update(calendarEventLinks)
      .set({ status: 'pending', actionSeq: 2, pendingActionId: logicalActionId, pendingSince: bench.clock.now().toISOString(), errorCode: null, errorMessage: null })
      .where(eq(calendarEventLinks.deadlineId, id));
    const row = await syncOnce(org, setup);
    expect(row).toMatchObject({ status: 'completed', eventsCreated: 1, eventsUnchanged: 1 });
    const ledger = await ledgerOf(org);
    expect(ledger.find((r) => r.logicalActionId === logicalActionId)).toMatchObject({ status: 'COMPLETED', attemptCount: 1 });
    expect(ledger).toHaveLength(2);
    expect(await linkOf(org, id)).toMatchObject({ status: 'synced', actionSeq: 2, pendingActionId: null });
    expect(setup.service.activeEvents).toHaveLength(1);
  });

  it('azione in volo senza riga nel ledger: recente ⇒ in corso altrove; vecchia ⇒ chiusa e ripresa', async () => {
    const { org } = await company();
    const id = await deadline(org);
    const setup = calendarSyncFor(bench);
    await bench.db.insert(calendarEventLinks).values({
      organizationId: org,
      deadlineId: id,
      eventId: calendarEventId(id),
      actionSeq: 1,
      pendingActionId: `calendar:create:${id}:1`,
      pendingSince: bench.clock.now().toISOString(),
    });
    const recent = await syncOnce(org, setup);
    expect(recent).toMatchObject({ status: 'completed', eventsCreated: 0 });
    expect(warningsOf(recent).map((w) => w.code)).toContain('ACTION_IN_PROGRESS');
    expect(setup.service.writeRequests).toHaveLength(0);
    bench.clock.advance(600_000);
    const later = await syncOnce(org, setup);
    expect(later).toMatchObject({ status: 'completed', eventsCreated: 1 });
    expect(await linkOf(org, id)).toMatchObject({ status: 'synced', actionSeq: 2 });
  });
});

describe('consegne ripetute, conflitti, limiti, credenziali', () => {
  it('T04: lavoro consegnato due volte in parallelo (due esecutori) ⇒ un solo evento per scadenza', async () => {
    const { org } = await company();
    await deadline(org, { dueOn: '2026-11-20' });
    await deadline(org, { dueOn: '2026-11-21' });
    const service = new FakeGoogleCalendar(CALENDAR_CREDENTIALS);
    const one = calendarSyncFor(bench, { service, executorId: 'worker-1' });
    const two = calendarSyncFor(bench, { service, executorId: 'worker-2' });
    const runId = await queueCalendarRun(bench, org, null);
    const [a, b] = await Promise.all([
      one.sync.run({ organizationId: org, runId }),
      two.sync.run({ organizationId: org, runId }),
    ]);
    // Uno dei due la esegue; l'altro la trova già in corso (o conclusa) e non fa nulla.
    expect([a?.status, b?.status]).toContain('completed');
    const [final] = await bench.db.select().from(calendarSyncRuns).where(eq(calendarSyncRuns.id, runId));
    expect(final).toMatchObject({ status: 'completed', eventsCreated: 2 });
    expect(service.requestsTo('insert')).toHaveLength(2);
    expect(service.activeEvents).toHaveLength(2);
    // Due sincronizzazioni diverse della stessa azienda: una sola in corso alla volta.
    const r1 = await queueCalendarRun(bench, org, null);
    await bench.db.update(calendarSyncRuns).set({ status: 'running', startedAt: bench.clock.now().toISOString(), heartbeatAt: bench.clock.now().toISOString(), executor: 'altro' }).where(eq(calendarSyncRuns.id, r1));
    const [r2] = await bench.db
      .insert(calendarSyncRuns)
      .values({ organizationId: org, trigger: 'schedule', requestedAt: bench.clock.now().toISOString() })
      .returning({ id: calendarSyncRuns.id });
    expect(await one.sync.run({ organizationId: org, runId: r2!.id })).toMatchObject({ status: 'skipped', outcomeCode: 'ALREADY_RUNNING' });
  });

  it('stessa azione logica con un payload diverso ⇒ conflitto, nessun secondo effetto', async () => {
    const { org } = await company();
    const id = await deadline(org);
    const setup = calendarSyncFor(bench);
    const desired = desiredCalendarEvent({ id, kind: 'manual', title: 'Rinnovo dominio', dueOn: '2026-12-01', noticeDays: 7, status: 'open' });
    const action = (title: string) => ({
      organizationId: org,
      agentKey: CALENDAR_AGENT_KEY,
      logicalActionId: `calendar:create:${id}:1`,
      operationType: 'calendar.event.create',
      payload: calendarWritePayload('create', CALENDAR_RESOURCE, { ...desired!, title }),
      maxCostCents: 0,
    });
    expect(await setup.gateway.execute(org, action('Uno'))).toMatchObject({ status: 'COMPLETED' });
    expect(await setup.gateway.execute(org, action('Due'))).toMatchObject({ status: 'CONFLICT' });
    expect(await setup.gateway.execute(org, action('Uno'))).toMatchObject({ status: 'COMPLETED', replayed: true });
    expect(setup.service.requestsTo('insert')).toHaveLength(1);
    expect(setup.service.event(calendarEventId(id))?.summary).toBe('Uno');
  });

  it('evento con invitati ⇒ con capability L1 negato, con L2 REQUIRE_APPROVAL: mai eseguito, nessuna riga nel ledger', async () => {
    const { org, user } = await company();
    const id = await deadline(org);
    const setup = calendarSyncFor(bench);
    const desired = desiredCalendarEvent({ id, kind: 'manual', title: 'Riunione', dueOn: '2026-12-01', noticeDays: 7, status: 'open' });
    const action = {
      organizationId: org,
      agentKey: CALENDAR_AGENT_KEY,
      logicalActionId: `calendar:create:${id}:9`,
      operationType: 'calendar.event.create',
      payload: { ...calendarWritePayload('create', CALENDAR_RESOURCE, desired!), attendees: ['cliente@example.com'] },
      maxCostCents: 0,
    };
    expect(await setup.gateway.execute(org, action)).toMatchObject({ status: 'DENIED', decision: { ruleCode: 'CAPABILITY_LEVEL_EXCEEDED' } });
    const other = await company('none');
    await grantCalendar(bench, other.org, other.user, { writeLevel: 'L2' });
    const result = await setup.gateway.execute(other.org, { ...action, organizationId: other.org });
    expect(result).toMatchObject({ status: 'APPROVAL_REQUIRED', decision: { level: 'L2', outcome: 'REQUIRE_APPROVAL' } });
    expect(setup.service.requests).toHaveLength(0);
    expect(await ledgerOf(org)).toHaveLength(0);
    expect(await ledgerOf(other.org)).toHaveLength(0);
    void user;
  });

  it('identificativo occupato da un evento non nostro ⇒ nessuna scrittura, segnalato (nell\'elenco e fuori finestra)', async () => {
    const { org } = await company();
    const inWindow = await deadline(org, { dueOn: '2026-11-20' });
    const outside = await deadline(org, { dueOn: '2026-11-21' });
    const setup = calendarSyncFor(bench);
    setup.service.put({ id: calendarEventId(inWindow), status: 'confirmed', summary: 'Mio', start: { date: '2026-11-20' }, end: { date: '2026-11-21' } });
    setup.service.put({ id: calendarEventId(outside), status: 'confirmed', summary: 'Altro', start: { date: '2028-01-01' }, end: { date: '2028-01-02' } });
    const row = await syncOnce(org, setup);
    expect(row).toMatchObject({ status: 'completed', eventsCreated: 0, writeErrors: 2 });
    expect(warningsOf(row).filter((w) => w.code === 'EVENT_ID_CONFLICT')).toHaveLength(2);
    expect(await linkOf(org, inWindow)).toMatchObject({ status: 'error', errorCode: 'EVENT_ID_CONFLICT' });
    expect(await linkOf(org, outside)).toMatchObject({ status: 'error', errorCode: 'EVENT_ID_CONFLICT' });
    // Il 409 dell'inserimento è un errore certo: nessun nuovo evento, quello non nostro resta com'è.
    expect(setup.service.requestsTo('insert')).toHaveLength(1);
    expect(setup.service.event(calendarEventId(outside))?.summary).toBe('Altro');
    expect(setup.service.requestsTo('update')).toHaveLength(0);
  });

  it('limiti di utilizzo ⇒ attesa chiesta dal servizio e nuovo tentativo (nuova azione logica)', async () => {
    const { org } = await company();
    const id = await deadline(org);
    const setup = calendarSyncFor(bench);
    setup.service.script(
      { on: 'list', kind: 'status', status: 429, retryAfter: '3', reason: 'rateLimitExceeded' },
      { on: 'insert', kind: 'status', status: 403, retryAfter: '7', reason: 'userRateLimitExceeded' },
    );
    const row = await syncOnce(org, setup);
    expect(row).toMatchObject({ status: 'completed', eventsCreated: 1 });
    expect(setup.sleeps).toEqual([3000, 7000]);
    const ledger = await ledgerOf(org);
    expect(ledger.map((r) => [r.logicalActionId, r.status]).sort()).toEqual([
      [`calendar:create:${id}:1`, 'FAILED'],
      [`calendar:create:${id}:2`, 'COMPLETED'],
    ]);
    // Attesa oltre il tetto ⇒ chiusa «limiti» senza aspettare.
    const other = await deadline(org, { dueOn: '2026-12-02' });
    setup.service.script({ on: 'insert', kind: 'status', status: 429, retryAfter: '9999' });
    expect(await syncOnce(org, setup)).toMatchObject({ status: 'failed', outcomeCode: 'RATE_LIMITED' });
    expect(await linkOf(org, other)).toMatchObject({ status: 'pending', pendingActionId: null });
  });

  it('richiesta mai partita (NOT_SENT, puntata 112) ⇒ sincronizzazione chiusa NOT_SENT, scadenza di nuovo da scrivere, nessuna azione incerta', async () => {
    const { org } = await company();
    const id = await deadline(org);
    await deadline(org, { dueOn: '2026-12-02' });
    const setup = calendarSyncFor(bench);
    setup.service.script({ on: 'insert', kind: 'not_sent', code: 'ENOTFOUND' });
    const row = await syncOnce(org, setup);
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'NOT_SENT', actionsUncertain: 0 });
    expect(row.message).toContain('la richiesta non è partita');
    // una sola scrittura tentata: senza rete le altre fallirebbero uguali
    expect(setup.service.requestsTo('insert')).toHaveLength(1);
    expect(setup.service.activeEvents).toHaveLength(0);
    expect(await linkOf(org, id)).toMatchObject({ status: 'pending', pendingActionId: null });
    const ledger = await ledgerOf(org);
    expect(ledger.filter((r) => r.status === 'UNKNOWN')).toHaveLength(0);
    expect(ledger.find((r) => r.logicalActionId === `calendar:create:${id}:1`)?.status).toBe('FAILED');
    // il giro dopo riprova con un'azione logica nuova
    expect(await syncOnce(org, setup)).toMatchObject({ status: 'completed', eventsCreated: 2 });
    expect((await ledgerOf(org)).find((r) => r.logicalActionId === `calendar:create:${id}:2`)?.status).toBe('COMPLETED');
  });

  it('token rifiutato ⇒ chiusa UNAUTHORIZED con un messaggio chiaro, nessuna scrittura, nessun segreto', async () => {
    const { org } = await company();
    await deadline(org);
    const setup = calendarSyncFor(bench);
    setup.service.revoked = true;
    const row = await syncOnce(org, setup);
    expect(row).toMatchObject({ status: 'failed', outcomeCode: 'UNAUTHORIZED' });
    expect(row.message).toContain('pnpm calendar:setup');
    expect(setup.service.writeRequests).toHaveLength(0);
    for (const secret of Object.values(CALENDAR_CREDENTIALS)) expect(JSON.stringify(row)).not.toContain(secret);
  });

  it('calendario cancellato o non creato dall\'app ⇒ chiusa CALENDAR_NOT_FOUND', async () => {
    const { org } = await company();
    await deadline(org);
    const setup = calendarSyncFor(bench);
    setup.service.calendars.delete(CALENDAR_CREDENTIALS.calendarId);
    expect(await syncOnce(org, setup)).toMatchObject({ status: 'failed', outcomeCode: 'CALENDAR_NOT_FOUND' });
  });

  it('isolamento: si sincronizzano solo le scadenze dell\'azienda della sincronizzazione', async () => {
    const a = await company();
    const b = await company();
    const mine = await deadline(a.org);
    const theirs = await deadline(b.org);
    const setup = calendarSyncFor(bench);
    const row = await syncOnce(a.org, setup);
    expect(row).toMatchObject({ deadlinesExamined: 1, eventsCreated: 1 });
    expect(setup.service.event(calendarEventId(mine))).toBeDefined();
    expect(setup.service.event(calendarEventId(theirs))).toBeUndefined();
    expect(await bench.db.select().from(calendarEventLinks).where(eq(calendarEventLinks.organizationId, b.org))).toHaveLength(0);
    // Il job con l'azienda sbagliata non trova la sincronizzazione.
    expect(await setup.sync.run({ organizationId: b.org, runId: row.id })).toBeNull();
  });

  it('nessun segreto né identificativo vero del calendario nel database (ledger, audit, registro) né nei log', async () => {
    const { org } = await company();
    await deadline(org, { dueOn: '2026-11-20' });
    await deadline(org, { dueOn: '2026-11-21' });
    const setup = calendarSyncFor(bench);
    setup.service.script({ on: 'insert', kind: 'status', status: 400, body: { error: { message: `rifiutato ${CALENDAR_CREDENTIALS.calendarId}` } } });
    await syncOnce(org, setup);
    setup.service.script({ on: 'insert', kind: 'effect_then_hang' });
    await syncOnce(org, setup);
    await syncOnce(org, setup);
    setup.service.revoked = true;
    setup.service.expireAccessTokens();
    await syncOnce(org, setup);
    const text = await databaseText(bench.db);
    for (const secret of Object.values(CALENDAR_CREDENTIALS)) {
      if (secret === CALENDAR_CREDENTIALS.clientId) continue;
      expect(text).not.toContain(secret);
      for (const log of setup.logs) expect(log).not.toContain(secret);
    }
    for (const token of setup.service.accessTokens) expect(text).not.toContain(token);
    expect(text).not.toContain('ya29.FINTO-calendario');
    expect(text).not.toContain(CALENDAR_CREDENTIALS.clientId);
  });
});
