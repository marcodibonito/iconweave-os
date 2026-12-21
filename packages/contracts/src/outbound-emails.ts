import { z } from 'zod';
import type { ApprovalEvaluation, ApprovalStatusValue } from './approvals.js';
import { idSchema, listQueryShape } from './common.js';
import type { FicEmailReadingResponse } from './fic-emails.js';
import type { FinanceDataQuality } from './finance.js';
import type { LedgerStatus } from './governance.js';
import { MAIL_RESOURCE } from './mail.js';
import type { ProposalStatus } from './opportunities.js';

// ---------------------------------------------------------------------------------------------------------------
// Invio di email con il consenso del proprietario (puntata 21): il primo caso reale di azione L2.
//
// Una email in uscita nasce in due modi: scritta dal proprietario dalla scheda di un cliente, di un referente, di un
// lead o di un fornitore (`manual`, agente `cmo`), oppure come sollecito di pagamento preparato dal proprietario da un
// modello (`payment_reminder`, agente `cfo`). In entrambi i casi l'API crea la email e la richiesta di consenso L2
// (`mail.message.send`) nella stessa transazione; parte solo dopo l'approvazione (`POST /approvals/{id}/decision`),
// una volta sola, dal worker, tramite il Tool Gateway. Il contenuto non cambia mai: testo o destinatario diversi sono
// una nuova email, una nuova azione logica e un nuovo consenso.
//
// Il testo è un dato (regola 11): l'API lo restituisce com'è e nessun contenuto cambia policy, capability o
// comportamento. Un rifiuto commerciale a un cliente resta L3 (regola 2) ma il sistema non lo riconosce dal testo:
// la responsabilità del contenuto resta di chi approva (`OUTBOUND_EMAIL_NOTES`).
// ---------------------------------------------------------------------------------------------------------------

/** Operazione del registro che invia (L2). */
export const OUTBOUND_MAIL_OPERATION = 'mail.message.send';

/**
 * Origini: scritta a mano (`manual`), sollecito dal modello (`payment_reminder`), versione dell'offerta composta dal
 * codice (`proposal`, puntata 37: testo dalla versione, destinatario tra gli indirizzi della trattativa), proposta da
 * un agente in un suo compito (`agent_task`, puntata 85: testo del modello controllato dal codice, destinatario tra gli
 * indirizzi del collegamento del compito, a nome dell'agente del compito).
 */
export const OUTBOUND_EMAIL_ORIGINS = ['manual', 'payment_reminder', 'proposal', 'agent_task'] as const;
export type OutboundEmailOrigin = (typeof OUTBOUND_EMAIL_ORIGINS)[number];

/** Origini preparate dal proprietario, ognuna a nome di un agente fisso. */
export const OUTBOUND_EMAIL_OWNER_ORIGINS = ['manual', 'payment_reminder', 'proposal'] as const;
export type OutboundEmailOwnerOrigin = (typeof OUTBOUND_EMAIL_OWNER_ORIGINS)[number];

/** Agenti che possono proporre un'email in un loro compito (origine `agent_task`). */
export const OUTBOUND_EMAIL_TASK_AGENT_KEYS = ['ceo', 'cfo', 'cmo', 'cto', 'rnd'] as const;

/**
 * Agente a nome del quale parte la email, per origine preparata dal proprietario: ognuno ha bisogno della propria
 * capability L2. Per l'origine `agent_task` l'agente è quello del compito (`OUTBOUND_EMAIL_TASK_AGENT_KEYS`).
 */
export const OUTBOUND_EMAIL_AGENT_KEYS: Readonly<Record<OutboundEmailOwnerOrigin, string>> = {
  manual: 'cmo',
  payment_reminder: 'cfo',
  proposal: 'cmo',
};

/** Il record dell'anagrafica a cui appartiene l'indirizzo del destinatario. */
export const OUTBOUND_COUNTERPARTY_KINDS = ['client', 'client_contact', 'lead', 'supplier'] as const;
export type OutboundCounterpartyKind = (typeof OUTBOUND_COUNTERPARTY_KINDS)[number];

/** Tetti dichiarati (gli stessi di `@iconweave/core`, controllati da una prova). */
export const OUTBOUND_EMAIL_LIMITS = { subjectChars: 250, bodyChars: 20_000, bodyLines: 1_000 } as const;

/**
 * Allegato di un'email in uscita (gli stessi valori di `@iconweave/core`, controllati da una prova): uno solo, solo PDF,
 * solo per l'email di un'offerta, al più 2 MiB, nome del file ASCII di al più 80 caratteri.
 */
