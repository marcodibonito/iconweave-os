// Consensi del proprietario sulle azioni L2 visti dall'interfaccia: stati in parole, situazione della richiesta
// (approvata non vuol dire eseguita), esiti di decisione e revoca, filtri dell'elenco. Qui non si decide e non si
// ricalcola nulla: stato, scadenza superata (`expiredByTime`), storia e riga del registro arrivano dall'API, che
// applica le regole del Governor. L'interfaccia sceglie solo come dirlo. Provato in approval-labels.test.ts.
import {
  APPROVAL_STATUSES,
  type ApprovalDetailResponse,
  type ApprovalResponse,
  type ApprovalStatusValue,
  type AuditEventResponse,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { formatDateTime } from './format';
import { LEDGER_STATUS, ruleText } from './governance-labels';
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
  | 'pending'
  | 'approved-waiting'
  | 'approved-past-expiry'
  | 'approved-denied'
  | 'approved-no-provider'
  | 'rejected'
  | 'expired'
  | 'revoked'
  | 'consumed-completed'
  | 'consumed-cancelled'
  | 'consumed-uncertain'
  | 'consumed-failed'
  | 'consumed-running'
  | 'consumed-unknown';

export interface ApprovalSituation extends Label {
  key: ApprovalSituationKey;
  /** Spiegazione in parole, da mostrare in cima alla scheda. */
  text: string;
  /** Tono dell'avviso: `error` per ciò che va guardato (esito incerto, azione annullata, negata alla rivalutazione). */
  notice: 'info' | 'error' | 'success';
  /** Codice della regola che ha negato l'azione alla rivalutazione, se c'è. */
  ruleCode?: string;
  /** Vero se l'esito si legge nel registro delle azioni (rimando alla riga). */
  seeLedger?: boolean;
}

const until = (expiresAt: string | null): string => (expiresAt === null ? '' : ` fino al ${formatDateTime(expiresAt)}`);

/** Eventi della storia dopo l'ultima approvazione (la storia arriva dall'API dal più vecchio). */
function afterApproval(history: readonly AuditEventResponse[]): AuditEventResponse[] {
  let index = -1;
  history.forEach((event, i) => {
    if (event.kind === 'approval_approved') index = i;
  });
  return index === -1 ? [] : history.slice(index + 1);
}

/**
 * Perché un consenso dato non ha fatto partire l'azione, se la storia lo dice: il Governor l'ha negata alla
 * rivalutazione (arresto di emergenza, permesso mancante o sospeso…), oppure il worker non ha il fornitore
 * dell'operazione. Si legge l'ultimo evento di questo tipo dopo l'approvazione; nient'altro si deduce.
 */
export function blockedAfterApproval(
  history: readonly AuditEventResponse[],
): { kind: 'denied'; ruleCode: string | null; at: string } | { kind: 'no-provider'; at: string } | null {
  const events = afterApproval(history);
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i] as AuditEventResponse;
    if (event.kind === 'action_result' && event.details.status === 'PROVIDER_NOT_REGISTERED') return { kind: 'no-provider', at: event.createdAt };
    if (event.kind === 'governor_decision' && event.outcome === 'DENY') return { kind: 'denied', ruleCode: event.ruleCode, at: event.createdAt };
  }
  return null;
}

type SituationInput = Pick<ApprovalDetailResponse, 'status' | 'expiredByTime' | 'expiresAt' | 'history' | 'ledger'>;

/**
 * Situazione della richiesta, dai soli dati dell'API: stato registrato, `expiredByTime`, storia, riga del registro.
 * In particolare: approvata non vuol dire eseguita; un consenso usato con l'azione annullata non è un'esecuzione.
 */
