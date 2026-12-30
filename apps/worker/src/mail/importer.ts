import { createHash } from 'node:crypto';
import {
  MAIL_AGENT_KEYS,
  MAIL_PAGE_SIZE,
  MAIL_QUEUED_EXPIRY_SECONDS,
  MAIL_RESOURCE,
  MAIL_RUN_STALE_SECONDS,
  mailListPayload,
  type MailImportJob,
  type MailOutcomeCode,
  type MailPurpose,
  type MailRunCounts,
  type MailWarning,
  MAIL_FAILURE_EFFECT,
  sleepAwareOutcome,
} from '@iconweave/contracts';
import {
  classifyLeadMessage,
  decodeHtmlEntities,
  F24_PDF_LIMITS,
  isF24Attachment,
  MAIL_EXCERPT_MAX,
  MAIL_IGNORE_REASONS,
  MAIL_SUBJECT_MAX,
  type MailIgnoreReason,
  messageInstant,
  parseFromHeader,
  plainText,
  readF24Text,
} from '@iconweave/core';
import { Logger } from '@nestjs/common';
import { and, type AnyPgColumn, type Database, desc, eq, inArray, lt, or, schema, sql } from '@iconweave/database';
import { type SleepWitness, sleptOwnRuns } from '../system-presence.js';
import {
  extractPdfText,
  type GmailAttachmentRecord,
  type GmailMessageRecord,
  type GmailPageRecord,
  parseGmailAttachment,
  parseGmailPage,
  type PdfLimits,
  type PdfTextResult,
  type ToolGateway,
} from '@iconweave/integrations';
import { romeDate } from '../fic/config.js';
import { postgresCode } from '../fic/runs.js';
import { firstWindowStart } from './config.js';
import { emptyMailCounts, messageRef, type MailRunRow, MailWarningList, ofMailRun, closeQueuedMailRun } from './runs.js';

// Lettura della posta in sola lettura, eseguita dal worker. Ogni pagina e ogni allegato sono azioni dell'agente
// dello scopo (`cmo` per i candidati lead, `cfo` per gli F24), valutate dal Governor e portate a termine dal Tool
// Gateway: senza capability la lettura si ferma «permesso mancante» e nessuna richiesta parte; l'altra lettura è
// un'esecuzione a sé e prosegue. Nessuna transazione aperta durante le chiamate di rete; ogni messaggio si scrive in
// una transazione a sé; ripetibile (candidato unico per messaggio, bozza unica per messaggio e allegato).
// Testo, oggetto, mittente e PDF sono dati: decidono solo le regole di `@iconweave/core`, che non leggono il corpo.

const { mailRuns, mailLeadCandidates, taxPayments, clients, clientContacts, suppliers } = schema;

/** Messaggi dell'esito, scritti qui: nessun testo del servizio finisce nel registro. */
const MESSAGES: Record<MailOutcomeCode, string> = {
  NOT_CONFIGURED:
    'Posta non configurata: nel file .env del worker manca una tra GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN ' +
    'e GMAIL_MAILBOX. Nessuna richiesta inviata.',
  DENIED: 'Permesso mancante.',
  UNAUTHORIZED:
    'Google ha rifiutato le credenziali della posta: token di aggiornamento scaduto (sei mesi senza uso, oppure 7 giorni se ' +
    'il progetto Google è «Esterno» e in prova), accesso revocato o limitato da un amministratore, password cambiata, oppure ' +
    'GMAIL_CLIENT_ID/GMAIL_CLIENT_SECRET errati. Controlla il tipo di utenti e lo stato di pubblicazione del progetto, poi ' +
    'ripeti pnpm mail:setup.',
  FORBIDDEN:
    "Gmail ha negato la lettura: manca il permesso di sola lettura (gmail.readonly), il consenso è più largo del " +
    "previsto oppure l'amministratore del dominio ha bloccato l'app. Ripeti pnpm mail:setup.",
  MAILBOX_MISMATCH:
    'Il consenso autorizza una casella diversa da GMAIL_MAILBOX: nessun messaggio letto. Ripeti pnpm mail:setup con la casella giusta.',
  RATE_LIMITED: 'Limiti di utilizzo di Gmail raggiunti.',
  NOT_SENT:
    'Gmail non raggiunto: la richiesta non è partita (rete del computer assente o nome del server non trovato). Riprova più ' +
    'tardi: ciò che è già stato scritto resta.',
  NETWORK: 'Gmail non raggiungibile (errore di rete). Riprova più tardi: ciò che è già stato scritto resta.',
  TIMEOUT: 'Gmail non ha risposto in tempo. Riprova più tardi: ciò che è già stato scritto resta.',
  SERVER_ERROR: 'Gmail non è disponibile (errore del servizio). Riprova più tardi: ciò che è già stato scritto resta.',
  RESPONSE_INVALID: 'Risposta di Gmail con una forma inattesa: lettura interrotta.',
  REQUEST_REJECTED: 'Gmail ha rifiutato la richiesta.',
  ALREADY_RUNNING: "Un'altra lettura della posta con lo stesso scopo è già in corso per questa azienda.",
  INTERNAL: 'Errore interno del worker durante la lettura della posta: ciò che è già stato scritto resta, riprova.',
  WORKER_STOPPED: 'Lettura interrotta: il worker si è fermato durante il lavoro. Se era pianificata si riprova da sola, altrimenti chiedila di nuovo.',
  WORKER_LOST: 'Lettura interrotta: il worker ha smesso di dare segni di vita (arresto imprevisto). Se era pianificata si riprova da sola, altrimenti chiedila di nuovo.',
  SYSTEM_SLEPT:
    'Lettura interrotta dal sonno del computer: se era pianificata si riprova da sola appena il computer è sveglio, ' +
    'altrimenti chiedila di nuovo.',
};

