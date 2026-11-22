import type {
  ErrorResponse,
  InitiativeDetailResponse,
  InitiativeJournalListResponse,
  InitiativeJournalWriteResponse,
  InitiativeListResponse,
} from '@iconweave/contracts';
import { applyInitiativeTransition, sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, missingId, NOW, startHarness } from '../testing/crm-harness.js';

// Diario delle iniziative via HTTP, su PostgreSQL reale (migrazione 0044): note, risultati e spese solo negli stati
// aperti, totale speso e residuo calcolati alla lettura (anche nell'elenco e nella scheda), costo massimo superato
// segnalato ma registrato, storno una volta sola anche in corsa, voce scritta durante un cambio di stato, isolamento tra
// aziende, consuntivo confrontato con il diario.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

type Write = InitiativeJournalWriteResponse & ErrorResponse;
type Journal = InitiativeJournalListResponse & ErrorResponse;

/** Oggi per l'API (orologio della prova, fuso Europe/Rome). */
const TODAY = NOW.slice(0, 10);

const READY = {
  kind: 'research',
  title: 'Prova di un assistente',
  objective: 'Capire se aiuta',
  responsibleAgentKey: 'rnd',
  alternatives: ['Non fare nulla', 'Comprarlo', 'Svilupparlo'],
  evidence: [{ source: 'Colloqui', certainty: 'fact' }],
  maxCostEur: '500',
  deadline: '2030-12-31',
  stopRule: 'Ci si ferma oltre 500 € o dopo due settimane senza risultati',
  completionCriterion: 'Tre prove riuscite',
};

