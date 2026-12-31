import {
  CALENDAR_AGENT_KEY,
  CALENDAR_LIST_PAGE_SIZE,
  CALENDAR_QUEUED_EXPIRY_SECONDS,
  CALENDAR_RESOURCE,
  CALENDAR_RUN_STALE_SECONDS,
  type CalendarOutcomeCode,
  type CalendarSyncCounts,
  type CalendarSyncJob,
  type CalendarWarning,
  type CalendarWarningCode,
  CALENDAR_FAILURE_EFFECT,
  sleepAwareOutcome,
} from '@iconweave/contracts';
import {
  ABSENT_FINGERPRINT,
  type CalendarDeadline,
  type CalendarManualChange,
  type CalendarObservedEvent,
  type CalendarWriteKind,
  calendarEventId,
  calendarListWindow,
  calendarWritePayload,
  contentFromWritePayload,
  type DesiredCalendarEvent,
  desiredCalendarEvent,
  eventFingerprint,
  type JsonObject,
  planCalendarEvent,
  romeDate,
} from '@iconweave/core';
import { and, type CalendarSyncRunRow, type Database, eq, inArray, isNotNull, lt, or, schema, sql } from '@iconweave/database';
import { type SleepWitness, sleptOwnRuns } from '../system-presence.js';
import { type GatewayResult, parseCalendarEventLookup, parseCalendarEventsPage, type ToolGateway } from '@iconweave/integrations';
import { postgresCode } from '../fic/runs.js';

// Sincronizzazione dallo scadenzario al calendario dedicato, eseguita dal worker. Lo scadenzario fa fede: ogni
// scadenza aperta ha un evento di giornata intera; chiusa o annullata, il suo evento si annulla; ciò che è cambiato a
// mano sul calendario si ripristina e si segnala. Ogni lettura e ogni scrittura è un'azione dell'agente `cfo` valutata
// dal Governor e portata a termine dal Tool Gateway (le scritture con prenotazione nel ledger, chiave di idempotenza,
// reclamo con lease e chiamata senza transazioni aperte). Per scadenza, `calendar_event_links` tiene l'ultimo stato
// scritto con esito certo e l'azione logica in volo: finché un esito è incerto (UNKNOWN) su quella scadenza non si
// scrive altro; si chiarisce solo con la riconciliazione del Gateway, che legge l'evento per identificativo (la prova).
// Le regole (evento desiderato, impronta, piano) sono quelle pure di `@iconweave/core`.

const { calendarSyncRuns, calendarEventLinks, deadlines, externalActionLedger: ledger } = schema;

type LinkRow = typeof calendarEventLinks.$inferSelect;
type DeadlineRow = Pick<typeof deadlines.$inferSelect, 'id' | 'kind' | 'title' | 'dueOn' | 'noticeDays' | 'status'>;

/** Messaggi dell'esito, scritti qui: nessun testo del servizio finisce nel registro. */
const MESSAGES: Record<CalendarOutcomeCode, string> = {
  NOT_CONFIGURED:
    'Calendario non configurato: nel file .env del worker manca una tra GCAL_CLIENT_ID, GCAL_CLIENT_SECRET, ' +
    'GCAL_REFRESH_TOKEN e GCAL_CALENDAR_ID (pnpm calendar:setup). Nessuna richiesta inviata.',
  DENIED: 'Permesso mancante.',
  UNAUTHORIZED:
    'Google ha rifiutato le credenziali del calendario: token di aggiornamento scaduto (sei mesi senza uso, oppure 7 giorni ' +
    'se il progetto Google è «Esterno» e in prova), accesso revocato o limitato da un amministratore, oppure ' +
    'GCAL_CLIENT_ID/GCAL_CLIENT_SECRET errati. Controlla il tipo di utenti e lo stato di pubblicazione del progetto, poi ' +
    'ripeti pnpm calendar:setup.',
  FORBIDDEN:
    'Il calendario ha negato l\'operazione: il consenso non è limitato a calendar.app.created o il calendario non è stato ' +
    'creato da questa app. Ripeti pnpm calendar:setup.',
  CALENDAR_NOT_FOUND:
    'Il calendario dedicato non è raggiungibile: cancellato, oppure GCAL_CALENDAR_ID non è quello creato da questa app. ' +
    'Se è stato cancellato, togli GCAL_CALENDAR_ID dal file .env e ripeti pnpm calendar:setup: ne crea uno nuovo.',
  RATE_LIMITED: 'Limiti di utilizzo del calendario raggiunti.',
  NOT_SENT:
    'Calendario non raggiunto: la richiesta non è partita (rete del computer assente o nome del server non trovato). Nessuna ' +
    'modifica. Si riprova da sola al giro dopo: ciò che è già stato scritto resta.',
  NETWORK: 'Calendario non raggiungibile (errore di rete). Riprova più tardi: ciò che è già stato scritto resta.',
  TIMEOUT: 'Il calendario non ha risposto in tempo. Riprova più tardi: ciò che è già stato scritto resta.',
  SERVER_ERROR: 'Il calendario non è disponibile (errore del servizio). Riprova più tardi: ciò che è già stato scritto resta.',
  RESPONSE_INVALID: 'Risposta del calendario con una forma inattesa: sincronizzazione interrotta.',
  REQUEST_REJECTED: 'Il calendario ha rifiutato la richiesta.',
  UNCERTAIN:
    'Una scrittura sul calendario ha esito incerto: sincronizzazione fermata. Alla prossima si legge l\'evento per ' +
    'chiarirlo (la prova resta nel registro delle azioni); intanto su quella scadenza non si scrive altro.',
  ALREADY_RUNNING: "Un'altra sincronizzazione del calendario è già in corso per questa azienda.",
  INTERNAL: 'Errore interno del worker durante la sincronizzazione: ciò che è già stato scritto resta, riprova.',
  WORKER_STOPPED: 'Sincronizzazione interrotta: il worker si è fermato durante il lavoro. Se era pianificata si riprova da sola, altrimenti chiedila di nuovo.',
  WORKER_LOST: 'Sincronizzazione interrotta: il worker ha smesso di dare segni di vita (arresto imprevisto). Se era pianificata si riprova da sola, altrimenti chiedila di nuovo.',
  SYSTEM_SLEPT:
    'Sincronizzazione interrotta dal sonno del computer: se era pianificata si riprova da sola appena il computer è sveglio, ' +
    'altrimenti chiedila di nuovo.',
};