/** Motivi di scarto in parole, al singolare e al plurale, per l'avviso riassuntivo: solo numeri, nessun dato dei messaggi. */
const IGNORE_REASON_TEXT: Record<MailIgnoreReason, { one: string; many: string }> = {
  SENDER_INVALID: { one: 'mittente non leggibile', many: 'mittenti non leggibili' },
  LABEL_EXCLUDED: { one: 'con etichetta esclusa', many: 'con etichetta esclusa' },
  AUTOMATED_HEADER: { one: 'posta automatica (intestazioni)', many: 'posta automatica (intestazioni)' },
  AUTOMATED_SENDER: { one: 'mittente automatico', many: 'mittenti automatici' },
  OWN_MAILBOX: { one: 'dalla casella o dal suo dominio', many: 'dalla casella o dal suo dominio' },
  KNOWN_SENDER: { one: 'mittente già noto', many: 'mittenti già noti' },
};

/**
 * Avviso informativo con i conteggi degli scarti per motivo, nell'ordine delle regole (`MAIL_IGNORE_REASONS`):
 * testo deterministico, solo numeri. Null se nessun messaggio è stato scartato dalle regole.
 */
export function ignoredSummary(counts: Readonly<Partial<Record<MailIgnoreReason, number>>>): MailWarning | null {
  const parts = MAIL_IGNORE_REASONS.flatMap((reason) => {
    const count = counts[reason] ?? 0;
    if (count <= 0) return [];
    const text = IGNORE_REASON_TEXT[reason];
    return [`${count} ${count === 1 ? text.one : text.many}`];
  });
  if (parts.length === 0) return null;
  const total = MAIL_IGNORE_REASONS.reduce((sum, reason) => sum + Math.max(0, counts[reason] ?? 0), 0);
  return { code: 'IGNORED_BY_REASON', message: `Messaggi scartati dalle regole: ${total} (${parts.join(', ')}).`, messageRef: null };
}

const PROVIDER_CODES = new Set<MailOutcomeCode>([
  'NOT_CONFIGURED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'MAILBOX_MISMATCH',
  'RATE_LIMITED',
  'NOT_SENT',
  'NETWORK',
  'TIMEOUT',
  'SERVER_ERROR',
  'RESPONSE_INVALID',
  'REQUEST_REJECTED',
]);

class MailAbort extends Error {
  constructor(
    readonly outcome: MailOutcomeCode,
    message: string,
    readonly ruleCode: string | null = null,
  ) {
    super(message);
  }
}

/** L'esecuzione non è più di questo esecutore: ci si ferma senza scrivere. */
class MailLost extends Error {}

export interface MailImporterOptions {
  db: Database;
  gateway: ToolGateway;
  /** `MAIL_IMPORT_FROM`; null ⇒ 30 giorni prima. */
  importFrom: string | null;
  /** Indirizzo della casella (per scartare i messaggi della casella stessa); null se non configurata. */
  mailbox: string | null;
  executorId: string;
  /** Istanza del worker registrata all'avvio (migrazione 0063): l'esecuzione presa la porta con sé. */
  workerInstanceId?: string | null;
  clock?: { now(): Date };
  sleep?: (ms: number) => Promise<void>;
  /** Tetto all'attesa chiesta dal servizio o dal conto delle unità, in secondi. Predefinito 120. */
  maxWaitSeconds?: number;
  /** Tentativi per pagina o allegato in caso di limiti. Predefinito 5. */
  maxAttempts?: number;
  pageSize?: number;
  /** Tetto di messaggi per esecuzione: oltre, i più vecchi restano per la prossima. Predefinito 500. */
  maxMessages?: number;
  /** Sovrapposizione tra una finestra e la successiva, in secondi. Predefinita un giorno. */
  overlapSeconds?: number;
  pdfLimits?: PdfLimits;
  /** Estrazione del testo dal PDF (predefinita quella isolata di `@iconweave/integrations`). */
  extractText?: (bytes: Uint8Array, limits: PdfLimits) => Promise<PdfTextResult>;
  logger?: Pick<Logger, 'warn' | 'log'>;
  /** Presenza del computer (puntata 107): un errore passeggero durante un sonno diventa `SYSTEM_SLEPT`. */
  presence?: SleepWitness;
}