async function create(body: Record<string, unknown> = {}, session?: string): Promise<InitiativeDetailResponse> {
  const reply = await api<InitiativeDetailResponse>('/initiatives', { body: { ...READY, ...body }, ...(session ? { session } : {}) });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

async function advance(initiative: InitiativeDetailResponse, steps: string[], extra: Record<string, unknown> = {}): Promise<InitiativeDetailResponse> {
  let current = initiative;
  for (const to of steps) {
    const reply = await api<InitiativeDetailResponse>(`/initiatives/${current.id}/transitions`, {
      body: { to, expectedVersion: current.version, reason: 'Motivo di prova', ...(to === 'COMPLETED' ? extra : {}) },
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    current = reply.body;
  }
  return current;
}

const TO_IN_PROGRESS = ['PROPOSED', 'EVALUATING', 'AUTHORIZED', 'IN_PROGRESS'];

/** Un'iniziativa in corso (strategica: non conta nel tetto della ricerca). */
const running = (body: Record<string, unknown> = {}) => create({ kind: 'strategic', ...body }).then((row) => advance(row, TO_IN_PROGRESS));

const post = (id: string, body: Record<string, unknown>, session?: string) =>
  api<Write>(`/initiatives/${id}/journal`, { body, ...(session ? { session } : {}) });
const reverse = (id: string, entryId: string, body: Record<string, unknown> = { reason: 'Fattura doppia' }, session?: string) =>
  api<Write>(`/initiatives/${id}/journal/${entryId}/reversal`, { body, ...(session ? { session } : {}) });
const journal = (id: string, query = '', session?: string) =>
  api<Journal>(`/initiatives/${id}/journal${query}`, session ? { session } : {});

async function spend(id: string, amountEur: string, text = 'Spesa'): Promise<InitiativeJournalWriteResponse> {
  const reply = await post(id, { kind: 'expense', text, amountEur, spentOn: TODAY });
  expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  return reply.body;
}

describe('scrittura', () => {
  it('senza sessione ⇒ 401', async () => {
    const ini = await running();
    expect((await api(`/initiatives/${ini.id}/journal`, { session: null })).status).toBe(401);
    expect((await api(`/initiatives/${ini.id}/journal`, { session: null, body: { kind: 'note', text: 'X' } })).status).toBe(401);
  });

  it('nota, risultato e spesa: 201 con la voce e il totale aggiornato', async () => {
    const ini = await running();
    const note = await post(ini.id, { kind: 'note', text: 'Primo colloquio fatto' });
    expect(note.status).toBe(201);
    expect(note.body.entry).toMatchObject({
      kind: 'note',
      text: 'Primo colloquio fatto',
      source: null,
      certainty: null,
      amountEur: null,
      spentOn: null,
      reversesId: null,
      reverses: null,
      reversedBy: null,
      createdBy: h.userA,
      createdAt: NOW,
      initiativeId: ini.id,
    });
    expect(note.body.spending).toEqual({
      spentEur: '0.00',
      expensesEur: '0.00',
      reversalsEur: '0.00',
      maxCostEur: '500.00',
      remainingEur: '500.00',
      overMaxCost: false,
      expenseCount: 0,
      reversedCount: 0,
    });
    const finding = await post(ini.id, { kind: 'finding', text: 'Due clienti su tre lo userebbero', source: 'Colloqui di novembre', certainty: 'inference' });
    expect(finding.status).toBe(201);
    expect(finding.body.entry).toMatchObject({ kind: 'finding', source: 'Colloqui di novembre', certainty: 'inference' });
    const spent = await spend(ini.id, '120.5', 'Licenza di prova');
    expect(spent.entry).toMatchObject({ kind: 'expense', amountEur: '120.50', spentOn: TODAY });
    expect(spent.spending).toMatchObject({ spentEur: '120.50', remainingEur: '379.50', overMaxCost: false, expenseCount: 1 });
  });

  it('una spesa oltre il costo massimo si registra lo stesso, e la risposta lo dice', async () => {
    const ini = await running();
    await spend(ini.id, '400');
    const over = await spend(ini.id, '100.01');
    expect(over.spending).toMatchObject({ spentEur: '500.01', remainingEur: '-0.01', overMaxCost: true });
  });

  // Il corpo risponde come per ogni altro indirizzo (`bodyInvalid`): 400 con i problemi in parole; il campo lo mette il
  // modulo dell'interfaccia, che controlla con lo stesso schema prima di inviare.
  it('forma: campi del tipo obbligatori, quelli degli altri tipi rifiutati, storno solo dal suo indirizzo ⇒ 400', async () => {
    const ini = await running();
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ kind: 'finding', text: 'X', certainty: 'fact' }, 'source'],
      [{ kind: 'expense', text: 'X', amountEur: '0', spentOn: TODAY }, 'amountEur'],
      [{ kind: 'expense', text: 'X', amountEur: '10', spentOn: '13/11/2026' }, 'spentOn'],
      [{ kind: 'note', text: '' }, 'text'],
      [{ kind: 'expense_reversal', text: 'X' }, 'kind'],
    ];
    for (const [body] of cases) {
      const reply = await post(ini.id, body);
      expect(reply.status, JSON.stringify(body)).toBe(400);
      expect(reply.body.code).toBe('REQUEST_INVALID');
      expect((reply.body as { issues?: string[] }).issues?.length).toBeGreaterThan(0);
    }
    expect((await post(ini.id, { kind: 'note', text: 'X', amountEur: '5' })).status).toBe(400);
    expect((await journal(ini.id)).body.total).toBe(0);
  });

  it('giorno della spesa nel futuro (fuso Europe/Rome dell’API) ⇒ 422 sul campo', async () => {
    const ini = await running();
    const reply = await post(ini.id, { kind: 'expense', text: 'Prenotata', amountEur: '10', spentOn: '2026-11-14' });
    expect(reply.status).toBe(422);
    expect(reply.body).toMatchObject({ code: 'INITIATIVE_JOURNAL_INVALID', field: 'spentOn' });
    expect((await post(ini.id, { kind: 'expense', text: 'Passata', amountEur: '10', spentOn: '2026-01-02' })).status).toBe(201);
  });

  it('diario chiuso prima dell’autorizzazione e dopo la chiusura ⇒ 409 con lo stato', async () => {
    const draft = await create({ kind: 'strategic' });
    const reply = await post(draft.id, { kind: 'note', text: 'Troppo presto' });
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'INITIATIVE_JOURNAL_CLOSED', status: 'DRAFT' });
    expect(reply.body.message).toContain('bozza');
    const evaluating = await advance(await create({ kind: 'strategic' }), ['PROPOSED', 'EVALUATING']);
    expect((await post(evaluating.id, { kind: 'note', text: 'X' })).body).toMatchObject({ code: 'INITIATIVE_JOURNAL_CLOSED', status: 'EVALUATING' });
    const cancelled = await advance(await running(), ['CANCELLED']);
    expect((await post(cancelled.id, { kind: 'note', text: 'X' })).body).toMatchObject({ code: 'INITIATIVE_JOURNAL_CLOSED', status: 'CANCELLED' });
    // aperto in AUTHORIZED, BLOCKED e UNDER_REVIEW
    const authorized = await advance(await create({ kind: 'strategic' }), ['PROPOSED', 'EVALUATING', 'AUTHORIZED']);
    expect((await post(authorized.id, { kind: 'note', text: 'Autorizzata' })).status).toBe(201);
    const blocked = await advance(authorized, ['IN_PROGRESS', 'BLOCKED']);
    expect((await post(blocked.id, { kind: 'note', text: 'Bloccata' })).status).toBe(201);
    const review = await advance(blocked, ['IN_PROGRESS', 'UNDER_REVIEW']);
    expect((await post(review.id, { kind: 'note', text: 'In revisione' })).status).toBe(201);
    const list = await journal(review.id);
    expect(list.body).toMatchObject({ open: true, status: 'UNDER_REVIEW', total: 3 });
  });

  it('una voce scritta mentre un’altra transazione annulla l’iniziativa: aspetta e poi trova il diario chiuso', async () => {
    const ini = await running();
    const results = await Promise.all([
      h.db.transaction(async (tx) => {
        await applyInitiativeTransition(tx, {
          organizationId: h.organizationA, id: ini.id, expectedVersion: ini.version, from: 'IN_PROGRESS', to: 'CANCELLED', reason: 'Basta',
          actor: { userId: h.userA }, now: new Date(NOW),
        });
        await tx.execute(sql`select pg_sleep(0.3)`);
        return 'annullata';
      }),
      (async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return post(ini.id, { kind: 'note', text: 'Arrivata tardi' });
      })(),
    ]);
    const reply = results[1];
    expect(reply.status).toBe(409);
    expect(reply.body).toMatchObject({ code: 'INITIATIVE_JOURNAL_CLOSED', status: 'CANCELLED' });
    expect((await journal(ini.id)).body.total).toBe(0);
  });
});