export const OUTBOUND_ATTACHMENT_LIMITS = { maxCount: 1, maxBytes: 2 * 1024 * 1024, filenameChars: 80, contentType: 'application/pdf' } as const;

/**
 * Note da mostrare a chi approva, anche nella scheda della email: la responsabilità del contenuto resta sua.
 */
export const OUTBOUND_EMAIL_NOTES: readonly string[] = Object.freeze([
  'Il sistema non legge né interpreta il testo: parte esattamente ciò che approvi, a un solo destinatario, come testo semplice; l’email di un’offerta porta anche il suo PDF, quello esatto di cui vedi nome, dimensione e impronta.',
  'Un rifiuto commerciale a un cliente è riservato al proprietario (L3): il sistema non sa riconoscerlo dal testo, quindi la responsabilità del contenuto resta di chi approva.',
  'Approvata non vuol dire inviata: il worker la invia una volta sola e, se l’esito è incerto, non la rimanda ma la cerca tra gli inviati.',
]);

/**
 * Allegato dichiarato nel payload dell'invio (puntata 40): nome, tipo, dimensione e impronta SHA-256 del file salvato in
 * `outbound_email_attachments`, mai i byte. Il consenso copre quindi anche l'allegato esatto.
 */
export interface OutboundMailAttachmentRef {
  [key: string]: string | number;
  filename: string;
  contentType: 'application/pdf';
  sizeBytes: number;
  sha256: string;
}

/**
 * Payload dell'azione `mail.message.send`: la casella è l'alias del worker, un solo destinatario. `attachments` c'è solo
 * per l'email di un'offerta (un PDF); per le altre origini il payload resta quello di sempre (stessa impronta).
 */
export interface OutboundMailPayload {
  [key: string]: string | string[] | OutboundMailAttachmentRef[];
  mailbox: string;
  to: string[];
  subject: string;
  body: string;
}

export function outboundMailPayload(input: {
  to: string;
  subject: string;
  body: string;
  attachments?: readonly OutboundMailAttachmentRef[];
}): OutboundMailPayload {
  const payload: OutboundMailPayload = { mailbox: MAIL_RESOURCE, to: [input.to], subject: input.subject, body: input.body };
  if (input.attachments && input.attachments.length > 0) {
    payload.attachments = input.attachments.map((a) => ({
      filename: a.filename,
      contentType: a.contentType,
      sizeBytes: a.sizeBytes,
      sha256: a.sha256,
    }));
  }
  return payload;
}

/**
 * Allegati dichiarati in un payload d'invio, letti con cautela (il payload viene dal database): solo le voci con la
 * forma attesa. Lista vuota se non ce ne sono.
 */
export function readOutboundMailAttachments(payload: unknown): OutboundMailAttachmentRef[] {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return [];
  const list = (payload as Record<string, unknown>).attachments;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item): OutboundMailAttachmentRef[] => {
    if (typeof item !== 'object' || item === null) return [];
    const v = item as Record<string, unknown>;
    if (
      typeof v.filename !== 'string' ||
      v.contentType !== 'application/pdf' ||
      typeof v.sizeBytes !== 'number' ||
      typeof v.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(v.sha256)
    ) {
      return [];
    }
    return [{ filename: v.filename.slice(0, 200), contentType: 'application/pdf', sizeBytes: v.sizeBytes, sha256: v.sha256 }];
  });
}

/** Allegato di un'email in uscita come lo restituisce l'API (i byte si scaricano a parte). */
export interface OutboundEmailAttachmentResponse {
  filename: string;
  contentType: 'application/pdf';
  sizeBytes: number;
  /** Impronta SHA-256 dei byte (64 cifre esadecimali minuscole), la stessa del consenso. */
  sha256: string;
}

// ---------------------------------------------------------------------------------------------------------------
// Stato di una email in uscita: si ricava dal consenso e dalla riga del registro, non si salva
// ---------------------------------------------------------------------------------------------------------------