interface RunState {
  counts: MailRunCounts;
  warnings: MailWarningList;
  /** Scarti delle regole dei lead per motivo (solo conteggi). */
  ignored: Partial<Record<MailIgnoreReason, number>>;
}

export class MailImporter {
  private readonly db: Database;
  private readonly gateway: ToolGateway;
  private readonly clock: { now(): Date };
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxWaitSeconds: number;
  private readonly maxAttempts: number;
  private readonly pageSize: number;
  private readonly maxMessages: number;
  private readonly overlapMs: number;
  private readonly pdfLimits: PdfLimits;
  private readonly extractText: (bytes: Uint8Array, limits: PdfLimits) => Promise<PdfTextResult>;

  constructor(private readonly options: MailImporterOptions) {
    this.db = options.db;
    this.gateway = options.gateway;
    this.clock = options.clock ?? { now: () => new Date() };
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.maxWaitSeconds = options.maxWaitSeconds ?? 120;
    this.maxAttempts = options.maxAttempts ?? 5;
    this.pageSize = options.pageSize ?? MAIL_PAGE_SIZE;
    this.maxMessages = options.maxMessages ?? 500;
    this.overlapMs = (options.overlapSeconds ?? 86_400) * 1000;
    this.pdfLimits = options.pdfLimits ?? F24_PDF_LIMITS;
    this.extractText = options.extractText ?? extractPdfText;
    if (!(this.pageSize >= 1 && this.pageSize <= 100)) throw new Error('Messaggi per pagina tra 1 e 100');
  }

  private now(): string {
    return this.clock.now().toISOString();
  }

  /** Esegue il lavoro `{organizationId, runId}`. Consegna ripetuta: una lettura conclusa o in corso altrove non si ripete. */
  async run(job: MailImportJob): Promise<MailRunRow | null> {
    const run = await this.claim(job);
    if (run) {
      const mark = this.options.presence?.mark();
      const state: RunState = { counts: emptyMailCounts(), warnings: new MailWarningList(), ignored: {} };
      try {
        const cursorBefore = await this.execute(run, state);
        await this.finish(run, state, { status: 'completed', cursorBefore });
      } catch (error) {
        if (!(error instanceof MailLost)) {
          const abort = error instanceof MailAbort ? error : new MailAbort('INTERNAL', MESSAGES.INTERNAL);
          if (!(error instanceof MailAbort)) {
            this.options.logger?.warn(`Lettura della posta ${run.id}: errore interno (${error instanceof Error ? error.name : 'errore'})`);
          }
          // Un errore passeggero mentre il computer dormiva non dice nulla sul servizio (puntata 107).
          const slept = mark !== undefined && this.options.presence!.sleptSince(mark);
          const outcome = slept ? sleepAwareOutcome(abort.outcome, MAIL_FAILURE_EFFECT, true) : abort.outcome;
          const same = outcome === abort.outcome;
          await this.finish(run, state, {
            status: 'failed',
            outcome,
            message: same ? abort.message : MESSAGES[outcome],
            ruleCode: same ? abort.ruleCode : null,
          }).catch(
            (finishError: unknown) => {
              if (!(finishError instanceof MailLost)) throw finishError;
            },
          );
          if (!(error instanceof MailAbort)) throw error;
        }
      }
    }
    const [row] = await this.db.select().from(mailRuns).where(ofMailRun(job.organizationId, job.runId)).limit(1);
    return row ?? null;
  }

