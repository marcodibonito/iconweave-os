// Consensi del proprietario sulle azioni L2 visti dall'interfaccia: stati in parole, situazione della richiesta
// (approvata non vuol dire eseguita), esiti di decisione, revoca e rilancio, filtri dell'elenco. Qui non si decide e
// non si ricalcola nulla: stato, scadenza superata (`expiredByTime`), stato della riga del registro, ultima
// rivalutazione e ultimo rilancio arrivano dall'API, che applica le regole del Governor. L'interfaccia sceglie solo
// come dirlo. Provato in approval-labels.test.ts.
import {
  APPROVAL_STATUSES,
  type ApprovalResponse,
  type ApprovalStatusValue,
  type ApprovalSummaryResponse,
  type AuditEventResponse,
  type LedgerEntryResponse,
  type LedgerStatus,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { formatDate, formatDateTime } from './format';
import { LEDGER_STATUS, preconditionText, ruleText } from './governance-labels';
import { type FilterSpec, type ListParams, readListParams, type SearchParams } from './list-params';

// ——— Stati registrati ———

export const APPROVAL_STATUS: Record<ApprovalStatusValue, Label & { text: string }> = {
  PENDING: {
    label: 'In attesa',
    tone: 'warning',
    text: 'Aspetta la tua decisione. Finché non decidi non parte nulla e la richiesta non scade.',
  },
  APPROVED: {
    label: 'Approvata',
    tone: 'accent',
    text: "Consenso dato e non ancora usato. Approvata non vuol dire eseguita: l'azione riparte da un lavoro in coda e il Governor la rivaluta.",
  },
  REJECTED: { label: 'Rifiutata', tone: 'neutral', text: 'Rifiutata con un motivo. Non si riusa: un nuovo tentativo è una nuova richiesta.' },
  EXPIRED: {
    label: 'Scaduta',
    tone: 'neutral',
    text: 'Il consenso non è stato usato entro 48 ore dall’approvazione: non autorizza più nulla e non si riusa.',
  },
  REVOKED: { label: 'Revocata', tone: 'neutral', text: 'Hai ritirato il consenso prima che fosse usato. Non si riusa.' },
  CONSUMED: {
    label: 'Usata',
    tone: 'neutral',
    text: "Il consenso è stato usato da una sola prenotazione nel registro delle azioni: l'esito dell'azione è nel registro.",
  },
};

/** Etichette degli stati per il filtro dell'elenco. */
export const APPROVAL_STATUS_OPTIONS = APPROVAL_STATUSES.map((status) => ({ value: status, label: APPROVAL_STATUS[status].label }));

// ——— Situazione di una richiesta ———

export type ApprovalSituationKey =
  | 'queued'
  | 'pending'
  | 'approved-waiting'
  | 'approved-requeued'
  | 'approved-past-expiry'
  | 'approved-denied'
  | 'approved-no-provider'
  | 'approved-blocked'
  | 'rejected'
  | 'expired'
  | 'revoked'
  | 'consumed-completed'
  | 'consumed-completed-manual'
  | 'consumed-cancelled'
  | 'consumed-uncertain'
  | 'consumed-failed'
  | 'consumed-failed-manual'
  | 'consumed-running'
  | 'consumed-unknown';

export interface ApprovalSituation extends Label {
  key: ApprovalSituationKey;
  /** Spiegazione in parole, da mostrare in cima alla scheda. */
  text: string;
  /** Tono dell'avviso: `error` per ciò che va guardato (esito incerto, azione annullata, negata alla rivalutazione). */
  notice: 'info' | 'error' | 'success';
  /** Perché non è partita, in breve, per la riga dell'elenco (solo quando l'azione è stata bloccata). */
  reason?: string;
  /** Codice della regola che ha negato l'azione alla rivalutazione, se c'è. */
  ruleCode?: string;
  /** Codice del controllo del dominio che l'ha fermata prima della prenotazione (`lastEvaluation.blockedBy`), se c'è. */
  blockedCode?: string;
  /** Vero se l'esito si legge nel registro delle azioni (rimando alla riga). */
  seeLedger?: boolean;
}

/**
 * In coda per il tetto giornaliero: in attesa e non ancora presentata (lo dice l'API con `presentedAt` null). Una
 * risposta senza il campo conta come presentata.
 */
export const isQueued = (approval: Pick<ApprovalResponse, 'status'> & Partial<Pick<ApprovalResponse, 'presentedAt'>>): boolean =>
  approval.status === 'PENDING' && approval.presentedAt === null;

/** Giorno previsto per la presentazione, in parole: «oggi», «domani» o la data. */
export function expectedDayText(day: string | null | undefined, today: string | null | undefined): string | null {
  if (!day) return null;
  if (today && day === today) return 'oggi';
  if (today) {
    const next = new Date(`${today}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    if (next.toISOString().slice(0, 10) === day) return 'domani';
  }
  return `il ${formatDate(day, 'long')}`;
}

/** Posizione nella coda e giorno previsto, dai dati dell'API. */
export function queueText(approval: Partial<Pick<ApprovalResponse, 'queuePosition' | 'expectedPresentationDay'>>, today?: string): string {
  const position = approval.queuePosition ? `È ${approval.queuePosition}ª in coda.` : 'È in coda.';
  const day = expectedDayText(approval.expectedPresentationDay, today);
  return day ? `${position} Sarà presentata ${day}, se il tetto resta questo.` : position;
}

/**
 * Riga del tetto giornaliero in cima alla pagina: «Oggi: N di M richieste presentate (tetto proposto)». Le richieste
 * guardate prima dal proprietario non consumano il tetto e si dicono a parte.
 */
export function dailyCapLine(summary: Pick<ApprovalSummaryResponse, 'presentedToday' | 'dailyCap' | 'capIsProposed' | 'presentedTodayOutsideCap'>): string {
  const cap = summary.capIsProposed ? 'tetto proposto' : 'tetto della policy';
  const base = `Oggi: ${summary.presentedToday} di ${summary.dailyCap} ${summary.dailyCap === 1 ? 'richiesta presentata' : 'richieste presentate'} (${cap})`;
  const outside = summary.presentedTodayOutsideCap;
  return outside > 0 ? `${base}, più ${outside} ${outside === 1 ? 'guardata' : 'guardate'} da te fuori dal tetto` : base;
}

const until = (expiresAt: string | null): string => (expiresAt === null ? '' : ` fino al ${formatDateTime(expiresAt)}`);

/**
 * Dati dell'API da cui si ricava la situazione: gli stessi nell'elenco e nella scheda. La scheda aggiunge la riga del
 * registro, solo per dire il motivo di un annullamento.
 */
export type SituationInput = Pick<
  ApprovalResponse,
  'status' | 'expiredByTime' | 'expiresAt' | 'ledgerStatus' | 'lastEvaluation' | 'lastRequeuedAt'
> &
  // presentazione al proprietario (tetto giornaliero): `presentedAt` null = in coda; assente = non nota, presentata
  Partial<Pick<ApprovalResponse, 'presentedAt' | 'queuePosition' | 'expectedPresentationDay'>> & { ledger?: (Pick<LedgerEntryResponse, 'lastError'> & { reconciliation?: Pick<LedgerEntryResponse['reconciliation'], 'manual'> }) | null };

type Evaluation = NonNullable<ApprovalResponse['lastEvaluation']>;

/**
 * Perché la rivalutazione ha fermato l'azione: negata dal Governor, consentita ma senza fornitore nel worker, oppure
 * consentita ma fermata da un controllo del dominio prima della prenotazione (per esempio il destinatario di una email
 * non più in anagrafica). Il motivo del controllo è quello registrato dal Gateway; il codice ha la sua frase.
 */
function blockReason(evaluation: Evaluation | null): { kind: 'denied' | 'no-provider' | 'blocked'; short: string; text: string; code?: string } | null {
  if (evaluation === null) return null;
  if (evaluation.outcome === 'DENY') {
    const rule = ruleText(evaluation.ruleCode) ?? 'Regola non indicata.';
    return { kind: 'denied', short: rule, text: `il ${formatDateTime(evaluation.at)} il Governor l'ha rivalutata e l'ha negata. ${rule}` };
  }
  if (evaluation.providerNotRegistered) {
    return {
      kind: 'no-provider',
      short: 'Il worker non aveva il collegamento con il servizio esterno (fornitore non registrato).',
      text: `il ${formatDateTime(evaluation.at)} il worker non aveva il collegamento con il servizio esterno di questa operazione (fornitore non registrato).`,
    };
  }
  if (evaluation.blockedBy) {
    const { code, reason } = evaluation.blockedBy;
    const short = reason.trim() !== '' ? reason : (preconditionText(code) ?? code);
    return {
      kind: 'blocked',
      code,
      short,
      text: `il ${formatDateTime(evaluation.at)} il Governor l'ha consentita, ma un controllo prima della prenotazione l'ha fermata (${code}): ${short}`,
    };
  }
  return null;
}

/** Il rilancio è più recente dell'ultima rivalutazione (o non c'è ancora stata): il lavoro aspetta il worker. */
const requeuedSinceEvaluation = (approval: SituationInput): boolean =>
  approval.lastRequeuedAt !== null &&
  (approval.lastEvaluation === null || Date.parse(approval.lastRequeuedAt) > Date.parse(approval.lastEvaluation.at));

/**
 * Situazione della richiesta, dai soli dati dell'API: stato registrato, `expiredByTime`, stato della riga del
 * registro, ultima rivalutazione e ultimo rilancio. Una sola funzione per elenco e scheda. In particolare: approvata
 * non vuol dire eseguita; un consenso usato con l'azione annullata non è un'esecuzione.
 */
export function approvalSituation(approval: SituationInput): ApprovalSituation {
  switch (approval.status) {
    case 'PENDING':
      if (isQueued(approval)) {
        return {
          key: 'queued',
          label: 'In coda',
          tone: 'neutral',
          notice: 'info',
          text: `${queueText(approval)} Non è approvata e non è ancora davanti a te: la presenterà il sistema nei prossimi giorni, in ordine di arrivo, entro il tetto delle richieste al giorno. Non scade e non parte nulla finché non la presenti e non decidi. Se vuoi guardarla subito, «Guarda adesso» la presenta fuori dal tetto.`,
        };
      }
      return {
        key: 'pending',
        label: 'In attesa della tua decisione',
        tone: 'warning',
        notice: 'info',
        text: 'Leggi il contenuto esatto qui sotto prima di decidere: il consenso vale solo per questo contenuto (la sua impronta) e una volta sola. Finché non decidi non parte nulla e la richiesta non scade.',
      };
    case 'APPROVED': {
      if (approval.expiredByTime) {
        return {
          key: 'approved-past-expiry',
          label: 'Approvata, oltre la scadenza',
          tone: 'neutral',
          notice: 'info',
          text: `Il consenso era valido${until(approval.expiresAt)} e non è stato usato: non autorizza più nulla, anche se non è ancora segnato come scaduto. Non si riusa.`,
        };
      }
      const blocked = blockReason(approval.lastEvaluation);
      if (requeuedSinceEvaluation(approval) && approval.lastRequeuedAt !== null) {
        return {
          key: 'approved-requeued',
          label: 'Approvata, rilanciata',
          tone: 'accent',
          notice: 'info',
          text: `Il ${formatDateTime(approval.lastRequeuedAt)} hai chiesto di riprovare l'esecuzione: il lavoro è in coda e il worker la riprenderà. Il Governor la rivaluta con la policy, i permessi e l'arresto di emergenza del momento: se il motivo del blocco c'è ancora, non partirà.${blocked ? ` Prima del rilancio: ${blocked.text}` : ''} Il consenso vale${until(approval.expiresAt)}, una volta sola.`,
        };
      }
      if (blocked) {
        const remedy = `Il consenso non è stato usato e vale${until(approval.expiresAt)}; il lavoro in coda si è chiuso e l'azione non riparte da sola: tolta la causa, puoi usare «Riprova l’esecuzione».`;
        return {
          key: blocked.kind === 'denied' ? 'approved-denied' : blocked.kind === 'no-provider' ? 'approved-no-provider' : 'approved-blocked',
          label: 'Approvata, non partita',
          tone: 'orange',
          notice: 'error',
          reason: blocked.short,
          ...(blocked.kind === 'denied' && approval.lastEvaluation?.ruleCode ? { ruleCode: approval.lastEvaluation.ruleCode } : {}),
          ...(blocked.kind === 'blocked' && blocked.code ? { blockedCode: blocked.code } : {}),
          text: `Approvata ma non partita: ${blocked.text} ${remedy}`,
        };
      }
      return {
        key: 'approved-waiting',
        label: 'Approvata, non ancora eseguita',
        tone: 'accent',
        notice: 'info',
        text: `Approvata non vuol dire eseguita. L'azione riparte da un lavoro in coda del worker e il Governor la rivaluta con la policy, i permessi e l'arresto di emergenza del momento: può ancora essere negata. Se il worker non è avviato, resta in coda. Il consenso vale${until(approval.expiresAt)}, una volta sola; finché non è usato puoi revocarlo.`,
      };
    }
    case 'REJECTED':
      return { key: 'rejected', label: 'Rifiutata', tone: 'neutral', notice: 'info', text: APPROVAL_STATUS.REJECTED.text };
    case 'EXPIRED':
      return { key: 'expired', label: 'Scaduta', tone: 'neutral', notice: 'info', text: APPROVAL_STATUS.EXPIRED.text };
    case 'REVOKED':
      return { key: 'revoked', label: 'Revocata', tone: 'neutral', notice: 'info', text: APPROVAL_STATUS.REVOKED.text };
    case 'CONSUMED':
      return consumedSituation(approval.ledgerStatus, approval.ledger?.lastError ?? null, Boolean(approval.ledger?.reconciliation?.manual));
  }
}

