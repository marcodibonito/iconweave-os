import {
  FIC_AGENT_KEY,
  FIC_CONTACT_OPERATIONS,
  FIC_CONTACT_SCOPES,
  FIC_EXPENSE_CATEGORIES_OPERATION,
  FIC_PAYMENT_ACCOUNTS_OPERATION,
  FIC_QUEUED_EXPIRY_SECONDS,
  FIC_RESOURCE,
  FIC_RUN_STALE_SECONDS,
  type FicImportJob,
  IMPORT_FAILURE_EFFECT,
  type ImportCounts,
  sleepAwareOutcome,
  type ImportOutcomeCode,
  type ImportWarning,
} from '@iconweave/contracts';
import { checkIban, invoicePaymentDeadline } from '@iconweave/core';
import { Logger } from '@nestjs/common';
import {
  and,
  applyFicContactEmails,
  asc,
  closeDerivedDeadlines,
  type CommissionRecalcResult,
  type Database,
  eq,
  type FicContactEmailCounts,
  type FicContactEmailRecord,
  type FicContactKind,
  gte,
  inArray,
  isNull,
  lt,
  or,
  schema,
  recalculateCommissionsFor,
  saveFicExpenseCategories,
  saveFicPaymentAccounts,
  type FicPaymentAccountInput,
  sql,
  syncDerivedDeadline,
} from '@iconweave/database';
import { type SleepWitness, sleptOwnRuns } from '../system-presence.js';
import {
  documentRef,
  type FicDirection,
  type FicDocumentRecord,
  type FicPageRecord,
  type NormalizedDocument,
  normalizeFicDocument,
  parseFicPage,
  type ToolGateway,
} from '@iconweave/integrations';
import { romeDate, windowStart } from './config.js';
import { closeQueued, emptyCounts, type ImportRunRow, ofRun, postgresCode, WarningList } from './runs.js';

// Importazione da Fatture in Cloud, in sola lettura, eseguita dal worker. Ogni lettura è un'azione dell'agente `cfo`
// valutata dal Governor e portata a termine dal Tool Gateway (mai una chiamata diretta al fornitore): senza
// capability concessa dal proprietario la lettura è negata, l'importazione chiude «permesso mancante» e il rifiuto
// resta nell'audit. Ogni pagina si rilegge da capo a ogni esecuzione (tutta la finestra); ogni documento si scrive
// in una transazione a sé, mai durante una chiamata di rete. Ripetibile: documento invariato ⇒ nessuna scrittura.
// Testi e numeri letti sono dati: nessuno diventa un comando, una policy o una capability.

const { importRuns, invoices, invoicePayments, clients, suppliers, users } = schema;

/**
 * Conti letti dal fornitore, ricontrollati: identificativo di sole cifre, nome (altrimenti «Conto <id>»), tipo semplice
 * e IBAN valido normalizzato (altrimenti nessuno). Null se la forma non è quella attesa o un identificativo si ripete.
 */
export function parsePaymentAccounts(result: unknown): FicPaymentAccountInput[] | null {
  if (typeof result !== 'object' || result === null || !Array.isArray((result as { accounts?: unknown }).accounts)) return null;
  const seen = new Set<string>();
  const accounts: FicPaymentAccountInput[] = [];
  for (const item of (result as { accounts: unknown[] }).accounts) {
    if (typeof item !== 'object' || item === null) return null;
    const { id, name, type, iban } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[0-9]{1,19}$/.test(id) || seen.has(id)) return null;
    seen.add(id);
    const cleanName = typeof name === 'string' ? name.trim().slice(0, 200) : '';
    const ibanCheck = typeof iban === 'string' && iban.trim() !== '' ? checkIban(iban) : null;
    accounts.push({
      ficAccountId: id,
      name: cleanName === '' ? `Conto ${id}` : cleanName,
      type: typeof type === 'string' && /^[a-z_]{1,30}$/.test(type) ? type : null,
      iban: ibanCheck?.ok ? ibanCheck.iban : null,
    });
  }
  return accounts;
}

/**
 * Ricontrolla le categorie restituite dal Gateway (`{categories: string[]}`, già ripulite dal fornitore): testi non
 * vuoti, senza spazi ai lati, al più 200 caratteri, senza ripetizioni. Null se la forma non è questa.
 */
export function parseExpenseCategories(result: unknown): string[] | null {
  if (typeof result !== 'object' || result === null || !Array.isArray((result as { categories?: unknown }).categories)) return null;
  const names = (result as { categories: unknown[] }).categories;
  if (names.length > 500) return null;
  const seen = new Set<string>();
  for (const name of names) {
    if (typeof name !== 'string' || name.trim() !== name || name === '' || name.length > 200 || seen.has(name)) return null;
    seen.add(name);
  }
  return [...seen];
}

/** Ricontrolla una pagina dell'anagrafica restituita dal Gateway. Null se la forma non è quella attesa. */
export function parseContactPage(result: unknown): { lastPage: number; contacts: FicContactEmailRecord[] } | null {
  if (typeof result !== 'object' || result === null) return null;
  const { lastPage, contacts } = result as Record<string, unknown>;
  if (typeof lastPage !== 'number' || !Number.isSafeInteger(lastPage) || lastPage < 0 || !Array.isArray(contacts) || contacts.length > 100) return null;
  const parsed: FicContactEmailRecord[] = [];
  for (const item of contacts as unknown[]) {
    if (typeof item !== 'object' || item === null) return null;
    const { id, email, hasCertifiedEmail } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[0-9]{1,19}$/.test(id) || (email !== null && typeof email !== 'string') || typeof hasCertifiedEmail !== 'boolean') return null;
    parsed.push({ ficId: id, email, hasCertifiedEmail });
  }
  return { lastPage, contacts: parsed };
}

/** Tetto alle pagine dell'anagrafica (10.000 contatti con 100 per pagina). */
const MAX_CONTACT_PAGES = 100;

const CONTACT_READS: readonly { kind: FicContactKind; warning: 'CLIENT_EMAILS_NOT_READ' | 'SUPPLIER_EMAILS_NOT_READ'; label: string }[] = [
  { kind: 'clients', warning: 'CLIENT_EMAILS_NOT_READ', label: 'Indirizzi dei clienti' },
  { kind: 'suppliers', warning: 'SUPPLIER_EMAILS_NOT_READ', label: 'Indirizzi dei fornitori' },
];

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

interface Read {
  operationType: 'fic.issued_invoices.list' | 'fic.received_invoices.list';
  direction: FicDirection;
  type: string;
}