const PROVIDER_CODES = new Set<CalendarOutcomeCode>([
  'NOT_CONFIGURED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'CALENDAR_NOT_FOUND',
  'RATE_LIMITED',
  'NOT_SENT',
  'NETWORK',
  'TIMEOUT',
  'SERVER_ERROR',
  'RESPONSE_INVALID',
  'REQUEST_REJECTED',
]);

/** Errori certi di una scrittura che riguardano tutto il calendario, non la scadenza: la sincronizzazione si ferma. */
const FATAL_WRITE_CODES = new Set(['NOT_CONFIGURED', 'UNAUTHORIZED', 'FORBIDDEN', 'CALENDAR_NOT_FOUND']);

const OPERATION_OF: Record<CalendarWriteKind, string> = {
  create: 'calendar.event.create',
  update: 'calendar.event.update',
  cancel: 'calendar.event.cancel',
};

const MANUAL_LABELS: Record<CalendarManualChange, string> = {
  moved: 'spostato',
  modified: 'modificato',
  deleted: 'cancellato',
  reappeared: 'ricomparso dopo l\'annullamento',
};

export const emptyCalendarCounts = (): CalendarSyncCounts => ({
  deadlinesExamined: 0,
  eventsCreated: 0,
  eventsUpdated: 0,
  eventsCancelled: 0,
  eventsUnchanged: 0,
  manualChangesRestored: 0,
  actionsReconciled: 0,
  actionsUncertain: 0,
  writeErrors: 0,
  writesDeferred: 0,
});

export const MAX_CALENDAR_WARNINGS = 200;

class WarningList {
  readonly items: CalendarWarning[] = [];
  private dropped = 0;

  add(code: CalendarWarningCode, message: string, deadlineId: string | null): void {
    if (this.items.length < MAX_CALENDAR_WARNINGS) this.items.push({ code, message, deadlineId });
    else this.dropped++;
  }

  toJson(): CalendarWarning[] {
    if (this.dropped === 0) return this.items;
    return [...this.items, { code: 'WARNINGS_TRUNCATED', message: `Altri ${this.dropped} avvisi non riportati.`, deadlineId: null }];
  }
}

class CalendarAbort extends Error {
  constructor(
    readonly outcome: CalendarOutcomeCode,
    message: string,
    readonly ruleCode: string | null = null,
  ) {
    super(message);
  }
}

/** L'esecuzione non è più di questo esecutore: ci si ferma senza scrivere. */
class CalendarLost extends Error {}

export interface CalendarSyncOptions {
  db: Database;
  gateway: ToolGateway;
  executorId: string;
  /** Istanza del worker registrata all'avvio (migrazione 0063): l'esecuzione presa la porta con sé. */
  workerInstanceId?: string | null;
  /** Vero se il worker ha tutte le variabili GCAL_*: altrimenti ogni sincronizzazione chiude «non configurato». */
  configured: boolean;
  clock?: { now(): Date };
  sleep?: (ms: number) => Promise<void>;
  /** Tetto all'attesa chiesta dal servizio, in secondi. Predefinito 120. */
  maxWaitSeconds?: number;
  /** Tentativi per lettura o scrittura in caso di limiti. Predefinito 5. */
  maxAttempts?: number;
  /** Tetto di scritture per esecuzione: le altre alla ripresa. Predefinito 100. */
  maxWrites?: number;
  /** Pausa tra una scrittura e la successiva, in millisecondi (oltre al conto del fornitore). Predefinita 100. */
  writePauseMs?: number;
  pageSize?: number;
  logger?: { warn(message: string): void };
  /** Presenza del computer (puntata 107): un errore passeggero durante un sonno diventa `SYSTEM_SLEPT`. */
  presence?: SleepWitness;
}

interface RunState {
  counts: CalendarSyncCounts;
  warnings: WarningList;
  writes: number;
}

type WriteOutcome = 'done' | 'replan';

const ofRun = (organizationId: string, runId: string) =>
  and(eq(calendarSyncRuns.organizationId, organizationId), eq(calendarSyncRuns.id, runId));
const ofLink = (organizationId: string, deadlineId: string) =>
  and(eq(calendarEventLinks.organizationId, organizationId), eq(calendarEventLinks.deadlineId, deadlineId));