export const OUTBOUND_EMAIL_STATES = [
  /** In attesa del consenso del proprietario. */
  'awaiting_approval',
  /** Il proprietario ha rifiutato: non parte. */
  'rejected',
  /** Consenso non usato entro 48 ore (anche se non è ancora segnato scaduto): non parte. */
  'approval_expired',
  /** Consenso revocato prima dell'invio: non parte. */
  'approval_revoked',
  /** Approvata, in coda per il worker: non ancora inviata. */
  'approved_queued',
  /** Approvata ma non partita: negata alla rivalutazione, fornitore non registrato o destinatario non più ammesso. */
  'approved_not_sent',
  /** Consenso usato, invio in corso. */
  'sending',
  /** Inviata: Gmail l'ha accettata (o la verifica l'ha trovata tra gli inviati). */
  'sent',
  /** Esito incerto chiuso a mano dal proprietario come inviata. */
  'sent_manual',
  /** Esito incerto: non si rimanda; si verifica tra gli inviati o si chiude a mano. */
  'uncertain',
  /** Non inviata per un errore certo (per esempio un limite di Gmail): non si riprova da sola. */
  'failed',
  /** Esito incerto chiuso a mano dal proprietario come non inviata. */
  'not_sent_manual',
  /** Prenotazione annullata prima dell'invio (per esempio arresto di emergenza al momento dell'invio). */
  'cancelled',
] as const;
export type OutboundEmailStateCode = (typeof OUTBOUND_EMAIL_STATES)[number];

export interface OutboundEmailStateInput {
  approvalStatus: ApprovalStatusValue;
  /** Consenso APPROVED ma oltre la scadenza (dall'API). */
  expiredByTime: boolean;
  ledgerStatus: LedgerStatus | null;
  /** La riga del registro è stata chiusa a mano dal proprietario. */
  ledgerManual: boolean;
  /** Ultimo errore della riga del registro (codice del fornitore in testa), se c'è. */
  ledgerError: string | null;
  lastEvaluation: ApprovalEvaluation | null;
  lastRequeuedAt: string | null;
}

export interface OutboundEmailState {
  code: OutboundEmailStateCode;
  /** Etichetta breve in italiano. */
  label: string;
  /** Stato finale: nulla cambierà più da solo (né dal worker). */
  final: boolean;
  /** Perché non è partita o non è chiara (codice di regola o del fornitore e testo), se c'è. */
  reason: { code: string | null; text: string } | null;
}

const LABELS: Record<OutboundEmailStateCode, string> = {
  awaiting_approval: 'In attesa del tuo consenso',
  rejected: 'Rifiutata',
  approval_expired: 'Consenso scaduto',
  approval_revoked: 'Consenso revocato',
  approved_queued: 'Approvata, in coda',
  approved_not_sent: 'Approvata, non partita',
  sending: 'In invio',
  sent: 'Inviata',
  sent_manual: 'Chiusa a mano come inviata',
  uncertain: 'Esito incerto',
  failed: 'Non inviata (errore)',
  not_sent_manual: 'Chiusa a mano come non inviata',
  cancelled: 'Annullata prima dell’invio',
};

const FINAL: ReadonlySet<OutboundEmailStateCode> = new Set([
  'rejected',
  'approval_expired',
  'approval_revoked',
  'sent',
  'sent_manual',
  'failed',
  'not_sent_manual',
  'cancelled',
]);

const state = (code: OutboundEmailStateCode, reason: OutboundEmailState['reason'] = null): OutboundEmailState => ({
  code,
  label: LABELS[code],
  final: FINAL.has(code),
  reason,
});

/** Codice del fornitore in testa all'errore del registro (`CODICE: messaggio`). */
const errorCode = (text: string | null): string | null => /^([A-Z][A-Z0-9_]{0,59}): /.exec(text ?? '')?.[1] ?? null;

/**
 * Stato della email dai soli dati del consenso e della riga del registro collegati: una sola funzione per API e
 * interfaccia. Approvata non vuol dire inviata; un esito incerto non è un invio e non si rimanda.
 */
export function outboundEmailState(input: OutboundEmailStateInput): OutboundEmailState {
  switch (input.approvalStatus) {
    case 'PENDING':
      return state('awaiting_approval');
    case 'REJECTED':
      return state('rejected');
    case 'EXPIRED':
      return state('approval_expired');
    case 'REVOKED':
      return state('approval_revoked');
    case 'APPROVED': {
      if (input.expiredByTime) return state('approval_expired');
      const evaluation = input.lastEvaluation;
      const requeued =
        input.lastRequeuedAt !== null && (evaluation === null || Date.parse(input.lastRequeuedAt) > Date.parse(evaluation.at));
      if (evaluation && !requeued) {
        if (evaluation.outcome === 'DENY') {
          return state('approved_not_sent', { code: evaluation.ruleCode, text: 'Il Governor ha negato l’invio alla rivalutazione.' });
        }
        if (evaluation.providerNotRegistered) {
          return state('approved_not_sent', {
            code: 'PROVIDER_NOT_REGISTERED',
            text: 'Il worker non ha il collegamento di invio (manca il consenso di Gmail per l’invio).',
          });
        }
        if (evaluation.blockedBy) return state('approved_not_sent', { code: evaluation.blockedBy.code, text: evaluation.blockedBy.reason });
      }
      return state('approved_queued');
    }
    case 'CONSUMED':
      switch (input.ledgerStatus) {
        case null:
        case 'PENDING':
        case 'EXECUTING':
          return state('sending');
        case 'COMPLETED':
          return state(input.ledgerManual ? 'sent_manual' : 'sent');
        case 'UNKNOWN':
        case 'RECONCILING':
          return state('uncertain', { code: errorCode(input.ledgerError), text: input.ledgerError ?? 'Esito dell’invio non confermato.' });
        case 'FAILED':
          return input.ledgerManual
            ? state('not_sent_manual')
            : state('failed', { code: errorCode(input.ledgerError), text: input.ledgerError ?? 'Errore certo: la email non è partita.' });
        case 'CANCELLED':
          return state('cancelled', { code: null, text: input.ledgerError ?? 'Prenotazione annullata prima dell’invio.' });
      }
  }
}