  /** Chiude come non completate le letture abbandonate (in corso senza segni di vita, accodate da troppo). */
  async closeAbandoned(organizationId: string | null, exceptRunId: string | null = null): Promise<number> {
    const now = this.clock.now();
    const stale = new Date(now.getTime() - MAIL_RUN_STALE_SECONDS * 1000).toISOString();
    const expired = new Date(now.getTime() - MAIL_QUEUED_EXPIRY_SECONDS * 1000).toISOString();
    const scope = and(
      organizationId ? eq(mailRuns.organizationId, organizationId) : undefined,
      exceptRunId ? sql`${mailRuns.id} <> ${exceptRunId}` : undefined,
    );
    // Prima quelle della propria istanza rimaste ferme perché il computer dormiva (puntata 109), poi tutte le altre.
    const slept = await this.closeSleptOwnRuns(scope, stale, now);
    const rows = await this.db
      .update(mailRuns)
      .set({
        status: 'failed',
        outcomeCode: 'INTERNAL',
        message: 'Lettura abbandonata: il worker si è fermato o il lavoro non è più stato eseguito. Riprova.',
        finishedAt: now.toISOString(),
      })
      .where(
        and(
          scope,
          or(
            and(eq(mailRuns.status, 'running'), lt(mailRuns.heartbeatAt, stale)),
            and(eq(mailRuns.status, 'queued'), lt(mailRuns.requestedAt, expired)),
          ),
        ),
      )
      .returning({ id: mailRuns.id });
    return slept + rows.length;
  }

  /**
   * Giro delle letture pianificate (puntata 109), col computer sveglio da abbastanza: chiude `SYSTEM_SLEPT` le esecuzioni
   * della propria istanza rimaste ferme per un sonno, di tutte le aziende, così il turno non le conta e si riprova. Le
   * altre non si toccano qui.
   */
  async closeSleptRuns(): Promise<number> {
    const now = this.clock.now();
    return this.closeSleptOwnRuns(undefined, new Date(now.getTime() - MAIL_RUN_STALE_SECONDS * 1000).toISOString(), now);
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
    const own = and(scope, eq(mailRuns.status, 'running'), eq(mailRuns.workerInstanceId, instanceId), lt(mailRuns.heartbeatAt, stale));
    const candidates = await this.db.select({ id: mailRuns.id, workerInstanceId: mailRuns.workerInstanceId, heartbeatAt: mailRuns.heartbeatAt }).from(mailRuns).where(own);
    const slept = sleptOwnRuns(
      candidates.map((row) => ({ id: row.id, workerInstanceId: row.workerInstanceId, lastSignAt: row.heartbeatAt ? new Date(row.heartbeatAt) : null })),
      { instanceId, presence },
    );
    if (slept.length === 0) return 0;
    const rows = await this.db
      .update(mailRuns)
      .set({ status: 'failed', outcomeCode: 'SYSTEM_SLEPT', message: MESSAGES.SYSTEM_SLEPT, finishedAt: now.toISOString() })
      .where(and(own, inArray(mailRuns.id, slept.map((row) => row.id))))
      .returning({ id: mailRuns.id });
    return rows.length;
  }

  /**
   * Finestra della lettura: la prima da `MAIL_IMPORT_FROM`; poi dall'ultima completata dello stesso scopo, con la
   * sovrapposizione. Se l'ultima ha raggiunto il tetto (`cursor_before`), si riprende lo stesso passaggio dai
   * messaggi più vecchi rimasti, poi si torna alla posta nuova.
   */
  private async window(run: MailRunRow, now: Date): Promise<{ from: Date; to: Date; scanBefore: Date }> {
    const [previous] = await this.db
      .select()
      .from(mailRuns)
      .where(and(eq(mailRuns.organizationId, run.organizationId), eq(mailRuns.purpose, run.purpose), eq(mailRuns.status, 'completed')))
      .orderBy(desc(mailRuns.finishedAt), desc(mailRuns.requestedAt))
      .limit(1);
    if (previous?.windowFrom && previous.windowTo && previous.cursorBefore) {
      const from = new Date(previous.windowFrom);
      const to = new Date(previous.windowTo);
      const resume = Math.min(Date.parse(previous.cursorBefore) + this.overlapMs, to.getTime());
      return { from, to, scanBefore: new Date(Math.max(resume, from.getTime() + 1000)) };
    }
    if (previous?.windowTo) {
      return { from: new Date(Date.parse(previous.windowTo) - this.overlapMs), to: now, scanBefore: now };
    }
    return { from: firstWindowStart({ importFrom: this.options.importFrom }, now), to: now, scanBefore: now };
  }