/** Le quattro letture: fatture e note di credito emesse, spese e note di credito ricevute. */
const READS: readonly Read[] = [
  { operationType: 'fic.issued_invoices.list', direction: 'issued', type: 'invoice' },
  { operationType: 'fic.issued_invoices.list', direction: 'issued', type: 'credit_note' },
  { operationType: 'fic.received_invoices.list', direction: 'received', type: 'expense' },
  { operationType: 'fic.received_invoices.list', direction: 'received', type: 'passive_credit_note' },
];

/** Messaggi dell'esito, scritti qui: nessun testo del servizio o del fornitore finisce nel registro. */
const MESSAGES: Record<ImportOutcomeCode, string> = {
  NOT_CONFIGURED:
    'Collegamento non configurato: nel file .env del worker mancano FIC_ACCESS_TOKEN o FIC_COMPANY_ID. Nessuna richiesta inviata.',
  DENIED: 'Permesso mancante.',
  UNAUTHORIZED:
    'Fatture in Cloud ha rifiutato le credenziali (401): token errato, scaduto o revocato, oppure ID azienda non corrispondente. ' +
    'Controlla FIC_ACCESS_TOKEN e FIC_COMPANY_ID nel file .env del worker.',
  FORBIDDEN:
    'Fatture in Cloud ha negato la lettura (403): al token mancano i permessi di sola lettura (fatture emesse, note di ' +
    'credito emesse, documenti ricevuti, clienti, fornitori) oppure la licenza è scaduta.',
  RATE_LIMITED: 'Limiti di Fatture in Cloud raggiunti.',
  NOT_SENT:
    'Fatture in Cloud non raggiunto: la richiesta non è partita (rete del computer assente o nome del server non trovato). ' +
    'Riprova più tardi: i documenti già scritti restano.',
  NETWORK: 'Fatture in Cloud non raggiungibile (errore di rete). Riprova più tardi: i documenti già scritti restano.',
  TIMEOUT: 'Fatture in Cloud non ha risposto in tempo. Riprova più tardi: i documenti già scritti restano.',
  SERVER_ERROR: 'Fatture in Cloud non è disponibile (errore del servizio). Riprova più tardi: i documenti già scritti restano.',
  RESPONSE_INVALID: 'Risposta di Fatture in Cloud con una forma inattesa: importazione interrotta.',
  REQUEST_REJECTED: 'Fatture in Cloud ha rifiutato la richiesta.',
  ALREADY_RUNNING: "Un'altra importazione da Fatture in Cloud di questa azienda è già in corso.",
  INTERNAL: "Errore interno del worker durante l'importazione: i documenti già scritti restano, riprova.",
  WORKER_STOPPED: 'Importazione interrotta: il worker si è fermato durante il lavoro. Se era pianificata si riprova da sola, altrimenti chiedila di nuovo.',
  WORKER_LOST: 'Importazione interrotta: il worker ha smesso di dare segni di vita (arresto imprevisto). Se era pianificata si riprova da sola, altrimenti chiedila di nuovo.',
  SYSTEM_SLEPT:
    'Importazione interrotta dal sonno del computer: se era pianificata si riprova da sola appena il computer è sveglio, ' +
    'altrimenti chiedila di nuovo. I documenti già scritti restano.',
};

const PROVIDER_CODES = new Set<ImportOutcomeCode>([
  'NOT_CONFIGURED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'RATE_LIMITED',
  'NOT_SENT',
  'NETWORK',
  'TIMEOUT',
  'SERVER_ERROR',
  'RESPONSE_INVALID',
  'REQUEST_REJECTED',
]);

/** Importazione interrotta con un esito. */
class ImportAbort extends Error {
  constructor(
    readonly outcome: ImportOutcomeCode,
    message: string,
    readonly ruleCode: string | null = null,
  ) {
    super(message);
  }
}

/** L'esecuzione non è più di questo esecutore (ripresa da un altro tentativo): ci si ferma senza scrivere. */
class ImportLost extends Error {}

export interface FicImporterOptions {
  db: Database;
  gateway: ToolGateway;
  /** Inizio della finestra configurato (`FIC_IMPORT_FROM`); null ⇒ 1° gennaio dell'anno precedente. */
  importFrom: string | null;
  executorId: string;
  /** Istanza del worker registrata all'avvio (migrazione 0063): l'esecuzione presa la porta con sé. */
  workerInstanceId?: string | null;
  clock?: { now(): Date };
  /** Attesa tra i tentativi: iniettabile nelle prove. */
  sleep?: (ms: number) => Promise<void>;
  /** Tetto all'attesa chiesta dal servizio (`Retry-After`), in secondi. Predefinito 120. */
  maxWaitSeconds?: number;
  /** Tentativi per pagina in caso di limiti del servizio. Predefinito 3. */
  maxAttempts?: number;
  /** Documenti per pagina, al massimo 100 (oltre, la lettura non è più L0). */
  pageSize?: number;
  /** Tetto alle pagine per lettura. */
  maxPages?: number;
  /** Ricalcolo delle provvigioni a fine importazione (predefinito quello di `@iconweave/database`). */
  recalculateCommissions?: (db: Database, organizationId: string, now: string) => Promise<CommissionRecalcResult>;
  /** Dove finiscono gli avvisi del worker (predefinito il logger di NestJS). */
  logger?: Pick<Logger, 'warn' | 'log'>;
  /**
   * Presenza del computer (puntata 107): un errore passeggero con un sonno durante l'esecuzione diventa `SYSTEM_SLEPT`.
   * Senza, nessun sonno.
   */
  presence?: SleepWitness;
}

interface RunState {
  counts: ImportCounts;
  warnings: WarningList;
  clientEmailsRead: boolean;
}

type Delta = Partial<ImportCounts> & { warnings?: ImportWarning[] };

interface DocumentContext {
  organizationId: string;
  runId: string;
  ownerUserId: string | null;
  now: string;
}

const DEFAULT_RATE_LIMIT_WAIT = 30;

export class FicImporter {
  private readonly db: Database;
  private readonly gateway: ToolGateway;
  private readonly clock: { now(): Date };
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxWaitSeconds: number;
  private readonly maxAttempts: number;
  private readonly pageSize: number;
  private readonly maxPages: number;
  private readonly logger: Pick<Logger, 'warn' | 'log'>;