/**
 * Dove va la versione dell'offerta secondo lo stato della sua email (la stessa regola applicata dal database,
 * migrazione 0030, nella transazione che cambia il consenso o la riga del registro): `sent` per un invio riuscito,
 * `draft` per un'email che non partirà più, `pending_approval` finché c'è da aspettare (consenso in attesa o dato,
 * invio in corso, esito incerto). Un consenso approvato e fermato da una condizione prima dell'invio
 * (`approved_not_sent` con `blockedBy`) riporta la versione in bozza; uno negato dal Governor alla rivalutazione no
 * (si può rilanciare finché il consenso vale).
 */
export function proposalSendTarget(state: OutboundEmailState, blockedByPrecondition: boolean): ProposalStatus {
  switch (state.code) {
    case 'sent':
    case 'sent_manual':
      return 'sent';
    case 'rejected':
    case 'approval_expired':
    case 'approval_revoked':
    case 'failed':
    case 'not_sent_manual':
    case 'cancelled':
      return 'draft';
    case 'approved_not_sent':
      return blockedByPrecondition ? 'draft' : 'pending_approval';
    default:
      return 'pending_approval';
  }
}

/** Filtro dell'elenco per gruppi di stato (lo stato preciso è nella risposta). */
export const OUTBOUND_EMAIL_STATE_FILTERS = ['awaiting_approval', 'approved', 'sent', 'uncertain', 'not_sent'] as const;
export type OutboundEmailStateFilter = (typeof OUTBOUND_EMAIL_STATE_FILTERS)[number];

// ---------------------------------------------------------------------------------------------------------------
// Richieste
// ---------------------------------------------------------------------------------------------------------------

/**
 * Nuova email scritta dal proprietario. `to` deve essere l'indirizzo del record indicato (confronto in minuscolo,
 * senza spazi). Oggetto e testo si controllano con le regole di `@iconweave/core` (422 con `field`).
 */
export const outboundEmailCreateSchema = z.strictObject({
  counterpartyKind: z.enum(OUTBOUND_COUNTERPARTY_KINDS, 'Controparte non valida: client, client_contact, lead o supplier'),
  counterpartyId: idSchema,
  to: z.string().trim().min(1, 'Indica il destinatario').max(320, 'Indirizzo troppo lungo'),
  subject: z.string().max(OUTBOUND_EMAIL_LIMITS.subjectChars * 4, 'Oggetto troppo lungo'),
  body: z.string().max(OUTBOUND_EMAIL_LIMITS.bodyChars * 2, 'Testo troppo lungo'),
});
export type OutboundEmailCreate = z.output<typeof outboundEmailCreateSchema>;
export type OutboundEmailCreateInput = z.input<typeof outboundEmailCreateSchema>;

export const outboundEmailListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  origin: z.enum(OUTBOUND_EMAIL_ORIGINS, 'Origine non valida: manual, payment_reminder, proposal o agent_task').optional(),
  state: z.enum(OUTBOUND_EMAIL_STATE_FILTERS, 'Stato non valido').optional(),
  clientId: idSchema.optional(),
  contactId: idSchema.optional(),
  leadId: idSchema.optional(),
  supplierId: idSchema.optional(),
  /** Email delle offerte di una trattativa, o di una sola versione. */
  opportunityId: idSchema.optional(),
  proposalId: idSchema.optional(),
  /** Email proposte dall'agente di un compito (puntata 85). */
  agentTaskId: idSchema.optional(),
});
export type OutboundEmailListQuery = z.output<typeof outboundEmailListQuerySchema>;