function consumedSituation(status: LedgerStatus | null, lastError: string | null, manual = false): ApprovalSituation {
  const base = { seeLedger: true } as const;
  if (status === null) {
    return {
      ...base,
      key: 'consumed-unknown',
      label: 'Usata, esito non disponibile',
      tone: 'neutral',
      notice: 'info',
      seeLedger: false,
      text: "Il consenso risulta usato ma l'API non ha restituito la riga del registro: l'esito dell'azione qui non si conosce.",
    };
  }
  switch (status) {
    case 'COMPLETED':
      if (manual) {
        return {
          ...base,
          key: 'consumed-completed-manual',
          label: 'Usata, chiusa a mano come avvenuta',
          tone: 'success',
          notice: 'info',
          text: "Consenso usato. L'esito dell'azione era incerto e l'hai chiuso tu a mano come avvenuto, con la prova nel registro: non è una conferma del servizio esterno. L'azione non si riesegue.",
        };
      }
      return {
        ...base,
        key: 'consumed-completed',
        label: 'Usata, azione eseguita',
        tone: 'success',
        notice: 'success',
        text: "Consenso usato e azione eseguita: il servizio esterno ha confermato l'esito.",
      };
    case 'CANCELLED':
      return {
        ...base,
        key: 'consumed-cancelled',
        label: 'Usata, azione annullata senza effetto',
        tone: 'orange',
        notice: 'error',
        text: `Attenzione: l'azione NON è stata eseguita. Il consenso è stato usato per la prenotazione, ma la prenotazione è stata annullata prima di partire, senza alcun effetto${lastError ? ` (${lastError})` : ''}. Il consenso non si riusa: per riprovare serve una nuova richiesta.`,
      };
    case 'UNKNOWN':
    case 'RECONCILING':
      return {
        ...base,
        key: 'consumed-uncertain',
        label: `Usata, ${LEDGER_STATUS[status].label.toLowerCase()}`,
        tone: 'danger',
        notice: 'error',
        text: `Consenso usato, esito dell'azione da chiarire. ${LEDGER_STATUS[status].text}`,
      };
    case 'FAILED':
      if (manual) {
        return {
          ...base,
          key: 'consumed-failed-manual',
          label: 'Usata, chiusa a mano come non avvenuta',
          tone: 'neutral',
          notice: 'error',
          text: "Consenso usato. L'esito dell'azione era incerto e l'hai chiuso tu a mano come non avvenuto, con la prova nel registro. Il consenso non si riusa: per riprovare serve una nuova richiesta.",
        };
      }
      return {
        ...base,
        key: 'consumed-failed',
        label: 'Usata, azione fallita',
        tone: 'neutral',
        notice: 'error',
        text: `Consenso usato, azione fallita: ${LEDGER_STATUS.FAILED.text.charAt(0).toLowerCase()}${LEDGER_STATUS.FAILED.text.slice(1)} Il consenso non si riusa.`,
      };
    case 'PENDING':
    case 'EXECUTING':
      return {
        ...base,
        key: 'consumed-running',
        label: 'Usata, azione in corso',
        tone: 'medium',
        notice: 'info',
        text: `Consenso usato, azione non ancora conclusa. ${LEDGER_STATUS[status].text}`,
      };
  }
}