  constructor(private readonly options: FicImporterOptions) {
    this.logger = options.logger ?? new Logger('Importazione');
    this.db = options.db;
    this.gateway = options.gateway;
    this.clock = options.clock ?? { now: () => new Date() };
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.maxWaitSeconds = options.maxWaitSeconds ?? 120;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.pageSize = options.pageSize ?? 100;
    this.maxPages = options.maxPages ?? 2000;
    if (!(this.pageSize >= 1 && this.pageSize <= 100)) throw new Error('Documenti per pagina tra 1 e 100');
  }

  private now(): string {
    return this.clock.now().toISOString();
  }

  /**
   * Esegue il lavoro `{organizationId, runId}`. Consegna ripetuta (at-least-once): un'esecuzione già conclusa o in
   * corso altrove non si ripete. Restituisce la riga del registro com'è alla fine.
   */
  async run(job: FicImportJob): Promise<ImportRunRow | null> {
    const run = await this.claim(job);
    if (run) {
      const mark = this.options.presence?.mark();
      const state: RunState = { counts: emptyCounts(), warnings: new WarningList(), clientEmailsRead: false };
      try {
        await this.execute(run, state);
        await this.readPaymentAccounts(run, state);
        await this.readExpenseCategories(run, state);
        await this.readContactEmails(run, state);
        await this.recalculateCommissions(run);
        await this.finish(run, state, { status: 'completed' });
      } catch (error) {
        if (!(error instanceof ImportLost)) {
          // anche un'importazione interrotta può aver scritto documenti: le provvigioni si allineano comunque
          await this.recalculateCommissions(run);
          const abort =
            error instanceof ImportAbort ? error : new ImportAbort('INTERNAL', MESSAGES.INTERNAL);
          // Un errore passeggero mentre il computer dormiva non dice nulla sul servizio (puntata 107).
          const slept = mark !== undefined && this.options.presence!.sleptSince(mark);
          const outcome = slept ? sleepAwareOutcome(abort.outcome, IMPORT_FAILURE_EFFECT, true) : abort.outcome;
          await this.finish(run, state, {
            status: 'failed',
            outcome,
            message: outcome === abort.outcome ? abort.message : MESSAGES[outcome],
            ruleCode: outcome === abort.outcome ? abort.ruleCode : null,
          }).catch((finishError: unknown) => {
            if (!(finishError instanceof ImportLost)) throw finishError;
          });
          if (!(error instanceof ImportAbort)) throw error;
        }
      }
    }
    const [row] = await this.db.select().from(importRuns).where(ofRun(job.organizationId, job.runId)).limit(1);
    return row ?? null;
  }

  /**
   * Conti di pagamento dell'azienda su Fatture in Cloud (puntata 58), tramite il Gateway (L0, agente `cfo`): servono a
   * registrare incassi e pagamenti. Non fanno mai fallire l'importazione: permesso mancante, errore del servizio o
   * risposta illeggibile diventano un avviso e i conti restano quelli di prima. Nel log solo i conteggi, mai gli IBAN.
   */
  private async readPaymentAccounts(run: ImportRunRow, state: RunState): Promise<void> {
    const warn = (message: string) =>
      state.warnings.add({ code: 'PAYMENT_ACCOUNTS_NOT_READ', message, documentRef: null });
    const result = await this.gateway.execute(run.organizationId, {
      organizationId: run.organizationId,
      agentKey: FIC_AGENT_KEY,
      logicalActionId: `fic-import:${run.id}:payment-accounts`,
      operationType: FIC_PAYMENT_ACCOUNTS_OPERATION,
      payload: { companyId: FIC_RESOURCE },
      maxCostCents: 0,
    });
    if (result.status === 'DENIED' || result.status === 'APPROVAL_REQUIRED') {
      const { ruleCode } = result.decision;
      warn(
        ruleCode.startsWith('CAPABILITY_')
          ? `Conti di pagamento non letti: l'agente ${FIC_AGENT_KEY} non ha la capability per ${FIC_PAYMENT_ACCOUNTS_OPERATION} sulla risorsa ${FIC_RESOURCE} (${ruleCode}). Concedila da Impostazioni · Agenti per registrare incassi e pagamenti.`
          : `Conti di pagamento non letti: lettura negata dal Governor (${ruleCode}).`,
      );
      return;
    }
    if (result.status !== 'READ_COMPLETED') {
      warn(`Conti di pagamento non letti (${result.status === 'READ_FAILED' ? (result.errorCode ?? 'errore') : result.status}): restano quelli dell'ultima lettura.`);
      return;
    }
    const accounts = parsePaymentAccounts(result.result);
    if (!accounts) {
      warn('Conti di pagamento non letti: risposta di Fatture in Cloud con una forma inattesa.');
      return;
    }
    const saved = await saveFicPaymentAccounts(this.db, run.organizationId, accounts, this.clock.now());
    this.logger.log(
      `Conti di pagamento di Fatture in Cloud letti nell'importazione ${run.id}: ${accounts.length} in tutto, ${saved.created} nuovi, ${saved.missing} non più presenti`,
    );
  }

  /**
   * Categorie dei documenti ricevuti su Fatture in Cloud (puntata 59), tramite il Gateway (L0, agente `cfo`): sono le
   * categorie delle spese, che il proprietario sceglie per le uscite senza fattura e le spese a mano. Come i conti di
   * pagamento non fanno mai fallire l'importazione: permesso mancante, errore del servizio o risposta illeggibile
   * diventano l'avviso `EXPENSE_CATEGORIES_NOT_READ` e le categorie restano quelle dell'ultima lettura. Mai scritte su
   * Fatture in Cloud. Nel log solo i conteggi.
   */
  private async readExpenseCategories(run: ImportRunRow, state: RunState): Promise<void> {
    const warn = (message: string) =>
      state.warnings.add({ code: 'EXPENSE_CATEGORIES_NOT_READ', message, documentRef: null });
    const result = await this.gateway.execute(run.organizationId, {
      organizationId: run.organizationId,
      agentKey: FIC_AGENT_KEY,
      logicalActionId: `fic-import:${run.id}:expense-categories`,
      operationType: FIC_EXPENSE_CATEGORIES_OPERATION,
      payload: { companyId: FIC_RESOURCE },
      maxCostCents: 0,
    });
    if (result.status === 'DENIED' || result.status === 'APPROVAL_REQUIRED') {
      const { ruleCode } = result.decision;
      warn(
        ruleCode.startsWith('CAPABILITY_')
          ? `Categorie delle spese non lette: l'agente ${FIC_AGENT_KEY} non ha la capability per ${FIC_EXPENSE_CATEGORIES_OPERATION} sulla risorsa ${FIC_RESOURCE} (${ruleCode}). Concedila da Impostazioni · Agenti per classificare le spese.`
          : `Categorie delle spese non lette: lettura negata dal Governor (${ruleCode}).`,
      );
      return;
    }
    if (result.status !== 'READ_COMPLETED') {
      warn(`Categorie delle spese non lette (${result.status === 'READ_FAILED' ? (result.errorCode ?? 'errore') : result.status}): restano quelle dell'ultima lettura.`);
      return;
    }
    const names = parseExpenseCategories(result.result);
    if (!names) {
      warn('Categorie delle spese non lette: risposta di Fatture in Cloud con una forma inattesa.');
      return;
    }
    const saved = await saveFicExpenseCategories(this.db, run.organizationId, names, this.clock.now());
    this.logger.log(
      `Categorie delle spese di Fatture in Cloud lette nell'importazione ${run.id}: ${names.length} in tutto, ${saved.created} nuove, ${saved.missing} non più presenti`,
    );
  }