/**
 * Indirizzi ammessi di una controparte: esattamente uno tra cliente (con i suoi referenti), lead, fornitore e trattativa
 * (il cliente della trattativa, i suoi referenti e il lead da cui è nata).
 */
export const outboundRecipientsQuerySchema = z
  .strictObject({
    clientId: idSchema.optional(),
    leadId: idSchema.optional(),
    supplierId: idSchema.optional(),
    opportunityId: idSchema.optional(),
  })
  .refine((value) => [value.clientId, value.leadId, value.supplierId, value.opportunityId].filter(Boolean).length === 1, {
    message: 'Indica esattamente uno tra clientId, leadId, supplierId e opportunityId',
  });
export type OutboundRecipientsQuery = z.output<typeof outboundRecipientsQuerySchema>;

/**
 * Email di una versione dell'offerta: il client manda solo la versione e il destinatario; oggetto e testo li compone
 * l'API dalla versione (`composeProposalEmail` di `@iconweave/core`), così il consenso riguarda esattamente ciò che il
 * codice compone.
 */
export const proposalEmailCreateSchema = z.strictObject({
  proposalId: idSchema,
  to: z.string().trim().min(1, 'Scegli il destinatario').max(320, 'Indirizzo troppo lungo'),
});
export type ProposalEmailCreate = z.output<typeof proposalEmailCreateSchema>;
export type ProposalEmailCreateInput = z.input<typeof proposalEmailCreateSchema>;

/** Anteprima: il destinatario è facoltativo (il testo non dipende da lui); se c'è, si controlla. */
export const proposalEmailPreviewSchema = z.strictObject({
  proposalId: idSchema,
  to: z.string().trim().max(320, 'Indirizzo troppo lungo').optional(),
});
export type ProposalEmailPreviewRequest = z.output<typeof proposalEmailPreviewSchema>;

export const paymentReminderPreviewSchema = z.strictObject({ clientId: idSchema });
export type PaymentReminderPreviewRequest = z.output<typeof paymentReminderPreviewSchema>;

/** Preparazione dei solleciti per i clienti scelti: un sollecito (e un consenso) per cliente. */
export const paymentReminderPrepareSchema = z.strictObject({
  clientIds: z
    .array(idSchema)
    .min(1, 'Scegli almeno un cliente')
    .max(100, 'Al massimo 100 clienti per volta')
    .refine((items) => new Set(items).size === items.length, 'Clienti ripetuti'),
});
export type PaymentReminderPrepareRequest = z.output<typeof paymentReminderPrepareSchema>;

const templateVersionSchema = z.number().int('Versione non valida').min(0, 'Versione non valida');

/** Nuova versione del modello: sulla versione letta (compare-and-set; 0 se non ne esiste ancora una). */
export const reminderTemplateUpdateSchema = z.strictObject({
  expectedVersion: templateVersionSchema,
  subject: z.string().max(OUTBOUND_EMAIL_LIMITS.subjectChars * 4, 'Oggetto troppo lungo'),
  body: z.string().max(OUTBOUND_EMAIL_LIMITS.bodyChars * 2, 'Testo troppo lungo'),
});
export type ReminderTemplateUpdate = z.output<typeof reminderTemplateUpdateSchema>;

/** Conferma dell'ultima versione (0: conferma e salva il modello predefinito proposto). */
export const reminderTemplateConfirmSchema = z.strictObject({ expectedVersion: templateVersionSchema });
export type ReminderTemplateConfirm = z.output<typeof reminderTemplateConfirmSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export interface OutboundCounterparty {
  kind: OutboundCounterpartyKind;
  id: string;
  /** Cliente del referente (o il cliente stesso), null per lead e fornitori. */
  clientId: string | null;
  /** Nome come in anagrafica ora (cliente, referente, lead, fornitore). */
  name: string;
}

export interface OutboundReminderSummary {
  templateVersion: number;
  /** Totale scaduto delle rate elencate, decimale esatto in euro. */
  totalAmount: string;
  currency: 'EUR';
  invoiceCount: number;
  installmentCount: number;
}

/** Versione dell'offerta di una email `proposal`. */
export interface OutboundProposalRef {
  proposalId: string;
  opportunityId: string;
  version: number;
  /** Titolo attuale della trattativa. */
  opportunityTitle: string;
  /** Stato attuale della versione. */
  proposalStatus: ProposalStatus;
  /** Vero se è ancora la email in corso della versione (la versione la aspetta o l'ha inviata con lei). */
  current: boolean;
}