  private async claim(job: MailImportJob): Promise<MailRunRow | null> {
    const { organizationId, runId } = job;
    const [run] = await this.db.select().from(mailRuns).where(ofMailRun(organizationId, runId)).limit(1);
    if (!run) return null;
    const now = this.clock.now();
    const nowIso = now.toISOString();
    const stale = new Date(now.getTime() - MAIL_RUN_STALE_SECONDS * 1000).toISOString();

    if (run.status === 'running') {
      if (!run.heartbeatAt || Date.parse(run.heartbeatAt) >= Date.parse(stale)) return null;
      // Ripresa dopo un arresto: stessa finestra, da capo (la lettura è ripetibile), contatori azzerati.
      const [taken] = await this.db
        .update(mailRuns)
        .set({ executor: this.options.executorId,
          workerInstanceId: this.options.workerInstanceId ?? null, heartbeatAt: nowIso, ...emptyMailCounts(), warnings: [] })
        .where(and(ofMailRun(organizationId, runId), eq(mailRuns.status, 'running'), eq(mailRuns.heartbeatAt, run.heartbeatAt)))
        .returning();
      return taken ?? null;
    }
    if (run.status !== 'queued') return null;

    await this.closeAbandoned(organizationId, runId);
    const window = await this.window(run, now);
    if (window.from.getTime() >= window.scanBefore.getTime()) {
      await closeQueuedMailRun(this.db, organizationId, runId, 'failed', 'REQUEST_REJECTED',
        'Finestra non valida: MAIL_IMPORT_FROM è nel futuro.', nowIso);
      return null;
    }
    try {
      const [claimed] = await this.db
        .update(mailRuns)
        .set({
          status: 'running',
          startedAt: nowIso,
          heartbeatAt: nowIso,
          executor: this.options.executorId,
          workerInstanceId: this.options.workerInstanceId ?? null,
          windowFrom: window.from.toISOString(),
          windowTo: window.to.toISOString(),
          scanBefore: window.scanBefore.toISOString(),
        })
        .where(and(ofMailRun(organizationId, runId), eq(mailRuns.status, 'queued')))
        .returning();
      return claimed ?? null;
    } catch (error) {
      const pg = postgresCode(error);
      if (pg?.code !== '23505' || pg.constraint !== 'mail_runs_one_running_uq') throw error;
      await closeQueuedMailRun(this.db, organizationId, runId, 'skipped', 'ALREADY_RUNNING', MESSAGES.ALREADY_RUNNING, nowIso);
      return null;
    }
  }

  /** Legge le pagine della finestra fino al tetto; restituisce il cursore se il tetto è stato raggiunto. */
  private async execute(run: MailRunRow, state: RunState): Promise<string | null> {
    if (!run.windowFrom || !run.scanBefore) throw new MailAbort('INTERNAL', MESSAGES.INTERNAL);
    const purpose = run.purpose as MailPurpose;
    const after = Math.floor(Date.parse(run.windowFrom) / 1000);
    const before = Math.ceil(Date.parse(run.scanBefore) / 1000);
    let pageToken: string | null = null;
    let processed = 0;
    let oldest: number | null = null;
    for (let page = 1; ; page++) {
      if (page > 1000) throw new MailAbort('RESPONSE_INVALID', `${MESSAGES.RESPONSE_INVALID} Troppe pagine.`);
      const result: GmailPageRecord = await this.readPage(run, state, purpose, { after, before, pageToken }, page);
      for (const message of result.messages) {
        state.counts.messagesRead++;
        processed++;
        const instant = messageInstant(message.internalDate);
        if (instant) oldest = oldest === null ? instant.getTime() : Math.min(oldest, instant.getTime());
        if (purpose === 'leads') await this.leadMessage(run, state, message);
        else await this.f24Message(run, state, message);
        await this.progress(run, state);
      }
      await this.progress(run, state);
      if (!result.nextPageToken) return null;
      if (processed >= this.maxMessages && oldest !== null) {
        const floor = Date.parse(run.windowFrom);
        const cursor = Math.max(floor, Math.min(oldest, Date.parse(run.scanBefore)));
        state.warnings.add({
          code: 'LIMIT_REACHED',
          message: `Letti ${processed} messaggi, il tetto per esecuzione: i più vecchi si leggono alla prossima lettura.`,
          messageRef: null,
        });
        return new Date(cursor).toISOString();
      }
      pageToken = result.nextPageToken;
    }
  }