  /**
   * Email di clienti e fornitori dall'anagrafica di Fatture in Cloud (puntata 102), tramite il Gateway (L0, agente `cfo`),
   * dopo i documenti: così si agganciano anche le anagrafiche appena create. Si riempie solo ciò che manca (regola pura di
   * core) e nessuno si crea. Come i conti e le categorie non fanno mai fallire l'importazione: un avviso per elenco, e le
   * pagine già applicate restano (la lettura è ripetibile). Gli indirizzi sono dati personali: negli avvisi e nel log solo
   * conteggi.
   */
  private async readContactEmails(run: ImportRunRow, state: RunState): Promise<void> {
    const totals: FicContactEmailCounts = { filled: 0, invalid: 0, multiple: 0, onlyCertified: 0 };
    for (const { kind, warning, label } of CONTACT_READS) {
      const problem = await this.readContacts(run, state, kind, totals);
      if (problem !== null) state.warnings.add({ code: warning, message: `${label} non letti${problem}`, documentRef: null });
      else if (kind === 'clients') state.clientEmailsRead = true;
    }
    const count = (n: number) => (n === 1 ? 'Un cliente o fornitore resta' : `${n} tra clienti e fornitori restano`);
    if (totals.invalid > 0) {
      state.warnings.add({ code: 'CONTACT_EMAIL_INVALID', message: `${count(totals.invalid)} senza email: il testo scritto in Fatture in Cloud non è un indirizzo valido. Correggilo lì o scrivi l'indirizzo nella scheda.`, documentRef: null });
    }
    if (totals.multiple > 0) {
      state.warnings.add({ code: 'CONTACT_EMAIL_MULTIPLE', message: `${count(totals.multiple)} senza email: in Fatture in Cloud c'è più di un indirizzo nello stesso campo. Scegli tu quale usare, dalla scheda.`, documentRef: null });
    }
    if (totals.onlyCertified > 0) {
      state.warnings.add({ code: 'CONTACT_EMAIL_ONLY_CERTIFIED', message: `${count(totals.onlyCertified)} senza email: in Fatture in Cloud c'è solo la PEC, che non si usa per scrivere. Scrivi l'indirizzo nella scheda.`, documentRef: null });
    }
    this.logger.log(`Anagrafica di Fatture in Cloud nell'importazione ${run.id}: ${state.counts.emailsFilled} email riempite`);
  }

  /** Tutte le pagine di un elenco. Null se è arrivato in fondo, altrimenti il motivo (mai un indirizzo). */
  private async readContacts(run: ImportRunRow, state: RunState, kind: FicContactKind, totals: FicContactEmailCounts): Promise<string | null> {
    const operationType = FIC_CONTACT_OPERATIONS[kind];
    const seen = new Set<string>();
    for (let page = 1, attempt = 1; ; ) {
      const result = await this.gateway.execute(run.organizationId, {
        organizationId: run.organizationId,
        agentKey: FIC_AGENT_KEY,
        logicalActionId: `fic-import:${run.id}:${kind}:${page}:${attempt}`,
        operationType,
        payload: { companyId: FIC_RESOURCE, page, limit: this.pageSize },
        maxCostCents: 0,
      });
      if (result.status === 'DENIED' || result.status === 'APPROVAL_REQUIRED') {
        const { ruleCode } = result.decision;
        return ruleCode.startsWith('CAPABILITY_')
          ? `: l'agente ${FIC_AGENT_KEY} non ha la capability per ${operationType} sulla risorsa ${FIC_RESOURCE} (${ruleCode}). Concedila da Impostazioni · Agenti, livello L0, per riempire le email che mancano.`
          : `: lettura negata dal Governor (${ruleCode}).`;
      }
      if (result.status !== 'READ_COMPLETED') {
        const code = result.status === 'READ_FAILED' ? result.errorCode : null;
        if (code === 'FORBIDDEN') {
          return `: al token di Fatture in Cloud manca il permesso ${FIC_CONTACT_SCOPES[operationType]} (403). Aggiungilo al token di sola lettura; fatture e rate si importano lo stesso.`;
        }
        const wait = result.status === 'READ_FAILED' ? (result.retryAfterSeconds ?? DEFAULT_RATE_LIMIT_WAIT) : 0;
        if (code !== 'RATE_LIMITED' || wait > this.maxWaitSeconds || attempt >= this.maxAttempts) {
          return ` (${code ?? 'errore'}): le email restano com'erano, si riprova alla prossima importazione.`;
        }
        attempt++;
        await this.progress(run, state);
        await this.sleep(wait * 1000);
        continue;
      }
      const parsed = parseContactPage(result.result);
      if (!parsed || parsed.lastPage > MAX_CONTACT_PAGES) return ': risposta di Fatture in Cloud con una forma inattesa.';
      // Un elenco che scorre durante la lettura può ripetere un contatto: si guarda una volta sola.
      const contacts = parsed.contacts.filter((contact) => !seen.has(contact.ficId));
      for (const contact of contacts) seen.add(contact.ficId);
      const counts = await applyFicContactEmails(this.db, { organizationId: run.organizationId, kind, contacts, now: this.now() });
      for (const key of Object.keys(totals) as (keyof FicContactEmailCounts)[]) totals[key] += counts[key];
      state.counts.emailsFilled += counts.filled;
      await this.progress(run, state);
      if (page >= parsed.lastPage) return null;
      if (parsed.contacts.length === 0) return ": l'elenco di Fatture in Cloud è cambiato durante la lettura. Ripeti l'importazione.";
      page++;
      attempt = 1;
    }
  }