export function approvalSituation(approval: SituationInput): ApprovalSituation {
  switch (approval.status) {
    case 'PENDING':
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
      const blocked = blockedAfterApproval(approval.history);
      if (blocked?.kind === 'no-provider') {
        return {
          key: 'approved-no-provider',
          label: 'Approvata, non partita',
          tone: 'orange',
          notice: 'error',
          text: `Approvata ma non partita: il ${formatDateTime(blocked.at)} il worker non aveva il collegamento con il servizio esterno di questa operazione (fornitore non registrato). Il consenso non è stato usato e vale${until(approval.expiresAt)}; il lavoro in coda si è chiuso e l'azione non riparte da sola.`,
        };
      }
      if (blocked?.kind === 'denied') {
        const reason = ruleText(blocked.ruleCode) ?? 'regola non indicata';
        return {
          key: 'approved-denied',
          label: 'Approvata, non partita',
          tone: 'orange',
          notice: 'error',
          ...(blocked.ruleCode === null ? {} : { ruleCode: blocked.ruleCode }),
          text: `Approvata ma non partita: il ${formatDateTime(blocked.at)} il Governor l'ha rivalutata e l'ha negata. ${reason} Il consenso non è stato usato e vale${until(approval.expiresAt)}; il lavoro in coda si è chiuso e l'azione non riparte da sola, nemmeno quando la causa viene tolta.`,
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
      return consumedSituation(approval.ledger);
  }
}

function consumedSituation(ledger: ApprovalDetailResponse['ledger']): ApprovalSituation {
  const base = { seeLedger: true } as const;
  if (ledger === null) {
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
  switch (ledger.status) {
    case 'COMPLETED':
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
        text: `Attenzione: l'azione NON è stata eseguita. Il consenso è stato usato per la prenotazione, ma la prenotazione è stata annullata prima di partire, senza alcun effetto${ledger.lastError ? ` (${ledger.lastError})` : ''}. Il consenso non si riusa: per riprovare serve una nuova richiesta.`,
      };
    case 'UNKNOWN':
    case 'RECONCILING':
      return {
        ...base,
        key: 'consumed-uncertain',
        label: `Usata, ${LEDGER_STATUS[ledger.status].label.toLowerCase()}`,
        tone: 'danger',
        notice: 'error',
        text: `Consenso usato, esito dell'azione da chiarire. ${LEDGER_STATUS[ledger.status].text}`,
      };
    case 'FAILED':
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
        text: `Consenso usato, azione non ancora conclusa. ${LEDGER_STATUS[ledger.status].text}`,
      };
  }
}

/**
 * Stato di una riga dell'elenco. L'elenco dell'API non porta lo stato della riga del registro: per un consenso usato
 * l'esito si legge solo nella scheda, e qui non si fa finta di saperlo.
 */
export function approvalListState(approval: Pick<ApprovalResponse, 'status' | 'expiredByTime'>): Label {
  if (approval.status === 'APPROVED') {
    return approval.expiredByTime
      ? { label: 'Approvata, oltre la scadenza', tone: 'neutral' }
      : { label: 'Approvata, non ancora usata', tone: 'accent' };
  }
  if (approval.status === 'CONSUMED') return { label: 'Usata: esito nella scheda', tone: 'neutral' };
  return { label: APPROVAL_STATUS[approval.status].label, tone: APPROVAL_STATUS[approval.status].tone };
}

/** Si può ancora revocare (stato dall'API, scadenza dall'API): consenso dato, non usato, non oltre la scadenza. */
export const canRevoke = (approval: Pick<ApprovalResponse, 'status' | 'expiredByTime'>): boolean =>
  approval.status === 'APPROVED' && !approval.expiredByTime;

// ——— Esito di decisione e revoca, nell'indirizzo della scheda ———

/**
 * Dopo una decisione o una revoca la scheda si ricarica con i dati nuovi e dice l'esito con `?esito=…`. Solo valori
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
} as const satisfies Record<string, { tone: 'success' | 'error'; text: string }>;

export type ApprovalOutcome = keyof typeof APPROVAL_OUTCOMES;

export function readApprovalOutcome(value: string | string[] | undefined): ApprovalOutcome | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text !== undefined && Object.hasOwn(APPROVAL_OUTCOMES, text) ? (text as ApprovalOutcome) : null;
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