/** Si può ancora revocare (stato dall'API, scadenza dall'API): consenso dato, non usato, non oltre la scadenza. */
export const canRevoke = (approval: Pick<ApprovalResponse, 'status' | 'expiredByTime'>): boolean =>
  approval.status === 'APPROVED' && !approval.expiredByTime;

/**
 * Si può rilanciare l'esecuzione (le stesse condizioni che controlla l'API): consenso dato, non oltre la scadenza,
 * senza riga nel registro. L'API ricontrolla tutto e risponde 409 se nel frattempo è cambiato qualcosa.
 */
export const canRequeue = (approval: Pick<ApprovalResponse, 'status' | 'expiredByTime' | 'ledgerStatus'>): boolean =>
  approval.status === 'APPROVED' && !approval.expiredByTime && approval.ledgerStatus === null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Richiesta di consenso a cui rimanda un evento dell'audit: il consenso collegato che l'API espone e, per gli eventi
 * scritti prima che l'audit lo collegasse, l'identificativo nel dettaglio della decisione. Solo identificativi validi.
 */
export function auditApprovalId(event: Pick<AuditEventResponse, 'approvalId' | 'details'>): string | null {
  if (event.approvalId !== null && UUID.test(event.approvalId)) return event.approvalId;
  const fromDetails = event.details.approvalId;
  return typeof fromDetails === 'string' && UUID.test(fromDetails) ? fromDetails : null;
}