describe('storni', () => {
  it('lo storno ha l’importo della spesa, la data di oggi e il motivo; la spesa porta lo storno', async () => {
    await h.setNow('2026-11-20T10:00:00.000Z');
    try {
      const ini = await running();
      const spent = await spend(ini.id, '80.10', 'Licenza doppia');
      await spend(ini.id, '20');
      const back = await reverse(ini.id, spent.entry.id, { reason: 'Fattura doppia' });
      expect(back.status, JSON.stringify(back.body)).toBe(201);
      expect(back.body.entry).toMatchObject({
        kind: 'expense_reversal',
        text: 'Fattura doppia',
        amountEur: '80.10',
        spentOn: '2026-11-20',
        reversesId: spent.entry.id,
        reverses: { id: spent.entry.id, text: 'Licenza doppia', amountEur: '80.10', spentOn: TODAY },
      });
      expect(back.body.spending).toMatchObject({ spentEur: '20.00', expensesEur: '100.10', reversalsEur: '80.10', expenseCount: 2, reversedCount: 1 });
      const list = await journal(ini.id);
      const expense = list.body.items.find((item) => item.id === spent.entry.id);
      expect(expense?.reversedBy).toMatchObject({ id: back.body.entry.id, text: 'Fattura doppia', spentOn: '2026-11-20' });
      expect(list.body.items.find((item) => item.id === back.body.entry.id)?.reverses?.id).toBe(spent.entry.id);
    } finally {
      await h.resetNow();
    }
  });

  it('già stornata ⇒ 409; una nota o uno storno ⇒ 422; voce inesistente o di un’altra iniziativa ⇒ 404; motivo ⇒ 400', async () => {
    const ini = await running();
    const other = await running();
    const spent = await spend(ini.id, '30');
    expect((await reverse(ini.id, spent.entry.id, { reason: '' })).body).toMatchObject({ statusCode: 400, code: 'REQUEST_INVALID' });
    const back = await reverse(ini.id, spent.entry.id);
    expect(back.status).toBe(201);
    const again = await reverse(ini.id, spent.entry.id);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('INITIATIVE_JOURNAL_ALREADY_REVERSED');
    const twice = await reverse(ini.id, back.body.entry.id);
    expect(twice.status).toBe(422);
    expect(twice.body.code).toBe('INITIATIVE_JOURNAL_NOT_REVERSIBLE');
    const note = await post(ini.id, { kind: 'note', text: 'Nota' });
    expect((await reverse(ini.id, note.body.entry.id)).body.code).toBe('INITIATIVE_JOURNAL_NOT_REVERSIBLE');
    expect((await reverse(other.id, spent.entry.id)).status).toBe(404);
    expect((await reverse(ini.id, missingId())).status).toBe(404);
    expect((await reverse(ini.id, 'non-un-id')).status).toBe(404);
  });

  it('due storni della stessa spesa in corsa: uno solo passa, l’altro è 409', async () => {
    const ini = await running();
    const spent = await spend(ini.id, '99.99');
    const replies = await Promise.all([reverse(ini.id, spent.entry.id, { reason: 'Primo' }), reverse(ini.id, spent.entry.id, { reason: 'Secondo' })]);
    expect(replies.map((reply) => reply.status).sort()).toEqual([201, 409]);
    expect(replies.find((reply) => reply.status === 409)?.body.code).toBe('INITIATIVE_JOURNAL_ALREADY_REVERSED');
    const list = await journal(ini.id, '?kind=expense_reversal');
    expect(list.body.total).toBe(1);
    expect(list.body.spending).toMatchObject({ spentEur: '0.00', reversedCount: 1 });
  });

  it('storno su un’iniziativa chiusa ⇒ 409', async () => {
    const ini = await running();
    const spent = await spend(ini.id, '10');
    await advance(ini, ['CANCELLED']);
    expect((await reverse(ini.id, spent.entry.id)).body).toMatchObject({ code: 'INITIATIVE_JOURNAL_CLOSED', status: 'CANCELLED' });
  });
});