  /**
   * Ricalcolo delle provvigioni dell'azienda sui dati appena importati. Non fa mai fallire né ripetere l'importazione:
   * un errore resta un avviso nel log del worker (solo il tipo, mai il testo, che potrebbe contenere dati) e il
   * ricalcolo si rifà alla prossima importazione o a richiesta (`POST /commissions/recalculate`).
   */
  private async recalculateCommissions(run: ImportRunRow): Promise<void> {
    const recalculate = this.options.recalculateCommissions ?? recalculateCommissionsFor;
    try {
      const result = await recalculate(this.db, run.organizationId, this.now());
      this.logger.log(
        `Provvigioni ricalcolate dopo l'importazione ${run.id}: ${result.created} righe nuove, ` +
          `${result.madePayable} liquidabili, ${result.anomaliesFlagged} anomalie, ${result.reviewsOpened} esami aperti, ` +
          `${result.notices.length} segnalazioni`,
      );
    } catch (error) {
      this.logger.warn(
        `Avviso: provvigioni non ricalcolate dopo l'importazione ${run.id} (${error instanceof Error ? error.name : 'errore'}). ` +
          'Ripeti il ricalcolo dalle provvigioni.',
      );
    }
  }

  /**
   * Chiude come non completate le esecuzioni abbandonate dell'azienda (in corso senza segni di vita, accodate da
   * troppo), tranne `exceptRunId`. Restituisce quante.
   */
  async closeAbandoned(organizationId: string | null, exceptRunId: string | null = null): Promise<number> {
    const now = this.clock.now();
    const stale = new Date(now.getTime() - FIC_RUN_STALE_SECONDS * 1000).toISOString();
    const expired = new Date(now.getTime() - FIC_QUEUED_EXPIRY_SECONDS * 1000).toISOString();
    const scope = and(
      organizationId ? eq(importRuns.organizationId, organizationId) : undefined,
      exceptRunId ? sql`${importRuns.id} <> ${exceptRunId}` : undefined,
    );
    // Prima quelle della propria istanza rimaste ferme perché il computer dormiva (puntata 109), poi tutte le altre.
    const slept = await this.closeSleptOwnRuns(scope, stale, now);
    const rows = await this.db
      .update(importRuns)
      .set({
        status: 'failed',
        outcomeCode: 'INTERNAL',
        message: "Importazione abbandonata: il worker si è fermato o il lavoro non è più stato eseguito. Riprova.",
        finishedAt: now.toISOString(),
      })
      .where(
        and(
          scope,
          or(
            and(eq(importRuns.status, 'running'), lt(importRuns.heartbeatAt, stale)),
            and(eq(importRuns.status, 'queued'), lt(importRuns.requestedAt, expired)),
          ),
        ),
      )
      .returning({ id: importRuns.id });
    return slept + rows.length;
  }

  /**
   * Giro delle letture pianificate (puntata 109), col computer sveglio da abbastanza: chiude `SYSTEM_SLEPT` le esecuzioni
   * della propria istanza rimaste ferme per un sonno, di tutte le aziende, così il turno non le conta e si riprova. Le
   * altre non si toccano qui.
   */
  async closeSleptRuns(): Promise<number> {
    const now = this.clock.now();
    return this.closeSleptOwnRuns(undefined, new Date(now.getTime() - FIC_RUN_STALE_SECONDS * 1000).toISOString(), now);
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
    const own = and(scope, eq(importRuns.status, 'running'), eq(importRuns.workerInstanceId, instanceId), lt(importRuns.heartbeatAt, stale));
    const candidates = await this.db.select({ id: importRuns.id, workerInstanceId: importRuns.workerInstanceId, heartbeatAt: importRuns.heartbeatAt }).from(importRuns).where(own);
    const slept = sleptOwnRuns(
      candidates.map((row) => ({ id: row.id, workerInstanceId: row.workerInstanceId, lastSignAt: row.heartbeatAt ? new Date(row.heartbeatAt) : null })),
      { instanceId, presence },
    );
    if (slept.length === 0) return 0;
    const rows = await this.db
      .update(importRuns)
      .set({ status: 'failed', outcomeCode: 'SYSTEM_SLEPT', message: MESSAGES.SYSTEM_SLEPT, finishedAt: now.toISOString() })
      .where(and(own, inArray(importRuns.id, slept.map((row) => row.id))))
      .returning({ id: importRuns.id });
    return rows.length;
  }

  /** Presa in carico: accodata ⇒ in corso; in corso senza segni di vita ⇒ ripresa; altrimenti nulla. */
  private async claim(job: FicImportJob): Promise<ImportRunRow | null> {
    const { organizationId, runId } = job;
    const [run] = await this.db.select().from(importRuns).where(ofRun(organizationId, runId)).limit(1);
    if (!run) return null;
    const now = this.clock.now();
    const nowIso = now.toISOString();
    const stale = new Date(now.getTime() - FIC_RUN_STALE_SECONDS * 1000).toISOString();

    if (run.status === 'running') {
      if (!run.heartbeatAt || Date.parse(run.heartbeatAt) >= Date.parse(stale)) return null;
      // Ripresa dopo un arresto: si ricomincia da capo (la lettura è ripetibile), contatori azzerati.
      const [taken] = await this.db
        .update(importRuns)
        .set({ executor: this.options.executorId,
          workerInstanceId: this.options.workerInstanceId ?? null, heartbeatAt: nowIso, ...emptyCounts(), clientEmailsRead: false, warnings: [] })
        .where(
          and(ofRun(organizationId, runId), eq(importRuns.status, 'running'), eq(importRuns.heartbeatAt, run.heartbeatAt)),
        )
        .returning();
      return taken ?? null;
    }
    if (run.status !== 'queued') return null;

    await this.closeAbandoned(organizationId, runId);
    const windowFrom = windowStart({ importFrom: this.options.importFrom }, now);
    const windowTo = romeDate(now);
    if (windowFrom > windowTo) {
      await closeQueued(this.db, organizationId, runId, 'failed', 'REQUEST_REJECTED',
        `Finestra non valida: FIC_IMPORT_FROM (${windowFrom}) è nel futuro.`, nowIso);
      return null;
    }
    try {
      const [claimed] = await this.db
        .update(importRuns)
        .set({
          status: 'running',
          startedAt: nowIso,
          heartbeatAt: nowIso,
          executor: this.options.executorId,
          workerInstanceId: this.options.workerInstanceId ?? null,
          windowFrom,
          windowTo,
        })
        .where(and(ofRun(organizationId, runId), eq(importRuns.status, 'queued')))
        .returning();
      return claimed ?? null;
    } catch (error) {
      const pg = postgresCode(error);
      if (pg?.code !== '23505' || pg.constraint !== 'import_runs_one_running_uq') throw error;
      await closeQueued(this.db, organizationId, runId, 'skipped', 'ALREADY_RUNNING', MESSAGES.ALREADY_RUNNING, nowIso);
      return null;
    }
  }