// ——— Esito di decisione e revoca, nell'indirizzo della scheda ———

/**
 * Dopo una decisione, una revoca o un rilancio la scheda si ricarica con i dati nuovi e dice l'esito con `?esito=…`. Solo valori
 * di questo elenco: nessun testo arriva dall'indirizzo.
 */
export const APPROVAL_OUTCOMES = {
  approvata: {
    tone: 'success',
    text: "Consenso dato. L'azione non è ancora eseguita: riparte da un lavoro in coda e il Governor la rivaluta. Qui sotto lo stato aggiornato.",
  },
  rifiutata: { tone: 'success', text: 'Richiesta rifiutata, con il motivo. La decisione è definitiva.' },
  revocata: { tone: 'success', text: 'Consenso revocato: non autorizza più nulla e non si riusa.' },
  cambiata: {
    tone: 'error',
    text: 'La richiesta è cambiata mentre la guardavi (decisa, revocata o usata da un’altra parte): la tua scelta non è stata registrata. La scheda mostra ora lo stato aggiornato; controlla e, se serve ancora, ripeti.',
  },
  impronta: {
    tone: 'error',
    text: 'L’impronta del contenuto che avevi davanti non è quella della richiesta: nessuna decisione è stata registrata. La scheda mostra ora il contenuto attuale; rileggilo prima di decidere.',
  },
  'non-decidibile': {
    tone: 'error',
    text: 'La richiesta non è più in uno stato in cui si può decidere o revocare: la tua scelta non è stata registrata. La scheda mostra ora lo stato aggiornato.',
  },
  rilanciata: {
    tone: 'success',
    text: "Esecuzione rilanciata: il lavoro è di nuovo in coda. L'azione non è ancora eseguita: il worker la riprende e il Governor la rivaluta; se il motivo del blocco c'è ancora, non partirà. Il consenso non è cambiato.",
  },
  'email-preparata': {
    tone: 'success',
    text: 'Email preparata: è diventata questa richiesta di consenso, con il testo esatto qui sotto, ed è già davanti a te. Non è partita: parte solo dopo che l’hai approvata, una volta sola, dalla tua casella.',
  },
  'email-preparata-in-coda': {
    tone: 'success',
    text: 'Email preparata: è diventata questa richiesta di consenso, con il testo esatto qui sotto, ma oggi il tetto delle richieste presentate è raggiunto e la richiesta è in coda. Non è partita e non si può ancora approvare: la presenterà il sistema nei prossimi giorni, oppure «Guarda adesso» la presenta subito.',
  },
  'fic-preparata': {
    tone: 'success',
    text: 'Registrazione preparata: è diventata questa richiesta di consenso, con il contenuto esatto qui sotto, ed è già davanti a te. Su Fatture in Cloud non è cambiato nulla: si scrive solo dopo che l’avrai approvata, una volta sola.',
  },
  'fic-preparata-in-coda': {
    tone: 'success',
    text: 'Registrazione preparata: è diventata questa richiesta di consenso, ma oggi il tetto delle richieste presentate è raggiunto e la richiesta è in coda. Su Fatture in Cloud non è cambiato nulla e non si può ancora approvare: la presenterà il sistema nei prossimi giorni, oppure «Guarda adesso» la presenta subito.',
  },
  presentata: {
    tone: 'success',
    text: 'Richiesta presentata adesso, fuori dal tetto del giorno: ora puoi decidere. Non è approvata e non è partita nulla.',
  },
  'gia-presentata': {
    tone: 'error',
    text: 'La richiesta era già stata presentata (dal sistema o da un’altra scheda) oppure non è più in attesa: non è cambiato nulla. La scheda mostra ora lo stato aggiornato.',
  },
  'non-presentata': {
    tone: 'error',
    text: 'La richiesta è ancora in coda per il tetto giornaliero: la decisione non è stata registrata. Prima «Guarda adesso», poi decidi.',
  },
  'non-rilanciabile': {
    tone: 'error',
    text: 'Il consenso non si può più rilanciare (usato, revocato, scaduto o oltre la scadenza): il rilancio non è stato registrato. La scheda mostra ora lo stato aggiornato.',
  },
} as const satisfies Record<string, { tone: 'success' | 'error'; text: string }>;