/** Compito dell'agente di una email `agent_task` (puntata 85). */
export interface OutboundAgentTaskRef {
  agentTaskId: string;
  /** Titolo attuale del compito. */
  title: string;
  agentKey: string;
  /** Aggiornamento del compito che l'ha proposta. */
  reportId: string | null;
}

export interface OutboundEmailResponse {
  id: string;
  origin: OutboundEmailOrigin;
  agentKey: string;
  counterparty: OutboundCounterparty;
  /** Destinatario esatto (minuscolo), come nel consenso. */
  to: string;
  subject: string;
  createdAt: string;
  createdBy: string;
  logicalActionId: string;
  approvalId: string;
  payloadHash: string;
  approvalStatus: ApprovalStatusValue;
  approvalExpiresAt: string | null;
  ledgerId: string | null;
  ledgerStatus: LedgerStatus | null;
  /** Id del messaggio presso Gmail (`remote_operation_id`: dalla risposta dell'invio o dalla verifica), se noto. */
  remoteMessageId: string | null;
  /** Dati dell'invio letti dal risultato nel registro, con `readOutboundSendResult`; null se non c'è un risultato. */
  sendResult: OutboundSendResult | null;
  /** Stato calcolato con `outboundEmailState`. */
  state: OutboundEmailState;
  reminder: OutboundReminderSummary | null;
  /** Solo per l'origine `proposal`. */
  proposal: OutboundProposalRef | null;
  /** Solo per l'origine `agent_task`. */
  agentTask: OutboundAgentTaskRef | null;
  /** Il PDF allegato (solo email d'offerta preparate dal 20/11/2026); null se l'email non ha allegati. */
  attachment: OutboundEmailAttachmentResponse | null;
}

export interface OutboundReminderItemResponse {
  position: number;
  invoiceId: string;
  invoiceNumber: string;
  issueDate: string;
  installmentId: string;
  dueDate: string;
  /** Residuo della rata al momento del sollecito (decimale esatto). */
  amount: string;
  daysOverdue: number;
}

export interface OutboundEmailDetailResponse extends OutboundEmailResponse {
  /** Testo esatto, come testo semplice: un dato da mostrare, mai da interpretare. */
  body: string;
  items: OutboundReminderItemResponse[];
  notes: readonly string[];
}

export interface OutboundEmailCreateResponse {
  email: OutboundEmailDetailResponse;
  approvalId: string;
}

export interface OutboundRecipientOption {
  counterpartyKind: OutboundCounterpartyKind;
  counterpartyId: string;
  clientId: string | null;
  /** Nome del record (e ruolo del referente, se c'è). */
  label: string;
  isPrimaryContact: boolean;
  address: string;
}

export interface OutboundRecipientsResponse {
  /** Indirizzi validi del record scelto (per un cliente: il suo e quelli dei referenti). */
  options: OutboundRecipientOption[];
  /** Record senza un indirizzo valido: a loro non si scrive. */
  withoutAddress: Array<{ counterpartyKind: OutboundCounterpartyKind; counterpartyId: string; label: string }>;
}

/** Perché una versione non si può inviare adesso: codice stabile, campo e parole. */
export interface ProposalEmailBlocker {
  code: string;
  field: string;
  message: string;
}

/** Codici dei blocchi che non vengono dal contenuto della versione. */
export const PROPOSAL_EMAIL_BLOCKER_CODES = {
  notDraft: 'PROPOSAL_NOT_DRAFT',
  pending: 'PROPOSAL_SEND_PENDING',
  opportunityClosed: 'OPPORTUNITY_CLOSED',
  recipient: 'RECIPIENT_NOT_ALLOWED',
} as const;

/**
 * Anteprima della email di una versione: oggetto e testo esatti (null se la versione non si può comporre), i blocchi
 * e l'impronta del contenuto della versione.
 */
export interface ProposalEmailPreviewResponse {
  proposalId: string;
  opportunityId: string;
  version: number;
  proposalStatus: ProposalStatus;
  subject: string | null;
  body: string | null;
  contentHash: string | null;
  /** Vuoto ⇒ si può preparare (con un destinatario ammesso). */
  blockers: ProposalEmailBlocker[];
  /** Destinatario indicato, se ammesso; null se non indicato o non ammesso (in quel caso c'è il blocco). */
  to: string | null;
  /**
   * Il PDF che verrebbe allegato (nome, dimensione, impronta), null se la versione non si compone o il PDF non si genera
   * (allora tra i blocchi ci sono `PDF_UNSUPPORTED_CHARACTER` o `PDF_TOO_LARGE`). I byte: `POST /outbound-emails/proposal-preview/pdf`.
   */
  attachment: Omit<OutboundEmailAttachmentResponse, 'contentType'> | null;
}