  private async execute(run: ImportRunRow, state: RunState): Promise<void> {
    const from = run.windowFrom;
    if (!from) throw new ImportAbort('INTERNAL', MESSAGES.INTERNAL);
    const ownerUserId = run.requestedBy ?? (await this.firstUser(run.organizationId));
    const seen: Record<FicDirection, Set<string>> = { issued: new Set(), received: new Set() };
    let complete = true;

    for (const read of READS) {
      const distinct = new Set<string>();
      let total: number | null = null;
      for (let page = 1; ; page++) {
        if (page > this.maxPages) throw new ImportAbort('RESPONSE_INVALID', `${MESSAGES.RESPONSE_INVALID} Troppe pagine.`);
        const result = await this.readPage(run, state, read, page, from);
        if (total === null) total = result.total;
        else if (total !== result.total) complete = false;
        for (const record of result.documents) {
          state.counts.documentsRead++;
          if (record.id) {
            distinct.add(record.id);
            seen[read.direction].add(record.id);
          }
          await this.importDocument(run, state, read.direction, record, ownerUserId);
        }
        await this.progress(run, state);
        if (page >= result.lastPage) break;
        if (result.documents.length === 0) {
          complete = false;
          break;
        }
      }
      if (distinct.size !== total) complete = false;
    }

    if (!complete) {
      state.warnings.add({
        code: 'LIST_CHANGED',
        message:
          "L'elenco di Fatture in Cloud è cambiato durante la lettura: i documenti non più presenti non sono stati verificati. Ripeti l'importazione.",
        documentRef: null,
      });
      return;
    }
    await this.markMissing(run, state, from, seen);
  }

  /** Una pagina, tramite il Gateway. Limiti del servizio ⇒ attesa (`Retry-After`, con tetto) e nuova azione valutata. */
  private async readPage(run: ImportRunRow, state: RunState, read: Read, page: number, from: string): Promise<FicPageRecord> {
    for (let attempt = 1; ; attempt++) {
      const result = await this.gateway.execute(run.organizationId, {
        organizationId: run.organizationId,
        agentKey: FIC_AGENT_KEY,
        logicalActionId: `fic-import:${run.id}:${read.direction}:${read.type}:${page}:${attempt}`,
        operationType: read.operationType,
        payload: { companyId: FIC_RESOURCE, type: read.type, page, limit: this.pageSize, from },
        maxCostCents: 0,
      });
      if (result.status === 'READ_COMPLETED') {
        const parsed = parseFicPage(result.result);
        if (!parsed) throw new ImportAbort('RESPONSE_INVALID', MESSAGES.RESPONSE_INVALID);
        return parsed;
      }
      if (result.status === 'DENIED' || result.status === 'APPROVAL_REQUIRED') {
        const { ruleCode, reason } = result.decision;
        const missing = ruleCode.startsWith('CAPABILITY_');
        const message = missing
          ? `Permesso mancante (${ruleCode}): l'agente ${FIC_AGENT_KEY} non ha una capability valida per ${read.operationType} ` +
            `sulla risorsa ${FIC_RESOURCE}. Concedila dalla pagina Impostazioni. Nessuna richiesta inviata.`
          : `Lettura negata dal Governor (${ruleCode}): ${reason} Nessuna richiesta inviata.`;
        throw new ImportAbort('DENIED', message, ruleCode);
      }
      if (result.status !== 'READ_FAILED') throw new ImportAbort('INTERNAL', MESSAGES.INTERNAL);

      const code: ImportOutcomeCode =
        result.errorCode && PROVIDER_CODES.has(result.errorCode as ImportOutcomeCode)
          ? (result.errorCode as ImportOutcomeCode)
          : result.error.startsWith('ProviderTimeoutError')
            ? 'TIMEOUT'
            : 'INTERNAL';
      if (code !== 'RATE_LIMITED') throw new ImportAbort(code, MESSAGES[code]);
      const wait = result.retryAfterSeconds ?? DEFAULT_RATE_LIMIT_WAIT;
      if (wait > this.maxWaitSeconds) {
        throw new ImportAbort(
          'RATE_LIMITED',
          `${MESSAGES.RATE_LIMITED} Il servizio chiede di attendere ${wait} s, oltre il tetto di ${this.maxWaitSeconds} s: riprova più tardi.`,
        );
      }
      if (attempt >= this.maxAttempts) {
        throw new ImportAbort('RATE_LIMITED', `${MESSAGES.RATE_LIMITED} Tentativi finiti (${this.maxAttempts}): riprova più tardi.`);
      }
      await this.progress(run, state);
      await this.sleep(wait * 1000);
    }
  }

  private async importDocument(
    run: ImportRunRow,
    state: RunState,
    direction: FicDirection,
    record: FicDocumentRecord,
    ownerUserId: string | null,
  ): Promise<void> {
    const { document, warnings } = normalizeFicDocument(direction, record);
    state.warnings.add(...warnings);
    if (!document) {
      state.counts.documentsSkipped++;
      return;
    }
    const context: DocumentContext = { organizationId: run.organizationId, runId: run.id, ownerUserId, now: this.now() };
    let delta: Delta;
    try {
      delta = await this.db.transaction((tx) => this.writeDocument(tx, context, document));
    } catch (error) {
      const pg = postgresCode(error);
      if (!pg) throw error;
      state.counts.documentsSkipped++;
      state.warnings.add({
        code: 'DOCUMENT_SKIPPED',
        message: `Documento non scritto: il database lo ha rifiutato (${pg.constraint ?? pg.code}). Verrà riprovato alla prossima importazione.`,
        documentRef: documentRef(direction, document.ficDocumentId),
      });
      return;
    }
    const { warnings: written = [], ...counts } = delta;
    state.warnings.add(...written);
    for (const [key, value] of Object.entries(counts) as [keyof ImportCounts, number][]) state.counts[key] += value;
  }