  /** Azione tramite il Gateway, con l'attesa sui limiti (indicata dal servizio o esponenziale troncata). */
  private async act(run: MailRunRow, state: RunState, operationType: string, payload: Record<string, string | number | null>, id: string): Promise<unknown> {
    const agentKey = MAIL_AGENT_KEYS[run.purpose as MailPurpose];
    for (let attempt = 1; ; attempt++) {
      const result = await this.gateway.execute(run.organizationId, {
        organizationId: run.organizationId,
        agentKey,
        logicalActionId: `mail:${run.id}:${id}:${attempt}`,
        operationType,
        payload,
        maxCostCents: 0,
      });
      if (result.status === 'READ_COMPLETED') return result.result;
      if (result.status === 'DENIED' || result.status === 'APPROVAL_REQUIRED') {
        const { ruleCode, reason } = result.decision;
        const message = ruleCode.startsWith('CAPABILITY_')
          ? `Permesso mancante (${ruleCode}): l'agente ${agentKey} non ha una capability valida per ${operationType} sulla ` +
            `risorsa ${MAIL_RESOURCE}. Concedila dalla pagina Impostazioni. Nessuna richiesta inviata.`
          : `Lettura negata dal Governor (${ruleCode}): ${reason} Nessuna richiesta inviata.`;
        throw new MailAbort('DENIED', message, ruleCode);
      }
      if (result.status !== 'READ_FAILED') throw new MailAbort('INTERNAL', MESSAGES.INTERNAL);
      const code: MailOutcomeCode =
        result.errorCode && PROVIDER_CODES.has(result.errorCode as MailOutcomeCode)
          ? (result.errorCode as MailOutcomeCode)
          : result.error.startsWith('ProviderTimeoutError')
            ? 'TIMEOUT'
            : 'INTERNAL';
      if (code !== 'RATE_LIMITED') throw new MailAbort(code, MESSAGES[code]);
      const wait = result.retryAfterSeconds ?? Math.min(this.maxWaitSeconds, 2 ** (attempt - 1));
      if (wait > this.maxWaitSeconds) {
        throw new MailAbort('RATE_LIMITED', `${MESSAGES.RATE_LIMITED} Attesa chiesta di ${wait} s, oltre il tetto di ${this.maxWaitSeconds} s: riprova più tardi.`);
      }
      if (attempt >= this.maxAttempts) {
        throw new MailAbort('RATE_LIMITED', `${MESSAGES.RATE_LIMITED} Tentativi finiti (${this.maxAttempts}): riprova più tardi.`);
      }
      await this.progress(run, state);
      await this.sleep(wait * 1000);
    }
  }