export interface PaymentReminderRecipient {
  address: string;
  source: 'client' | 'primary_contact';
  contactId: string | null;
}

/**
 * Quanto la banca copre le scadenze di un cliente, la peggiore tra le sue rate (copia di `DueCoverage` di core): su tutti
 * i conti attivi, dal giorno della scadenza in poi e senza buchi. Dice solo che cosa si può vedere, non se ha pagato.
 */
export interface ReminderBankCoverage {
  /** `not_covered`: su almeno un conto manca il giorno della scadenza o quello dopo. */
  state: 'no_account' | 'not_covered' | 'covered_until';
  dueDate: string | null;
  /** Solo con `covered_until`: ultimo giorno che si vede su tutti i conti. */
  coveredUntil: string | null;
  /** `coveredUntil` è lontano più della soglia degli estratti vecchi. */
  stale: boolean;
}

export interface PaymentReminderCandidate {
  clientId: string;
  clientName: string;
  /** Totale delle rate valide scadute di fatture emesse in euro (note di credito escluse), decimale esatto. */
  overdueTotal: string;
  currency: 'EUR';
  invoiceCount: number;
  installmentCount: number;
  oldestDueDate: string;
  maxDaysOverdue: number;
  recipient: PaymentReminderRecipient | null;
  /** Si può preparare adesso. */
  remindable: boolean;
  /** Perché no: nessun indirizzo, oppure un sollecito già in attesa di consenso. */
  notRemindableReason: 'NO_ADDRESS' | 'PENDING_REMINDER' | null;
  pendingReminder: { id: string; approvalId: string; createdAt: string } | null;
  /** Ultimo sollecito inviato (stato `sent`/`sent_manual`), con la data dell'invio registrato. */
  lastSentReminder: { id: string; sentAt: string } | null;
  /** Vero se l'ultimo invio è entro `PAYMENT_REMINDER_RECENT_DAYS`. */
  sentRecently: boolean;
  bankCoverage: ReminderBankCoverage;
  /** Proposte di abbinamento non ancora confermate che riguardano le sue rate, le stesse della riconciliazione. */
  possiblePayments: number;
}

/** Un sollecito inviato da meno di questi giorni si segnala nell'elenco (non blocca). */
export const PAYMENT_REMINDER_RECENT_DAYS = 14;

export interface SendPermission {
  origin: OutboundEmailOrigin;
  agentKey: string;
  /** Vero se il Governor chiederebbe il consenso (capability presente): senza, l'email non nasce. */
  allowed: boolean;
  ruleCode: string;
  reason: string;
}

export interface PaymentReminderCandidatesResponse {
  /** Oggi a Roma. */
  today: string;
  items: PaymentReminderCandidate[];
  /** `PAYMENTS_NOT_RECORDED` come nel cruscotto: i solleciti si possono preparare, ma la scelta è del proprietario. */
  dataQuality: FinanceDataQuality[];
  /** Versione del modello in uso (l'ultima confermata), null se nessuna: i solleciti non si possono preparare. */
  templateVersion: number | null;
  permission: SendPermission;
  /**
   * Rate scadute escluse dai solleciti, solo contate: in altre valute, oppure di documenti non più presenti in Fatture
   * in Cloud (il cruscotto li conta; un sollecito no, finché il documento non torna). `matchedAtBankInstallments`: quelle
   * che si solleciterebbero ma hanno un abbinamento bancario confermato, anche parziale.
   */
  excluded: { otherCurrencyInstallments: number; missingDocumentInstallments: number; matchedAtBankInstallments: number };
  /** La ricerca delle proposte si è fermata al tetto: `possiblePayments` a zero non vuol dire che non ce ne siano. */
  possiblePaymentsIncomplete: boolean;
  /**
   * Candidati senza nessun indirizzo, dallo scaduto più alto, e quando Fatture in Cloud ha dato per l'ultima volta l'elenco
   * intero dei clienti con i loro indirizzi: null ⇒ mai letto, quindi non si sa se lì ci sono.
   */
  withoutAddress: { count: number; clientEmailsReadAt: string | null; clients: ClientWithoutAddress[] };
}

/** Cliente con rate scadute a cui non si può scrivere: com'è il campo in Fatture in Cloud e tra che cosa scegliere. */
export interface ClientWithoutAddress extends FicEmailReadingResponse {
  clientId: string;
  clientName: string;
  overdueTotal: string;
  currency: string;
}