  /** Scrive un documento (fattura, rate, controparte, scadenze) in una sola transazione. */
  private async writeDocument(tx: Transaction, context: DocumentContext, document: NormalizedDocument): Promise<Delta> {
    const { organizationId, now } = context;
    const [existing] = await tx
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.organizationId, organizationId),
          eq(invoices.direction, document.direction),
          eq(invoices.ficDocumentId, document.ficDocumentId),
        ),
      )
      .for('update')
      .limit(1);
    if (existing && existing.sourceHash === document.sourceHash && existing.missingSince === null) {
      return { documentsUnchanged: 1 };
    }

    const delta: Required<Delta> = { ...emptyCounts(), warnings: [] };
    const party = await this.resolveCounterparty(tx, context, document, existing ?? null, delta);
    const values = {
      documentType: document.documentType,
      number: document.number,
      issueDate: document.issueDate,
      netAmount: document.netAmount,
      vatAmount: document.vatAmount,
      totalAmount: document.totalAmount,
      currency: document.currency,
      dueDate: document.dueDate,
      clientId: document.direction === 'issued' ? party : null,
      supplierId: document.direction === 'received' ? party : null,
      category: document.category,
      sourceHash: document.sourceHash,
      importedAt: now,
      missingSince: null,
      updatedAt: now,
    };
    let invoiceId: string;
    if (existing) {
      // Contratto e abbonamento collegati a mano non si toccano.
      await tx.update(invoices).set(values).where(and(eq(invoices.organizationId, organizationId), eq(invoices.id, existing.id)));
      invoiceId = existing.id;
      delta.documentsUpdated++;
    } else {
      const [inserted] = await tx
        .insert(invoices)
        .values({ ...values, organizationId, direction: document.direction, ficDocumentId: document.ficDocumentId, createdAt: now })
        .returning({ id: invoices.id });
      if (!inserted) throw new Error('Fattura non inserita');
      invoiceId = inserted.id;
      delta.documentsCreated++;
    }

    const current = existing
      ? await tx
          .select()
          .from(invoicePayments)
          .where(and(eq(invoicePayments.organizationId, organizationId), eq(invoicePayments.invoiceId, invoiceId)))
          .for('update')
      : [];
    const byRemoteId = new Map(current.map((payment) => [payment.ficPaymentId, payment]));
    const plans: { id: string; status: 'not_paid' | 'paid' | 'reversed'; dueDate: string | null; paidOn: string | null; removed: boolean }[] = [];
    const ref = documentRef(document.direction, document.ficDocumentId);

    for (const payment of document.payments) {
      const previous = byRemoteId.get(payment.ficPaymentId);
      const fields = {
        amount: payment.amount,
        currency: document.currency,
        dueDate: payment.dueDate,
        status: payment.status,
        paidOn: payment.paidOn,
        sourceHash: payment.sourceHash,
        importedAt: now,
        removedAt: null,
        updatedAt: now,
      };
      let id: string;
      if (previous) {
        byRemoteId.delete(payment.ficPaymentId);
        id = previous.id;
        if (previous.sourceHash !== payment.sourceHash || previous.removedAt !== null) {
          await tx
            .update(invoicePayments)
            .set(fields)
            .where(and(eq(invoicePayments.organizationId, organizationId), eq(invoicePayments.id, previous.id)));
        }
        if (previous.status === 'paid' && payment.status === 'not_paid') {
          delta.warnings.push({
            code: 'PAYMENT_REOPENED',
            message: 'Rata tornata da pagare in Fatture in Cloud dopo il pagamento: la scadenza chiusa resta chiusa, controlla a mano.',
            documentRef: ref,
          });
        }
      } else {
        const [inserted] = await tx
          .insert(invoicePayments)
          .values({ ...fields, organizationId, invoiceId, ficPaymentId: payment.ficPaymentId, createdAt: now })
          .returning({ id: invoicePayments.id });
        if (!inserted) throw new Error('Rata non inserita');
        id = inserted.id;
      }
      plans.push({ id, status: payment.status, dueDate: payment.dueDate, paidOn: payment.paidOn, removed: false });
    }

    // Rate non più presenti nel documento: `removed_at`, mai una cancellazione. Se ricompaiono tornano valide.
    for (const gone of byRemoteId.values()) {
      if (gone.removedAt === null) {
        await tx
          .update(invoicePayments)
          .set({ removedAt: now, updatedAt: now })
          .where(and(eq(invoicePayments.organizationId, organizationId), eq(invoicePayments.id, gone.id)));
        delta.paymentsRemoved++;
      }
      plans.push({
        id: gone.id,
        status: gone.status as 'not_paid' | 'paid' | 'reversed',
        dueDate: gone.dueDate,
        paidOn: gone.paidOn,
        removed: true,
      });
    }

    // Scadenze delle rate, con il meccanismo ripetibile delle scadenze generate (origine: la rata).
    for (const plan of plans) {
      const decision = invoicePaymentDeadline({
        direction: document.direction,
        documentType: document.documentType,
        number: document.number,
        counterparty: document.counterparty.name,
        payment: { status: plan.status, dueDate: plan.dueDate, paidOn: plan.paidOn, removed: plan.removed },
      });
      const origin = { kind: decision.kind, table: 'invoice_payments' as const, id: plan.id };
      if (decision.action === 'close') {
        delta.deadlinesClosed += await closeDerivedDeadlines(tx, { organizationId, userId: null }, origin, decision.evidence, now);
      } else {
        const { created, cancelled } = await syncDerivedDeadline(
          tx,
          { organizationId, userId: context.ownerUserId },
          origin,
          decision.action === 'open' ? decision.target : null,
          now,
        );
        delta.deadlinesCreated += created;
        delta.deadlinesCancelled += cancelled;
      }
    }
    return delta;
  }

  /**
   * Cliente (fatture emesse) o fornitore (ricevute) del documento:
   * 1. per identificativo di Fatture in Cloud; 2. per partita IVA normalizzata (se l'anagrafica trovata non ha
   * l'identificativo, glielo si collega; se ne ha un altro, avviso); 3. senza identificativo né partita IVA, per un
   * documento già importato si tiene la controparte che ha; 4. altrimenti si crea l'anagrafica, segnata con
   * l'esecuzione. Mai per solo nome. Un'anagrafica esistente non si modifica (salvo il collegamento del punto 2).
   */
  private async resolveCounterparty(
    tx: Transaction,
    context: DocumentContext,
    document: NormalizedDocument,
    existing: typeof invoices.$inferSelect | null,
    delta: Required<Delta>,
  ): Promise<string> {
    const { organizationId, now } = context;
    const party = document.counterparty;
    const issued = document.direction === 'issued';
    const ref = documentRef(document.direction, document.ficDocumentId);
    const table = issued ? clients : suppliers;
    const ficColumn = issued ? clients.ficClientId : suppliers.ficSupplierId;
    const label = issued ? 'Cliente' : 'Fornitore';

    if (party.ficId) {
      const [found] = await tx
        .select({ id: table.id })
        .from(table)
        .where(and(eq(table.organizationId, organizationId), eq(ficColumn, party.ficId)))
        .limit(1);
      if (found) return found.id;
    }
    if (party.vatNumber) {
      const forms = /^\d{11}$/.test(party.vatNumber) ? [party.vatNumber, `IT${party.vatNumber}`] : [party.vatNumber];
      const [found] = await tx
        .select({ id: table.id, ficId: ficColumn })
        .from(table)
        .where(
          and(
            eq(table.organizationId, organizationId),
            inArray(sql<string>`regexp_replace(upper(${table.vatNumber}), '[[:space:]._/-]', '', 'g')`, forms),
          ),
        )
        .orderBy(asc(table.createdAt))
        .limit(1);
      if (found) {
        if (found.ficId === null && party.ficId) {
          if (issued) {
            await tx.update(clients).set({ ficClientId: party.ficId, updatedAt: now })
              .where(and(eq(clients.organizationId, organizationId), eq(clients.id, found.id)));
          } else {
            await tx.update(suppliers).set({ ficSupplierId: party.ficId, updatedAt: now })
              .where(and(eq(suppliers.organizationId, organizationId), eq(suppliers.id, found.id)));
          }
        } else if (found.ficId !== null && party.ficId && found.ficId !== party.ficId) {
          delta.warnings.push({
            code: 'ENTITY_VAT_CONFLICT',
            message: `${label} riconosciuto per partita IVA, ma collegato a un altro identificativo di Fatture in Cloud: controlla l'anagrafica.`,
            documentRef: ref,
          });
        }
        return found.id;
      }
    }
    const anonymous = !party.ficId && !party.vatNumber;
    if (anonymous && existing) {
      const kept = issued ? existing.clientId : existing.supplierId;
      if (kept) return kept;
    }

    const common = {
      organizationId,
      name: party.name,
      vatNumber: party.vatNumber,
      taxCode: party.taxCode,
      importRunId: context.runId,
      createdAt: now,
      updatedAt: now,
    };
    const [created] = issued
      ? await tx
          .insert(clients)
          .values({ ...common, kind: party.kind, status: 'active', ficClientId: party.ficId })
          .returning({ id: clients.id })
      : await tx
          .insert(suppliers)
          .values({ ...common, kind: 'supplier', ficSupplierId: party.ficId })
          .returning({ id: suppliers.id });
    if (!created) throw new Error('Anagrafica non creata');
    delta.entitiesCreated++;
    delta.warnings.push(
      anonymous
        ? {
            code: 'ENTITY_WITHOUT_IDENTIFIER',
            message: `${label} senza identificativo né partita IVA: creata un'anagrafica dedicata a questo documento («creata dall'importazione»). Uniscila a mano se è un doppione.`,
            documentRef: ref,
          }
        : {
            code: 'ENTITY_CREATED',
            message: `${label} creato dall'importazione: controlla l'anagrafica.`,
            documentRef: ref,
          },
    );
    return created.id;
  }

  /**
   * Documenti già importati che il servizio non restituisce più nella finestra (lettura completa e coerente): si
   * segnano con `missing_since`, non si cancellano; rate e scadenze restano com'erano finché non decide il proprietario.
   */
  private async markMissing(run: ImportRunRow, state: RunState, from: string, seen: Record<FicDirection, Set<string>>) {
    const now = this.now();
    for (const direction of ['issued', 'received'] as const) {
      const candidates = await this.db
        .select({ id: invoices.id, ficDocumentId: invoices.ficDocumentId })
        .from(invoices)
        .where(
          and(
            eq(invoices.organizationId, run.organizationId),
            eq(invoices.direction, direction),
            isNull(invoices.missingSince),
            gte(invoices.issueDate, from),
          ),
        );
      const missing = candidates.filter((row) => !seen[direction].has(row.ficDocumentId));
      if (missing.length === 0) continue;
      await this.db
        .update(invoices)
        .set({ missingSince: now, updatedAt: now })
        .where(and(eq(invoices.organizationId, run.organizationId), inArray(invoices.id, missing.map((row) => row.id)), isNull(invoices.missingSince)));
      state.counts.documentsMissing += missing.length;
      for (const row of missing) {
        state.warnings.add({
          code: 'DOCUMENT_MISSING',
          message: 'Documento già importato non più presente in Fatture in Cloud: segnato, non cancellato. Controlla se è stato eliminato.',
          documentRef: documentRef(direction, row.ficDocumentId),
        });
      }
    }
  }

  private async firstUser(organizationId: string): Promise<string | null> {
    const [user] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.organizationId, organizationId))
      .orderBy(asc(users.createdAt))
      .limit(1);
    return user?.id ?? null;
  }

  /** Avanzamento e segno di vita. Se l'esecuzione non è più nostra, ci si ferma. */
  private async progress(run: ImportRunRow, state: RunState): Promise<void> {
    const rows = await this.db
      .update(importRuns)
      .set({ ...state.counts, warnings: state.warnings.toJson(), heartbeatAt: this.now() })
      .where(this.mine(run))
      .returning({ id: importRuns.id });
    if (rows.length === 0) throw new ImportLost();
  }

  private async finish(
    run: ImportRunRow,
    state: RunState,
    outcome:
      | { status: 'completed' }
      | { status: 'failed'; outcome: ImportOutcomeCode; message: string; ruleCode: string | null },
  ): Promise<void> {
    const now = this.now();
    const rows = await this.db
      .update(importRuns)
      .set({
        ...state.counts,
        clientEmailsRead: state.clientEmailsRead,
        warnings: state.warnings.toJson(),
        heartbeatAt: now,
        finishedAt: now,
        ...(outcome.status === 'completed'
          ? { status: 'completed' }
          : { status: 'failed', outcomeCode: outcome.outcome, message: outcome.message, ruleCode: outcome.ruleCode }),
      })
      .where(this.mine(run))
      .returning({ id: importRuns.id });
    if (rows.length === 0) throw new ImportLost();
  }

  private mine(run: ImportRunRow) {
    return and(ofRun(run.organizationId, run.id), eq(importRuns.status, 'running'), eq(importRuns.executor, this.options.executorId));
  }
}