describe('letture', () => {
  it('elenco dalla voce più recente, filtro del tipo, pagine e tetto unico', async () => {
    const ini = await running();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      await h.setNow(`2026-11-13T09:0${i}:00.000Z`);
      ids.push((await post(ini.id, i % 2 === 0 ? { kind: 'note', text: `Nota ${i}` } : { kind: 'expense', text: `Spesa ${i}`, amountEur: '1', spentOn: TODAY })).body.entry.id);
    }
    await h.resetNow();
    const all = await journal(ini.id);
    expect(all.body.items.map((item) => item.id)).toEqual([...ids].reverse());
    expect(all.body).toMatchObject({ total: 5, limit: 50, offset: 0, open: true, status: 'IN_PROGRESS' });
    expect(all.body.spending).toMatchObject({ spentEur: '2.00', expenseCount: 2 });
    const page = await journal(ini.id, '?limit=2&offset=2');
    expect(page.body.items.map((item) => item.id)).toEqual([ids[2], ids[1]]);
    const notes = await journal(ini.id, '?kind=note');
    expect(notes.body.total).toBe(3);
    // il totale non dipende dal filtro
    expect(notes.body.spending.spentEur).toBe('2.00');
    expect((await journal(ini.id, '?limit=1001')).body).toMatchObject({ code: 'REQUEST_INVALID', field: 'limit' });
    expect((await journal(ini.id, '?kind=altro')).status).toBe(400);
  });

  it('scheda ed elenco delle iniziative portano il totale del diario (una lettura per pagina)', async () => {
    const ini = await running({ title: 'Con le spese' });
    await spend(ini.id, '450');
    await spend(ini.id, '60');
    const detail = await api<InitiativeDetailResponse>(`/initiatives/${ini.id}`);
    expect(detail.body.spending).toMatchObject({ spentEur: '510.00', remainingEur: '-10.00', overMaxCost: true });
    expect(detail.body).toMatchObject({ journalOpen: true, costDifference: null, overBudget: false });
    const list = await api<InitiativeListResponse>('/initiatives?limit=1000');
    const row = list.body.items.find((item) => item.id === ini.id);
    expect(row?.spending).toMatchObject({ spentEur: '510.00', overMaxCost: true });
    const empty = list.body.items.find((item) => item.status === 'DRAFT');
    expect(empty?.spending).toMatchObject({ spentEur: '0.00', expenseCount: 0 });
  });

  it('consuntivo: il costo dichiarato resta quello scritto, la scheda dice la differenza con il diario', async () => {
    const ini = await running();
    await spend(ini.id, '300.15');
    const review = await advance(ini, ['UNDER_REVIEW']);
    const report = { outcome: 'goal_met', decision: 'stop', report: 'Fatto.' };
    const done = await advance(review, ['COMPLETED'], { report: { ...report, actualCostEur: '350' } });
    expect(done).toMatchObject({ status: 'COMPLETED', actualCostEur: '350.00', journalOpen: false });
    expect(done.spending.spentEur).toBe('300.15');
    expect(done.costDifference).toEqual({ differenceEur: '49.85', matches: false });
    const same = await advance(await running(), ['UNDER_REVIEW']);
    await post(same.id, { kind: 'expense', text: 'Spesa', amountEur: '12.5', spentOn: TODAY });
    const closed = await advance(same, ['COMPLETED'], { report: { ...report, actualCostEur: '12.50' } });
    expect(closed.costDifference).toEqual({ differenceEur: '0.00', matches: true });
    // dopo la chiusura il diario non si scrive più
    expect((await post(closed.id, { kind: 'note', text: 'Dopo' })).body).toMatchObject({ code: 'INITIATIVE_JOURNAL_CLOSED', status: 'COMPLETED' });
  });

  it('altra azienda o identificativo non valido ⇒ 404', async () => {
    const ini = await running();
    const spent = await spend(ini.id, '10');
    expect((await journal(ini.id, '', h.sessionB)).status).toBe(404);
    expect((await post(ini.id, { kind: 'note', text: 'X' }, h.sessionB)).status).toBe(404);
    expect((await reverse(ini.id, spent.entry.id, { reason: 'X' }, h.sessionB)).status).toBe(404);
    expect((await journal('non-un-id')).status).toBe(404);
    expect((await journal(missingId())).status).toBe(404);
    expect((await post(missingId(), { kind: 'note', text: 'X' })).status).toBe(404);
  });
});