export interface PaymentReminderPreviewResponse {
  clientId: string;
  clientName: string;
  recipient: PaymentReminderRecipient | null;
  subject: string;
  body: string;
  items: Omit<OutboundReminderItemResponse, 'position'>[];
  totalAmount: string;
  /** Versione usata; null se è il modello predefinito non ancora salvato. */
  templateVersion: number | null;
  /** Vero se è il modello in uso (confermato): falso ⇒ anteprima di una versione non confermata, non preparabile. */
  templateConfirmed: boolean;
}

export const PAYMENT_REMINDER_OUTCOMES = [
  'created',
  'pending_exists',
  'nothing_overdue',
  'no_address',
  'denied',
  'content_invalid',
  'not_found',
] as const;
export type PaymentReminderOutcome = (typeof PAYMENT_REMINDER_OUTCOMES)[number];

export interface PaymentReminderPrepareResponse {
  results: Array<{
    clientId: string;
    outcome: PaymentReminderOutcome;
    message: string;
    /** Regola del Governor, se negato. */
    ruleCode: string | null;
    email: OutboundEmailResponse | null;
  }>;
}

export interface ReminderTemplateVersionResponse {
  version: number;
  subject: string;
  body: string;
  createdAt: string;
  createdBy: string;
  confirmedAt: string | null;
  confirmedBy: string | null;
}

export interface ReminderTemplateResponse {
  kind: 'payment_reminder';
  fields: Array<{ name: string; placeholder: string; description: string; multilineOnly: boolean }>;
  /** Ultima versione salvata (null se nessuna). */
  latest: ReminderTemplateVersionResponse | null;
  /** Versione in uso dai solleciti: l'ultima confermata (null se nessuna). */
  inUse: ReminderTemplateVersionResponse | null;
  /** Modello predefinito proposto (non salvato finché non lo confermi o lo modifichi). */
  proposedDefault: { subject: string; body: string };
}

export interface MailSendConnectionResponse {
  resource: string;
  operationType: string;
  /**
   * Il worker ha il collegamento di invio? Ricavato da ciò che ha registrato: `no` se l'ultima email approvata è
   * finita «fornitore non registrato», `yes` se dopo un invio è stato tentato, `unknown` finché nessuna email approvata
   * ha raggiunto il worker. L'API non conosce le credenziali.
   */
  configured: 'yes' | 'no' | 'unknown';
  configuredAt: string | null;
  senders: SendPermission[];
}

// ---------------------------------------------------------------------------------------------------------------
// Utilità condivise
// ---------------------------------------------------------------------------------------------------------------

/** Identificativo dell'azione logica di una email: uno per email, mai riusato. */
export const outboundLogicalActionId = (emailId: string): string => `mail:send:${emailId}`;

/**
 * Risultato di un invio (`mail.message.send`) letto dal registro, in entrambe le forme scritte:
 * - dal 16/11/2026: `{ gmailId, threadId, labelIds, marker, assignedMessageId }`;
 * - prima: `{ messageId, gmailId, threadId, labelIds }`, dove `messageId` è l'identificativo **proposto** da Iconweave OS
 *   nel messaggio, che Gmail sostituisce con il proprio (osservato sulla prima email vera): non è quello del messaggio.
 *   Queste righe non si riscrivono; la chiave si legge come `legacyRequestedMessageId`.
 */
export interface OutboundSendResult {
  /** Id del messaggio presso Gmail. */
  gmailId: string | null;
  threadId: string | null;
  /** Contrassegno dell'intestazione `X-Iconweave-Action` (solo nella forma nuova). */
  marker: string | null;
  /** Message-ID assegnato da Gmail, se letto dalla verifica di un esito incerto. */
  assignedMessageId: string | null;
  /** Forma vecchia: identificativo proposto da noi e sostituito da Gmail. */
  legacyRequestedMessageId: string | null;
  format: 'current' | 'legacy';
}

const text = (value: unknown, max = 300): string | null => (typeof value === 'string' && value !== '' ? value.slice(0, max) : null);

/** Lettura del risultato di un invio dal registro; null se non è un oggetto con l'id di Gmail o un identificativo. */
export function readOutboundSendResult(value: unknown): OutboundSendResult | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const gmailId = text(v.gmailId, 64);
  const legacy = text(v.messageId);
  if (gmailId === null && legacy === null) return null;
  return {
    gmailId,
    threadId: text(v.threadId, 64),
    marker: text(v.marker, 64),
    assignedMessageId: text(v.assignedMessageId),
    legacyRequestedMessageId: legacy,
    format: legacy !== null ? 'legacy' : 'current',
  };
}