  private async readPage(
    run: MailRunRow,
    state: RunState,
    purpose: MailPurpose,
    window: { after: number; before: number; pageToken: string | null },
    page: number,
  ): Promise<GmailPageRecord> {
    const payload = mailListPayload({ purpose, ...window, limit: this.pageSize });
    const result = parseGmailPage(await this.act(run, state, 'mail.messages.list', payload, `page:${page}`));
    if (!result) throw new MailAbort('RESPONSE_INVALID', MESSAGES.RESPONSE_INVALID);
    return result;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Candidati lead
  // ---------------------------------------------------------------------------------------------------------------

  /** Indirizzi (minuscoli) di clienti, referenti e fornitori dell'azienda tra quelli indicati. */
  private async knownAddresses(organizationId: string, addresses: string[]): Promise<Set<string>> {
    if (addresses.length === 0) return new Set();
    const lower = (column: AnyPgColumn) => sql<string>`lower(btrim(${column}))`;
    const rows = await Promise.all([
      this.db.select({ email: lower(clients.email) }).from(clients)
        .where(and(eq(clients.organizationId, organizationId), inArray(lower(clients.email), addresses))),
      this.db.select({ email: lower(clientContacts.email) }).from(clientContacts)
        .where(and(eq(clientContacts.organizationId, organizationId), inArray(lower(clientContacts.email), addresses))),
      this.db.select({ email: lower(suppliers.email) }).from(suppliers)
        .where(and(eq(suppliers.organizationId, organizationId), inArray(lower(suppliers.email), addresses))),
    ]);
    return new Set(rows.flat().map((row) => row.email));
  }

  private skip(state: RunState, message: GmailMessageRecord, detail: string): void {
    state.counts.messagesIgnored++;
    state.warnings.add({ code: 'MESSAGE_SKIPPED', message: `Messaggio non valutato: ${detail}.`, messageRef: messageRef(message.id) });
  }

  private async leadMessage(run: MailRunRow, state: RunState, message: GmailMessageRecord): Promise<void> {
    const [seen] = await this.db
      .select({ id: mailLeadCandidates.id })
      .from(mailLeadCandidates)
      .where(and(eq(mailLeadCandidates.organizationId, run.organizationId), eq(mailLeadCandidates.messageId, message.id)))
      .limit(1);
    if (seen) {
      state.counts.messagesAlreadySeen++;
      return;
    }
    const sender = parseFromHeader(message.headers.from);
    const known = await this.knownAddresses(run.organizationId, sender ? [sender.address] : []);
    const decision = classifyLeadMessage(message, { mailbox: this.options.mailbox ?? '', knownAddresses: known });
    // Dei messaggi scartati non resta nulla, a parte il conteggio (anche per motivo, nell'avviso riassuntivo).
    if (decision.kind === 'ignored') {
      state.counts.messagesIgnored++;
      state.ignored[decision.reason] = (state.ignored[decision.reason] ?? 0) + 1;
      state.warnings.setSummary(ignoredSummary(state.ignored));
      return;
    }
    const receivedAt = messageInstant(message.internalDate);
    if (!receivedAt) return this.skip(state, message, 'data di arrivo mancante');
    try {
      const inserted = await this.db
        .insert(mailLeadCandidates)
        .values({
          organizationId: run.organizationId,
          runId: run.id,
          messageId: message.id,
          threadId: message.threadId,
          senderName: decision.sender.name,
          senderAddress: decision.sender.address,
          subject: plainText(message.headers.subject, MAIL_SUBJECT_MAX),
          receivedAt: receivedAt.toISOString(),
          excerpt: plainText(decodeHtmlEntities(message.snippet ?? ''), MAIL_EXCERPT_MAX),
          createdAt: this.now(),
          updatedAt: this.now(),
        })
        .onConflictDoNothing()
        .returning({ id: mailLeadCandidates.id });
      if (inserted.length > 0) state.counts.candidatesCreated++;
      else state.counts.messagesAlreadySeen++;
    } catch (error) {
      const pg = postgresCode(error);
      if (!pg) throw error;
      this.skip(state, message, `rifiutato dal database (${pg.constraint ?? pg.code})`);
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // F24
  // ---------------------------------------------------------------------------------------------------------------

  private async f24Message(run: MailRunRow, state: RunState, message: GmailMessageRecord): Promise<void> {
    const subject = message.headers.subject;
    const attachments = message.attachments
      .map((attachment, index) => ({ attachment, index }))
      .filter(({ attachment }) => isF24Attachment({ subject, filename: attachment.filename, mimeType: attachment.mimeType }));
    if (attachments.length === 0) {
      state.counts.messagesIgnored++;
      return;
    }
    const receivedAt = messageInstant(message.internalDate);
    if (!receivedAt) return this.skip(state, message, 'data di arrivo mancante');
    for (const { attachment, index } of attachments) {
      await this.f24Attachment(run, state, message, receivedAt, attachment, index);
    }
  }

  private async f24Attachment(
    run: MailRunRow,
    state: RunState,
    message: GmailMessageRecord,
    receivedAt: Date,
    attachment: GmailAttachmentRecord,
    index: number,
  ): Promise<void> {
    const ref = messageRef(message.id);
    const filename = plainText(attachment.filename, 200) ?? 'allegato.pdf';
    const emailDrafts = and(
      eq(taxPayments.organizationId, run.organizationId),
      eq(taxPayments.source, 'email'),
      eq(taxPayments.sourceRef, message.id),
    );
    const [byName] = await this.db
      .select({ id: taxPayments.id })
      .from(taxPayments)
      .where(and(emailDrafts, eq(taxPayments.documentRef, filename)))
      .limit(1);
    if (byName) {
      state.counts.messagesAlreadySeen++;
      return;
    }

    let checksum: string | null = null;
    let warning: MailWarning | null = null;
    let reading: { amount: string | null; dueOn: string | null; missing: string[] } = { amount: null, dueOn: null, missing: [] };
    if (attachment.size > this.pdfLimits.maxBytes) {
      warning = { code: 'F24_TOO_LARGE', message: `PDF oltre ${this.pdfLimits.maxBytes} byte: non analizzato, bozza da compilare.`, messageRef: ref };
    } else if (!attachment.attachmentId) {
      warning = { code: 'F24_NOT_DOWNLOADABLE', message: 'Allegato non scaricabile a parte: bozza da compilare.', messageRef: ref };
    } else {
      const bytes = parseGmailAttachment(
        await this.act(run, state, 'mail.attachment.get', { mailbox: MAIL_RESOURCE, messageId: message.id, attachmentId: attachment.attachmentId }, `att:${message.id}:${index}`),
      );
      if (!bytes) throw new MailAbort('RESPONSE_INVALID', MESSAGES.RESPONSE_INVALID);
      state.counts.attachmentsRead++;
      // Il contenuto non si salva: restano l'impronta, il nome del file e il rimando al messaggio.
      checksum = createHash('sha256').update(bytes).digest('hex');
      const [byChecksum] = await this.db
        .select({ id: taxPayments.id })
        .from(taxPayments)
        .where(and(emailDrafts, eq(taxPayments.documentChecksum, checksum)))
        .limit(1);
      if (byChecksum) {
        state.counts.messagesAlreadySeen++;
        return;
      }
      const extracted = await this.extractText(bytes, this.pdfLimits);
      if (extracted.status === 'ok') {
        const read = readF24Text(extracted.text);
        if (!read.recognized) {
          warning = { code: 'F24_NOT_RECOGNIZED', message: 'Il PDF non sembra un modello F24: bozza da compilare.', messageRef: ref };
        }
        reading = { amount: read.amount, dueOn: read.dueOn, missing: [] };
      } else if (extracted.status === 'too_large' || extracted.status === 'too_many_pages') {
        warning = {
          code: 'F24_TOO_LARGE',
          message: `PDF oltre i tetti (${this.pdfLimits.maxBytes} byte, ${this.pdfLimits.maxPages} pagine): non analizzato, bozza da compilare.`,
          messageRef: ref,
        };
      } else if (extracted.status === 'encrypted') {
        warning = { code: 'F24_ENCRYPTED', message: 'PDF protetto da password: bozza da compilare.', messageRef: ref };
      } else {
        warning = {
          code: 'F24_UNREADABLE',
          message: extracted.status === 'timeout' ? 'Analisi del PDF oltre il tempo massimo: bozza da compilare.' : 'PDF illeggibile: bozza da compilare.',
          messageRef: ref,
        };
      }
    }
    if (reading.amount === null) reading.missing.push('importo');
    if (reading.dueOn === null) reading.missing.push('scadenza');

    const now = this.now();
    const year = Number((reading.dueOn ?? romeDate(receivedAt)).slice(0, 4));
    const note =
      'Bozza preparata dalla lettura della posta: ' +
      (reading.missing.length === 0
        ? 'importo e scadenza letti dal PDF.'
        : `${reading.missing.join(' e ')} da compilare (non letti con certezza dal PDF).`) +
      " Controlla il modello e conferma: solo allora l'F24 entra nello scadenzario.";
    try {
      const inserted = await this.db
        .insert(taxPayments)
        .values({
          organizationId: run.organizationId,
          form: 'f24',
          title: `F24 ricevuto per email il ${romeDate(receivedAt)}`,
          referenceYear: year,
          referencePeriod: null,
          dueOn: reading.dueOn,
          amount: reading.amount,
          currency: 'EUR',
          documentRef: filename,
          documentChecksum: checksum,
          source: 'email',
          sourceRef: message.id,
          status: 'draft',
          note,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning({ id: taxPayments.id });
      if (inserted.length === 0) {
        state.counts.messagesAlreadySeen++;
        return;
      }
    } catch (error) {
      const pg = postgresCode(error);
      if (!pg) throw error;
      this.skip(state, message, `bozza rifiutata dal database (${pg.constraint ?? pg.code})`);
      return;
    }
    state.counts.draftsCreated++;
    if (warning) state.warnings.add(warning);
    if (reading.missing.length > 0) {
      state.counts.draftsIncomplete++;
      if (!warning) {
        state.warnings.add({
          code: 'F24_INCOMPLETE',
          message: `Bozza di F24 senza ${reading.missing.join(' e ')}: da compilare prima della conferma.`,
          messageRef: ref,
        });
      }
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Registro
  // ---------------------------------------------------------------------------------------------------------------

  private async progress(run: MailRunRow, state: RunState): Promise<void> {
    const rows = await this.db
      .update(mailRuns)
      .set({ ...state.counts, warnings: state.warnings.toJson(), heartbeatAt: this.now() })
      .where(this.mine(run))
      .returning({ id: mailRuns.id });
    if (rows.length === 0) throw new MailLost();
  }

  private async finish(
    run: MailRunRow,
    state: RunState,
    outcome:
      | { status: 'completed'; cursorBefore: string | null }
      | { status: 'failed'; outcome: MailOutcomeCode; message: string; ruleCode: string | null },
  ): Promise<void> {
    const now = this.now();
    const rows = await this.db
      .update(mailRuns)
      .set({
        ...state.counts,
        warnings: state.warnings.toJson(),
        heartbeatAt: now,
        finishedAt: now,
        ...(outcome.status === 'completed'
          ? { status: 'completed', cursorBefore: outcome.cursorBefore }
          : { status: 'failed', outcomeCode: outcome.outcome, message: outcome.message, ruleCode: outcome.ruleCode }),
      })
      .where(this.mine(run))
      .returning({ id: mailRuns.id });
    if (rows.length === 0) throw new MailLost();
  }

  private mine(run: MailRunRow) {
    return and(ofMailRun(run.organizationId, run.id), eq(mailRuns.status, 'running'), eq(mailRuns.executor, this.options.executorId));
  }
}