export type ApprovalOutcome = keyof typeof APPROVAL_OUTCOMES;

export function readApprovalOutcome(value: string | string[] | undefined): ApprovalOutcome | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text !== undefined && Object.hasOwn(APPROVAL_OUTCOMES, text) ? (text as ApprovalOutcome) : null;
}

/**
 * Esito da mostrare sulla scheda, con i dati di adesso: dopo «email preparata» dice se la richiesta è nata in coda.
 */
export function resolveApprovalOutcome(
  outcome: ApprovalOutcome | null,
  approval: Pick<ApprovalResponse, 'status'> & Partial<Pick<ApprovalResponse, 'presentedAt'>>,
): ApprovalOutcome | null {
  if (outcome === 'email-preparata' && isQueued(approval)) return 'email-preparata-in-coda';
  if (outcome === 'fic-preparata' && isQueued(approval)) return 'fic-preparata-in-coda';
  return outcome;
}

/** Codice di un 409 dell'API ⇒ esito da mostrare dopo il ricaricamento; altri codici ⇒ null (errore nel modulo). */
export function conflictOutcome(code: string | undefined): ApprovalOutcome | null {
  switch (code) {
    case 'APPROVAL_VERSION_CONFLICT':
      return 'cambiata';
    case 'APPROVAL_HASH_MISMATCH':
      return 'impronta';
    case 'APPROVAL_STATE_CONFLICT':
      return 'non-decidibile';
    case 'APPROVAL_NOT_REQUEUEABLE':
      return 'non-rilanciabile';
    case 'APPROVAL_ALREADY_PRESENTED':
      return 'gia-presentata';
    case 'APPROVAL_NOT_PRESENTED':
      return 'non-presentata';
    default:
      return null;
  }
}