const shortText = (text: string, max = 500) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export class CalendarSync {
  private readonly db: Database;
  private readonly gateway: ToolGateway;
  private readonly clock: { now(): Date };
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxWaitSeconds: number;
  private readonly maxAttempts: number;
  private readonly maxWrites: number;
  private readonly writePauseMs: number;
  private readonly pageSize: number;

  constructor(private readonly options: CalendarSyncOptions) {
    this.db = options.db;
    this.gateway = options.gateway;
    this.clock = options.clock ?? { now: () => new Date() };
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.maxWaitSeconds = options.maxWaitSeconds ?? 120;
    this.maxAttempts = options.maxAttempts ?? 5;
    this.maxWrites = options.maxWrites ?? 100;
    this.writePauseMs = options.writePauseMs ?? 100;
    this.pageSize = options.pageSize ?? CALENDAR_LIST_PAGE_SIZE;
    if (!(this.pageSize >= 1 && this.pageSize <= CALENDAR_LIST_PAGE_SIZE)) throw new Error('Eventi per pagina tra 1 e 100');
    if (!(this.maxWrites >= 1)) throw new Error('Tetto di scritture almeno 1');
  }

  private now(): string {
    return this.clock.now().toISOString();
  }

  /** Esegue il lavoro `{organizationId, runId}`. Consegna ripetuta: una sincronizzazione conclusa o in corso non si ripete. */
  async run(job: CalendarSyncJob): Promise<CalendarSyncRunRow | null> {
    const run = await this.claim(job);
    if (run) {
      const mark = this.options.presence?.mark();
      const state: RunState = { counts: emptyCalendarCounts(), warnings: new WarningList(), writes: 0 };
      try {
        await this.execute(run, state);
        await this.finish(run, state, { status: 'completed' });
      } catch (error) {
        if (!(error instanceof CalendarLost)) {
          const abort = error instanceof CalendarAbort ? error : new CalendarAbort('INTERNAL', MESSAGES.INTERNAL);
          if (!(error instanceof CalendarAbort)) {
            this.options.logger?.warn(`Sincronizzazione del calendario ${run.id}: errore interno (${error instanceof Error ? error.name : 'errore'})`);
          }
          // Un errore passeggero mentre il computer dormiva non dice nulla sul servizio (puntata 107). Un esito incerto di una
          // scrittura (`UNCERTAIN`) resta tale: si chiarisce con la prova, mai riprovando.
          const slept = mark !== undefined && this.options.presence!.sleptSince(mark);
          const outcome = slept ? sleepAwareOutcome(abort.outcome, CALENDAR_FAILURE_EFFECT, true) : abort.outcome;
          const same = outcome === abort.outcome;
          await this.finish(run, state, {
            status: 'failed',
            outcome,
            message: same ? abort.message : MESSAGES[outcome],
            ruleCode: same ? abort.ruleCode : null,
          }).catch(
            (finishError: unknown) => {
              if (!(finishError instanceof CalendarLost)) throw finishError;
            },
          );
          if (!(error instanceof CalendarAbort)) throw error;
        }
      }
    }
    const [row] = await this.db.select().from(calendarSyncRuns).where(ofRun(job.organizationId, job.runId)).limit(1);
    return row ?? null;
  }

  /** Chiude come non completate le sincronizzazioni abbandonate (in corso senza segni di vita, accodate da troppo). */
  async closeAbandoned(organizationId: string | null, exceptRunId: string | null = null): Promise<number> {
    const now = this.clock.now();
    const stale = new Date(now.getTime() - CALENDAR_RUN_STALE_SECONDS * 1000).toISOString();
    const expired = new Date(now.getTime() - CALENDAR_QUEUED_EXPIRY_SECONDS * 1000).toISOString();
    const scope = and(
      organizationId ? eq(calendarSyncRuns.organizationId, organizationId) : undefined,
      exceptRunId ? sql`${calendarSyncRuns.id} <> ${exceptRunId}` : undefined,
    );
    // Prima quelle della propria istanza rimaste ferme perché il computer dormiva (puntata 109), poi tutte le altre.
    const slept = await this.closeSleptOwnRuns(scope, stale, now);
    const rows = await this.db
      .update(calendarSyncRuns)
      .set({
        status: 'failed',
        outcomeCode: 'INTERNAL',
        message: 'Sincronizzazione abbandonata: il worker si è fermato o il lavoro non è più stato eseguito. Riprova.',
        finishedAt: now.toISOString(),
      })
      .where(
        and(
          scope,
          or(
            and(eq(calendarSyncRuns.status, 'running'), lt(calendarSyncRuns.heartbeatAt, stale)),
            and(eq(calendarSyncRuns.status, 'queued'), lt(calendarSyncRuns.requestedAt, expired)),
          ),
        ),
      )
      .returning({ id: calendarSyncRuns.id });
    return slept + rows.length;
  }

  /**
   * Giro delle letture pianificate (puntata 109), col computer sveglio da abbastanza: chiude `SYSTEM_SLEPT` le esecuzioni
   * della propria istanza rimaste ferme per un sonno, di tutte le aziende, così il turno non le conta e si riprova. Le
   * altre non si toccano qui.
   */
  async closeSleptRuns(): Promise<number> {
    const now = this.clock.now();
    return this.closeSleptOwnRuns(undefined, new Date(now.getTime() - CALENDAR_RUN_STALE_SECONDS * 1000).toISOString(), now);
  }

  /**
   * Esecuzioni della PROPRIA istanza senza segni di vita da oltre la soglia, con un sonno del computer visto dopo l'ultimo
   * segno di vita (puntata 109): si chiudono `SYSTEM_SLEPT`, che non conta tra i tentativi del turno e non avvisa. Solo
   * questo processo conosce i suoi sonni: le esecuzioni di un'altra istanza, o senza istanza, restano a `closeAbandoned`
   * come prima. Compare-and-set su stato, istanza e segno di vita: un'esecuzione che nel frattempo ha battuto non si tocca.
   */
  private async closeSleptOwnRuns(scope: ReturnType<typeof and>, stale: string, now: Date): Promise<number> {
    const instanceId = this.options.workerInstanceId ?? null;
    const presence = this.options.presence;
    if (!instanceId || !presence) return 0;
    const own = and(scope, eq(calendarSyncRuns.status, 'running'), eq(calendarSyncRuns.workerInstanceId, instanceId), lt(calendarSyncRuns.heartbeatAt, stale));
    const candidates = await this.db.select({ id: calendarSyncRuns.id, workerInstanceId: calendarSyncRuns.workerInstanceId, heartbeatAt: calendarSyncRuns.heartbeatAt }).from(calendarSyncRuns).where(own);
    const slept = sleptOwnRuns(
      candidates.map((row) => ({ id: row.id, workerInstanceId: row.workerInstanceId, lastSignAt: row.heartbeatAt ? new Date(row.heartbeatAt) : null })),
      { instanceId, presence },
    );
    if (slept.length === 0) return 0;
    const rows = await this.db
      .update(calendarSyncRuns)
      .set({ status: 'failed', outcomeCode: 'SYSTEM_SLEPT', message: MESSAGES.SYSTEM_SLEPT, finishedAt: now.toISOString() })
      .where(and(own, inArray(calendarSyncRuns.id, slept.map((row) => row.id))))
      .returning({ id: calendarSyncRuns.id });
    return rows.length;
  }

  private async closeQueued(
    organizationId: string,
    runId: string,
    status: 'failed' | 'skipped',
    outcome: CalendarOutcomeCode,
    now: string,
  ): Promise<void> {
    await this.db
      .update(calendarSyncRuns)
      .set({ status, outcomeCode: outcome, message: MESSAGES[outcome], finishedAt: now })
      .where(and(ofRun(organizationId, runId), eq(calendarSyncRuns.status, 'queued')));
  }

  private async claim(job: CalendarSyncJob): Promise<CalendarSyncRunRow | null> {
    const { organizationId, runId } = job;
    const [run] = await this.db.select().from(calendarSyncRuns).where(ofRun(organizationId, runId)).limit(1);
    if (!run) return null;
    const now = this.clock.now();
    const nowIso = now.toISOString();
    const stale = new Date(now.getTime() - CALENDAR_RUN_STALE_SECONDS * 1000).toISOString();

    if (run.status === 'running') {
      if (!run.heartbeatAt || Date.parse(run.heartbeatAt) >= Date.parse(stale)) return null;
      // Ripresa dopo un arresto: da capo (la sincronizzazione è ripetibile), contatori azzerati.
      const [taken] = await this.db
        .update(calendarSyncRuns)
        .set({ executor: this.options.executorId,
          workerInstanceId: this.options.workerInstanceId ?? null, heartbeatAt: nowIso, ...emptyCalendarCounts(), warnings: [] })
        .where(and(ofRun(organizationId, runId), eq(calendarSyncRuns.status, 'running'), eq(calendarSyncRuns.heartbeatAt, run.heartbeatAt)))
        .returning();
      return taken ?? null;
    }
    if (run.status !== 'queued') return null;
    await this.closeAbandoned(organizationId, runId);
    if (!this.options.configured) {
      // Nessuna azione e nessuna richiesta: si dice solo che manca la configurazione.
      await this.closeQueued(organizationId, runId, 'failed', 'NOT_CONFIGURED', nowIso);
      return null;
    }
    try {
      const [claimed] = await this.db
        .update(calendarSyncRuns)
        .set({ status: 'running', startedAt: nowIso, heartbeatAt: nowIso, executor: this.options.executorId, workerInstanceId: this.options.workerInstanceId ?? null })
        .where(and(ofRun(organizationId, runId), eq(calendarSyncRuns.status, 'queued')))
        .returning();
      return claimed ?? null;
    } catch (error) {
      const pg = postgresCode(error);
      if (pg?.code !== '23505' || pg.constraint !== 'calendar_sync_runs_one_running_uq') throw error;
      await this.closeQueued(organizationId, runId, 'skipped', 'ALREADY_RUNNING', nowIso);
      return null;
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Esecuzione
  // ---------------------------------------------------------------------------------------------------------------

  private async execute(run: CalendarSyncRunRow, state: RunState): Promise<void> {
    const org = run.organizationId;
    // 1. Azioni rimaste a metà: lease scaduti ⇒ UNKNOWN; poi ogni azione in volo si chiarisce (o resta incerta).
    await this.gateway.expireLeases(org);
    const pending = await this.db
      .select()
      .from(calendarEventLinks)
      .where(and(eq(calendarEventLinks.organizationId, org), isNotNull(calendarEventLinks.pendingActionId)));
    for (const link of pending) {
      await this.settlePending(run, state, link);
      await this.progress(run, state);
    }

    // 2. Perimetro: le scadenze aperte e quelle che hanno già un evento (chiuse o annullate: va annullato).
    const rows = await this.db
      .select({
        id: deadlines.id,
        kind: deadlines.kind,
        title: deadlines.title,
        dueOn: deadlines.dueOn,
        noticeDays: deadlines.noticeDays,
        status: deadlines.status,
        linkId: calendarEventLinks.id,
      })
      .from(deadlines)
      .leftJoin(
        calendarEventLinks,
        and(eq(calendarEventLinks.organizationId, deadlines.organizationId), eq(calendarEventLinks.deadlineId, deadlines.id)),
      )
      .where(and(eq(deadlines.organizationId, org), or(eq(deadlines.status, 'open'), isNotNull(calendarEventLinks.id))))
      .orderBy(deadlines.dueOn, deadlines.id);
    const links = new Map(
      (await this.db.select().from(calendarEventLinks).where(eq(calendarEventLinks.organizationId, org))).map((l) => [l.deadlineId, l]),
    );

    // 3. Lettura del calendario nella finestra delle date (una pagina = un'azione L0), compresi gli eventi annullati.
    const wanted = new Set(rows.map((row) => calendarEventId(row.id)));
    const observed = new Map<string, CalendarObservedEvent>();
    if (rows.length > 0) {
      const window = calendarListWindow(rows.map((row) => row.dueOn), romeDate(this.clock.now()));
      let pageToken: string | null = null;
      for (let page = 1; ; page++) {
        if (page > 1000) throw new CalendarAbort('RESPONSE_INVALID', `${MESSAGES.RESPONSE_INVALID} Troppe pagine.`);
        const payload = { calendarId: CALENDAR_RESOURCE, from: window.from, to: window.to, pageToken, limit: this.pageSize };
        const result = parseCalendarEventsPage(await this.read(run, state, 'calendar.events.list', payload, `page:${page}`));
        if (!result) throw new CalendarAbort('RESPONSE_INVALID', MESSAGES.RESPONSE_INVALID);
        for (const event of result.events) if (wanted.has(event.eventId)) observed.set(event.eventId, event);
        await this.progress(run, state);
        if (!result.nextPageToken) break;
        pageToken = result.nextPageToken;
      }
    }

    // 4. Una scadenza alla volta: piano, scrittura se serve, esito.
    for (const row of rows) {
      state.counts.deadlinesExamined++;
      await this.syncDeadline(run, state, row, links.get(row.id) ?? null, observed.get(calendarEventId(row.id)) ?? null);
      await this.progress(run, state);
    }
    if (state.counts.writesDeferred > 0) {
      state.warnings.add(
        'LIMIT_REACHED',
        `Raggiunto il tetto di ${this.maxWrites} scritture per esecuzione: ${state.counts.writesDeferred} rimandate alla ripresa.`,
        null,
      );
    }
  }

  private async syncDeadline(
    run: CalendarSyncRunRow,
    state: RunState,
    row: DeadlineRow,
    initialLink: LinkRow | null,
    listed: CalendarObservedEvent | null,
  ): Promise<void> {
    let link = initialLink ? await this.readLink(run.organizationId, row.id) : null;
    // Esito ancora incerto o azione in mano ad altri: su questa scadenza non si scrive.
    if (link?.pendingActionId) return;
    const eventId = calendarEventId(row.id);
    const deadline: CalendarDeadline = { ...row, kind: row.kind as CalendarDeadline['kind'], status: row.status as CalendarDeadline['status'] };
    const desired = desiredCalendarEvent(deadline);
    // Non nell'elenco: se il sistema l'aveva scritto (forse spostato fuori dalla finestra) si legge per identificativo.
    let observed: CalendarObservedEvent | 'missing' = listed ?? (link?.eventState ? await this.lookup(run, state, eventId) : 'missing');

    for (let round = 0; round < 3; round++) {
      const plan = planCalendarEvent({
        deadlineRef: row.id,
        desired,
        link: link ? { eventState: link.eventState as 'present' | 'absent' | null, writtenFingerprint: link.writtenFingerprint } : null,
        observed,
      });
      if (plan.action === 'conflict') {
        state.counts.writeErrors++;
        state.warnings.add(
          'EVENT_ID_CONFLICT',
          `L'identificativo dell'evento (${eventId}) è occupato da un evento che non è di questa scadenza: nessuna scrittura.`,
          row.id,
        );
        await this.upsertLink(run, row.id, eventId, {
          status: 'error',
          errorCode: 'EVENT_ID_CONFLICT',
          errorMessage: 'Identificativo occupato da un evento di un\'altra origine.',
        });
        return;
      }
      if (plan.action === 'none') {
        state.counts.eventsUnchanged++;
        await this.confirm(run, row.id, eventId, link, desired);
        return;
      }
      if (state.writes >= this.maxWrites) {
        state.counts.writesDeferred++;
        if (link && link.status !== 'pending') await this.upsertLink(run, row.id, eventId, { status: 'pending' });
        return;
      }
      const outcome = await this.write(run, state, row.id, eventId, plan.action, desired, plan.manualChange);
      if (outcome === 'done') return;
      // Identificativo già usato (creazione) o evento sparito (aggiornamento): si rilegge e si ripianifica.
      observed = await this.lookup(run, state, eventId);
      link = await this.readLink(run.organizationId, row.id);
    }
    state.counts.writeErrors++;
    state.warnings.add('WRITE_FAILED', 'Evento non allineato dopo tre tentativi di piano: si riprova alla prossima.', row.id);
  }

  /** Nessuna scrittura: l'evento è già com'è. Si registra lo stato confermato (senza creare collegamenti inutili). */
  private async confirm(run: CalendarSyncRunRow, deadlineId: string, eventId: string, link: LinkRow | null, desired: DesiredCalendarEvent | null): Promise<void> {
    const eventState = desired ? 'present' : 'absent';
    const fingerprint = desired ? eventFingerprint(desired) : ABSENT_FINGERPRINT;
    if (!link && !desired) return;
    if (link && (link.status === 'synced' || link.status === 'restored') && link.eventState === eventState && link.writtenFingerprint === fingerprint) {
      return;
    }
    await this.upsertLink(run, deadlineId, eventId, {
      status: link?.status === 'restored' && link.writtenFingerprint === fingerprint ? 'restored' : 'synced',
      eventState,
      writtenFingerprint: fingerprint,
      writtenAt: link?.writtenFingerprint === fingerprint && link.writtenAt ? link.writtenAt : this.now(),
      errorCode: null,
      errorMessage: null,
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Scritture
  // ---------------------------------------------------------------------------------------------------------------

  private async write(
    run: CalendarSyncRunRow,
    state: RunState,
    deadlineId: string,
    eventId: string,
    kind: CalendarWriteKind,
    desired: DesiredCalendarEvent | null,
    manualChange: CalendarManualChange | null,
  ): Promise<WriteOutcome> {
    const operationType = OPERATION_OF[kind];
    const payload: JsonObject =
      kind === 'cancel'
        ? { calendarId: CALENDAR_RESOURCE, eventId, deadlineRef: deadlineId.toLowerCase(), attendees: [] }
        : calendarWritePayload(kind, CALENDAR_RESOURCE, desired as DesiredCalendarEvent);
    for (let attempt = 1; ; attempt++) {
      const logicalActionId = await this.reserve(run, deadlineId, eventId, kind);
      if (!logicalActionId) {
        state.warnings.add('ACTION_IN_PROGRESS', 'Un\'altra esecuzione ha in mano la scrittura di questa scadenza.', deadlineId);
        return 'done';
      }
      if (state.writes > 0 && this.writePauseMs > 0) await this.sleep(this.writePauseMs);
      state.writes++;
      const result = await this.gateway.execute(run.organizationId, {
        organizationId: run.organizationId,
        agentKey: CALENDAR_AGENT_KEY,
        logicalActionId,
        operationType,
        payload,
        maxCostCents: 0,
      });
      const handled = await this.handleWriteResult(run, state, deadlineId, logicalActionId, operationType, payload, result, manualChange);
      if (handled !== 'retry') return handled;
      if (result.status !== 'FAILED') return 'done';
      const wait = result.retryAfterSeconds ?? Math.min(this.maxWaitSeconds, 2 ** (attempt - 1));
      if (wait > this.maxWaitSeconds) {
        throw new CalendarAbort('RATE_LIMITED', `${MESSAGES.RATE_LIMITED} Attesa chiesta di ${wait} s, oltre il tetto di ${this.maxWaitSeconds} s: riprova più tardi.`);
      }
      if (attempt >= this.maxAttempts) {
        throw new CalendarAbort('RATE_LIMITED', `${MESSAGES.RATE_LIMITED} Tentativi finiti (${this.maxAttempts}): riprova più tardi.`);
      }
      await this.progress(run, state);
      await this.sleep(wait * 1000);
    }
  }

  /** Esito di una scrittura (nuova o ripresa). `retry`: limite di utilizzo, si riprova con una nuova azione logica. */
  private async handleWriteResult(
    run: CalendarSyncRunRow,
    state: RunState,
    deadlineId: string,
    logicalActionId: string,
    operationType: string,
    payload: JsonObject,
    result: GatewayResult,
    manualChange: CalendarManualChange | null,
  ): Promise<WriteOutcome | 'retry'> {
    switch (result.status) {
      case 'COMPLETED': {
        await this.applyCompleted(run, deadlineId, logicalActionId, result.ledgerId, operationType, payload, manualChange);
        if (operationType === 'calendar.event.create') state.counts.eventsCreated++;
        else if (operationType === 'calendar.event.update') state.counts.eventsUpdated++;
        else state.counts.eventsCancelled++;
        if (manualChange) {
          state.counts.manualChangesRestored++;
          state.warnings.add(
            'MANUAL_CHANGE_RESTORED',
            `Evento ${MANUAL_LABELS[manualChange]} a mano sul calendario: ripristinato com'è nello scadenzario.`,
            deadlineId,
          );
        }
        return 'done';
      }
      case 'FAILED': {
        const code = result.errorCode;
        if (code === 'RATE_LIMITED') {
          await this.release(run, deadlineId, logicalActionId, { status: 'pending', ledgerId: result.ledgerId });
          return 'retry';
        }
        // Richiesta mai partita (puntata 112): nessuna modifica sul calendario. Senza rete le scritture successive
        // fallirebbero uguali: la scadenza torna da scrivere e la sincronizzazione si ferma, si riprova al giro dopo.
        if (code === 'NOT_SENT') {
          await this.release(run, deadlineId, logicalActionId, { status: 'pending', ledgerId: result.ledgerId });
          throw new CalendarAbort('NOT_SENT', MESSAGES.NOT_SENT);
        }
        if ((code === 'EVENT_EXISTS' && operationType === 'calendar.event.create') || (code === 'EVENT_NOT_FOUND' && operationType === 'calendar.event.update')) {
          await this.release(run, deadlineId, logicalActionId, { status: 'pending', ledgerId: result.ledgerId });
          return 'replan';
        }
        const outcome: CalendarOutcomeCode =
          code && PROVIDER_CODES.has(code as CalendarOutcomeCode) ? (code as CalendarOutcomeCode) : result.error.startsWith('ProviderTimeoutError') ? 'TIMEOUT' : 'REQUEST_REJECTED';
        await this.release(run, deadlineId, logicalActionId, {
          status: 'error',
          ledgerId: result.ledgerId,
          errorCode: /^[A-Z_]{1,40}$/.test(code ?? '') ? (code as string) : 'WRITE_FAILED',
          errorMessage: shortText(MESSAGES[outcome]),
        });
        if (code && FATAL_WRITE_CODES.has(code)) throw new CalendarAbort(outcome, MESSAGES[outcome]);
        state.counts.writeErrors++;
        state.warnings.add('WRITE_FAILED', `Scrittura rifiutata con certezza dal calendario (${code ?? 'errore'}): nessun effetto, si riprova alla prossima.`, deadlineId);
        return 'done';
      }
      case 'UNKNOWN': {
        await this.markUncertain(run, deadlineId, logicalActionId, result.ledgerId);
        state.counts.actionsUncertain++;
        state.warnings.add(
          'ACTION_UNCERTAIN',
          'Esito incerto della scrittura: nessuna nuova scrittura su questa scadenza finché la lettura dell\'evento non lo chiarisce.',
          deadlineId,
        );
        throw new CalendarAbort('UNCERTAIN', MESSAGES.UNCERTAIN);
      }
      case 'DENIED':
      case 'APPROVAL_REQUIRED':
      case 'CANCELLED': {
        await this.release(run, deadlineId, logicalActionId, { status: 'pending', ledgerId: 'ledgerId' in result ? result.ledgerId : null });
        throw this.denied(result.decision.ruleCode, result.decision.reason, operationType);
      }
      case 'IN_PROGRESS':
        state.warnings.add('ACTION_IN_PROGRESS', 'Un altro esecutore ha in mano la scrittura di questa scadenza.', deadlineId);
        return 'done';
      case 'CONFLICT':
        await this.release(run, deadlineId, logicalActionId, {
          status: 'error',
          ledgerId: result.ledgerId,
          errorCode: 'ACTION_CONFLICT',
          errorMessage: 'Stessa azione logica con un contenuto diverso: nessun secondo effetto.',
        });
        state.counts.writeErrors++;
        state.warnings.add('WRITE_FAILED', 'Azione logica già usata con un contenuto diverso: nessuna scrittura.', deadlineId);
        return 'done';
      default:
        throw new CalendarAbort('INTERNAL', MESSAGES.INTERNAL);
    }
  }

  private denied(ruleCode: string, reason: string, operationType: string): CalendarAbort {
    const message = ruleCode.startsWith('CAPABILITY_')
      ? `Permesso mancante (${ruleCode}): l'agente ${CALENDAR_AGENT_KEY} non ha una capability valida per ${operationType} sulla ` +
        `risorsa ${CALENDAR_RESOURCE}. Concedila dalla pagina Impostazioni. Nessuna richiesta inviata.`
      : ruleCode === 'EMERGENCY_STOP'
        ? 'Arresto di emergenza attivo: il Governor nega ogni azione. Sincronizzazione fermata prima della prossima ' +
          'richiesta; ciò che era già in volo si chiarisce alla prossima sincronizzazione.'
        : `Azione negata dal Governor (${ruleCode}): ${reason} Nessuna richiesta inviata.`;
    return new CalendarAbort('DENIED', shortText(message, 1000), ruleCode);
  }

  /**
   * Prenota la prossima azione logica della scadenza: collegamento bloccato, nessuna azione in volo, numero successivo.
   * Restituisce l'azione logica, oppure null se un'altra è già in volo.
   */
  private async reserve(run: CalendarSyncRunRow, deadlineId: string, eventId: string, kind: CalendarWriteKind): Promise<string | null> {
    const org = run.organizationId;
    return this.db.transaction(async (tx) => {
      await tx.insert(calendarEventLinks).values({ organizationId: org, deadlineId, eventId, lastRunId: run.id }).onConflictDoNothing();
      const [link] = await tx.select().from(calendarEventLinks).where(ofLink(org, deadlineId)).for('update');
      if (!link || link.pendingActionId) return null;
      const seq = link.actionSeq + 1;
      const logicalActionId = `calendar:${kind}:${deadlineId}:${seq}`;
      await tx
        .update(calendarEventLinks)
        .set({
          status: 'pending',
          actionSeq: seq,
          pendingActionId: logicalActionId,
          pendingSince: this.now(),
          lastRunId: run.id,
          errorCode: null,
          errorMessage: null,
        })
        .where(ofLink(org, deadlineId));
      return logicalActionId;
    });
  }

  /** Effetto confermato: stato scritto, impronta, ultima azione; l'azione in volo si chiude. */
  private async applyCompleted(
    run: CalendarSyncRunRow,
    deadlineId: string,
    logicalActionId: string,
    ledgerId: string,
    operationType: string,
    payload: JsonObject,
    manualChange: CalendarManualChange | null,
  ): Promise<void> {
    let eventState: 'present' | 'absent' = 'absent';
    let fingerprint = ABSENT_FINGERPRINT;
    if (operationType !== 'calendar.event.cancel') {
      const content = contentFromWritePayload(payload);
      if (!content) throw new CalendarAbort('INTERNAL', MESSAGES.INTERNAL);
      eventState = 'present';
      fingerprint = eventFingerprint(content);
    }
    const now = this.now();
    await this.db
      .update(calendarEventLinks)
      .set({
        status: manualChange ? 'restored' : 'synced',
        eventState,
        writtenFingerprint: fingerprint,
        writtenAt: now,
        pendingActionId: null,
        pendingSince: null,
        lastLedgerId: ledgerId,
        lastRunId: run.id,
        manualChangeKind: manualChange,
        manualChangeAt: manualChange ? now : null,
        errorCode: null,
        errorMessage: null,
      })
      .where(and(ofLink(run.organizationId, deadlineId), eq(calendarEventLinks.pendingActionId, logicalActionId)));
  }

  /** Esito definitivo senza effetto: l'azione in volo si chiude (la prossima userà un numero nuovo). */
  private async release(
    run: CalendarSyncRunRow,
    deadlineId: string,
    logicalActionId: string,
    outcome: { status: 'pending' | 'error'; ledgerId: string | null; errorCode?: string; errorMessage?: string },
  ): Promise<void> {
    await this.db
      .update(calendarEventLinks)
      .set({
        status: outcome.status,
        pendingActionId: null,
        pendingSince: null,
        lastRunId: run.id,
        ...(outcome.ledgerId ? { lastLedgerId: outcome.ledgerId } : {}),
        errorCode: outcome.status === 'error' ? (outcome.errorCode ?? 'WRITE_FAILED') : null,
        errorMessage: outcome.status === 'error' ? (outcome.errorMessage ?? null) : null,
      })
      .where(and(ofLink(run.organizationId, deadlineId), eq(calendarEventLinks.pendingActionId, logicalActionId)));
  }

  private async markUncertain(run: CalendarSyncRunRow, deadlineId: string, logicalActionId: string, ledgerId: string): Promise<void> {
    await this.db
      .update(calendarEventLinks)
      .set({ status: 'uncertain', lastLedgerId: ledgerId, lastRunId: run.id, errorCode: null, errorMessage: null })
      .where(and(ofLink(run.organizationId, deadlineId), eq(calendarEventLinks.pendingActionId, logicalActionId)));
  }

  private async upsertLink(
    run: CalendarSyncRunRow,
    deadlineId: string,
    eventId: string,
    fields: Partial<Pick<LinkRow, 'status' | 'eventState' | 'writtenFingerprint' | 'writtenAt' | 'errorCode' | 'errorMessage'>>,
  ): Promise<void> {
    const org = run.organizationId;
    await this.db.insert(calendarEventLinks).values({ organizationId: org, deadlineId, eventId, lastRunId: run.id }).onConflictDoNothing();
    await this.db
      .update(calendarEventLinks)
      .set({
        ...fields,
        ...(fields.status && fields.status !== 'error' ? { errorCode: null, errorMessage: null } : {}),
        lastRunId: run.id,
      })
      .where(and(ofLink(org, deadlineId), sql`${calendarEventLinks.pendingActionId} is null`));
  }

  private async readLink(organizationId: string, deadlineId: string): Promise<LinkRow | null> {
    const [link] = await this.db.select().from(calendarEventLinks).where(ofLink(organizationId, deadlineId)).limit(1);
    return link ?? null;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Azioni rimaste a metà
  // ---------------------------------------------------------------------------------------------------------------

  /**
   * Azione in volo di una scadenza (da un'esecuzione precedente, o interrotta): si guarda il ledger. Conclusa ⇒ se ne
   * registra l'esito; fallita o annullata ⇒ si chiude; incerta ⇒ riconciliazione con prova (lettura dell'evento);
   * prenotata e mai reclamata ⇒ la si porta a termine con lo stesso payload; nessuna riga ⇒ chiusa se vecchia.
   */
  private async settlePending(run: CalendarSyncRunRow, state: RunState, link: LinkRow): Promise<void> {
    const org = run.organizationId;
    const logicalActionId = link.pendingActionId;
    if (!logicalActionId) return;
    const [row] = await this.db
      .select()
      .from(ledger)
      .where(and(eq(ledger.organizationId, org), eq(ledger.logicalActionId, logicalActionId)))
      .limit(1);
    if (!row) {
      const stale = this.clock.now().getTime() - CALENDAR_RUN_STALE_SECONDS * 1000;
      if (link.pendingSince && Date.parse(link.pendingSince) < stale) {
        // Prenotata ma mai arrivata al ledger (interruzione o diniego): nessun effetto possibile con quella azione.
        await this.release(run, link.deadlineId, logicalActionId, { status: 'pending', ledgerId: null });
      } else {
        state.warnings.add('ACTION_IN_PROGRESS', 'Scrittura appena prenotata da un\'altra esecuzione.', link.deadlineId);
      }
      return;
    }
    const payload = row.payload as JsonObject;
    switch (row.status) {
      case 'COMPLETED':
        await this.applyCompleted(run, link.deadlineId, logicalActionId, row.id, row.operationType, payload, null);
        return;
      case 'FAILED':
      case 'CANCELLED':
        await this.release(run, link.deadlineId, logicalActionId, { status: 'pending', ledgerId: row.id });
        return;
      case 'UNKNOWN': {
        const result = await this.gateway.reconcile(org, row.id);
        if (result.status === 'COMPLETED') {
          await this.applyCompleted(run, link.deadlineId, logicalActionId, row.id, row.operationType, payload, null);
        } else if (result.status === 'FAILED') {
          await this.release(run, link.deadlineId, logicalActionId, { status: 'pending', ledgerId: row.id });
        } else if (result.status === 'NOT_RECONCILABLE') {
          state.warnings.add('ACTION_IN_PROGRESS', 'Esito incerto in corso di riconciliazione altrove.', link.deadlineId);
          return;
        } else {
          await this.markUncertain(run, link.deadlineId, logicalActionId, row.id);
          state.counts.actionsUncertain++;
          state.warnings.add(
            'RECONCILIATION_INCONCLUSIVE',
            'La lettura dell\'evento non ha chiarito l\'esito incerto: nessuna nuova scrittura su questa scadenza (vedi il registro delle azioni).',
            link.deadlineId,
          );
          return;
        }
        state.counts.actionsReconciled++;
        state.warnings.add(
          'ACTION_RECONCILED',
          result.status === 'COMPLETED'
            ? 'Esito incerto chiarito leggendo l\'evento: la scrittura era avvenuta (prova nel registro delle azioni).'
            : 'Esito incerto chiarito leggendo l\'evento: la scrittura non era avvenuta, si riprende con una nuova azione (prova nel registro).',
          link.deadlineId,
        );
        return;
      }
      case 'PENDING': {
        // Prenotata nel ledger ma mai reclamata: stessa azione logica, stesso payload (il Governor la rivaluta).
        state.writes++;
        const result = await this.gateway.execute(org, {
          organizationId: org,
          agentKey: CALENDAR_AGENT_KEY,
          logicalActionId,
          operationType: row.operationType,
          payload,
          maxCostCents: 0,
        });
        // Limite o identificativo già usato: l'azione si chiude e la scadenza si riprende nel passaggio normale.
        await this.handleWriteResult(run, state, link.deadlineId, logicalActionId, row.operationType, payload, result, null);
        return;
      }
      default:
        // EXECUTING con lease valido o RECONCILING: in mano a un altro esecutore.
        state.warnings.add('ACTION_IN_PROGRESS', 'Scrittura in corso presso un altro esecutore.', link.deadlineId);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Letture
  // ---------------------------------------------------------------------------------------------------------------

  private async lookup(run: CalendarSyncRunRow, state: RunState, eventId: string): Promise<CalendarObservedEvent | 'missing'> {
    const result = parseCalendarEventLookup(
      await this.read(run, state, 'calendar.event.get', { calendarId: CALENDAR_RESOURCE, eventId }, `get:${eventId}`),
    );
    if (!result) throw new CalendarAbort('RESPONSE_INVALID', MESSAGES.RESPONSE_INVALID);
    return result.found && result.event ? result.event : 'missing';
  }

  /** Lettura tramite il Gateway, con l'attesa sui limiti (indicata dal servizio o esponenziale troncata). */
  private async read(run: CalendarSyncRunRow, state: RunState, operationType: string, payload: JsonObject, id: string): Promise<unknown> {
    for (let attempt = 1; ; attempt++) {
      const result = await this.gateway.execute(run.organizationId, {
        organizationId: run.organizationId,
        agentKey: CALENDAR_AGENT_KEY,
        logicalActionId: `calendar:${run.id}:${id}:${attempt}`.slice(0, 200),
        operationType,
        payload,
        maxCostCents: 0,
      });
      if (result.status === 'READ_COMPLETED') return result.result;
      if (result.status === 'DENIED' || result.status === 'APPROVAL_REQUIRED') {
        throw this.denied(result.decision.ruleCode, result.decision.reason, operationType);
      }
      if (result.status !== 'READ_FAILED') throw new CalendarAbort('INTERNAL', MESSAGES.INTERNAL);
      const code: CalendarOutcomeCode =
        result.errorCode && PROVIDER_CODES.has(result.errorCode as CalendarOutcomeCode)
          ? (result.errorCode as CalendarOutcomeCode)
          : result.error.startsWith('ProviderTimeoutError')
            ? 'TIMEOUT'
            : 'INTERNAL';
      if (code !== 'RATE_LIMITED') throw new CalendarAbort(code, MESSAGES[code]);
      const wait = result.retryAfterSeconds ?? Math.min(this.maxWaitSeconds, 2 ** (attempt - 1));
      if (wait > this.maxWaitSeconds) {
        throw new CalendarAbort('RATE_LIMITED', `${MESSAGES.RATE_LIMITED} Attesa chiesta di ${wait} s, oltre il tetto di ${this.maxWaitSeconds} s: riprova più tardi.`);
      }
      if (attempt >= this.maxAttempts) {
        throw new CalendarAbort('RATE_LIMITED', `${MESSAGES.RATE_LIMITED} Tentativi finiti (${this.maxAttempts}): riprova più tardi.`);
      }
      await this.progress(run, state);
      await this.sleep(wait * 1000);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Registro
  // ---------------------------------------------------------------------------------------------------------------

  private async progress(run: CalendarSyncRunRow, state: RunState): Promise<void> {
    const rows = await this.db
      .update(calendarSyncRuns)
      .set({ ...state.counts, warnings: state.warnings.toJson(), heartbeatAt: this.now() })
      .where(this.mine(run))
      .returning({ id: calendarSyncRuns.id });
    if (rows.length === 0) throw new CalendarLost();
  }

  private async finish(
    run: CalendarSyncRunRow,
    state: RunState,
    outcome: { status: 'completed' } | { status: 'failed'; outcome: CalendarOutcomeCode; message: string; ruleCode: string | null },
  ): Promise<void> {
    const now = this.now();
    const rows = await this.db
      .update(calendarSyncRuns)
      .set({
        ...state.counts,
        warnings: state.warnings.toJson(),
        heartbeatAt: now,
        finishedAt: now,
        ...(outcome.status === 'completed'
          ? { status: 'completed' }
          : { status: 'failed', outcomeCode: outcome.outcome, message: outcome.message, ruleCode: outcome.ruleCode }),
      })
      .where(this.mine(run))
      .returning({ id: calendarSyncRuns.id });
    if (rows.length === 0) throw new CalendarLost();
  }

  private mine(run: CalendarSyncRunRow) {
    return and(ofRun(run.organizationId, run.id), eq(calendarSyncRuns.status, 'running'), eq(calendarSyncRuns.executor, this.options.executorId));
  }
}