// ——— Filtri dell'elenco ———

export const APPROVAL_FILTERS: readonly FilterSpec[] = [{ param: 'stato', apiParam: 'status', values: APPROVAL_STATUSES }];

/** Filtro per stato e pagina dall'indirizzo; l'API non ha ricerca testuale, la si toglie. */
export function readApprovalParams(searchParams: SearchParams): ListParams {
  const params = readListParams(searchParams, APPROVAL_FILTERS);
  params.q = '';
  return params;
}

// ——— Contenuto esatto (payload) ———

export type PayloadNode =
  | { kind: 'text'; value: string }
  | { kind: 'number'; value: string }
  | { kind: 'boolean'; value: string }
  | { kind: 'null' }
  | { kind: 'list'; items: PayloadNode[] }
  | { kind: 'object'; fields: Array<{ key: string; value: PayloadNode }> };

/**
 * Il payload come albero di campi, nell'ordine in cui arriva: ogni valore resta un dato (testo, numero, sì/no,
 * vuoto), mai markup. Le chiavi sono quelle del payload, anche se contengono caratteri strani. Un valore che il
 * JSON non può contenere (non dovrebbe arrivare) si mostra come testo.
 */
export function payloadTree(value: unknown): PayloadNode {
  if (value === null || value === undefined) return { kind: 'null' };
  if (typeof value === 'string') return { kind: 'text', value };
  if (typeof value === 'number') return { kind: 'number', value: String(value) };
  if (typeof value === 'boolean') return { kind: 'boolean', value: value ? 'true' : 'false' };
  if (Array.isArray(value)) return { kind: 'list', items: value.map(payloadTree) };
  if (typeof value === 'object') {
    return { kind: 'object', fields: Object.entries(value as Record<string, unknown>).map(([key, item]) => ({ key, value: payloadTree(item) })) };
  }
  return { kind: 'text', value: String(value) };
}
