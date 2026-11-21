import { z } from 'zod';
import { idSchema, listQueryShape, optionalField, requiredText } from './common.js';
import type { AuditEventResponse, DecisionOutcome, LedgerEntryResponse, LedgerStatus } from './governance.js';
import type { OutboundMailAttachmentRef } from './outbound-emails.js';

// ---------------------------------------------------------------------------------------------------------------
// Motore delle approvazioni: il consenso del proprietario su un'azione L2, sul payload esatto (hash), una sola volta,
// valido 48 ore dall'approvazione. La richiesta la crea il Tool Gateway; decide solo il proprietario dalla sessione
// della dashboard. L'azienda e l'autore vengono sempre dalla sessione, mai dal corpo della richiesta.
// ---------------------------------------------------------------------------------------------------------------

/** Stati del consenso (copia di `APPROVAL_STATUSES` di `@iconweave/governor`, controllata da una prova). */
export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'REVOKED', 'CONSUMED'] as const;
export type ApprovalStatusValue = (typeof APPROVAL_STATUSES)[number];

/**
 * Come una richiesta è arrivata davanti al proprietario (tetto giornaliero, regola 6): entro il tetto del giorno,
 * urgente (fuori dal tetto), guardata prima del suo turno dal proprietario. Copia di `APPROVAL_PRESENTATIONS` di
 * `@iconweave/governor`, controllata da una prova.
 */
export const APPROVAL_PRESENTATIONS = ['cap', 'urgent', 'owner_early'] as const;
export type ApprovalPresentationValue = (typeof APPROVAL_PRESENTATIONS)[number];

/** Filtro dell'elenco: richieste in coda (in attesa, non ancora presentate) o presentate. */
export const APPROVAL_PRESENTATION_STATES = ['queued', 'presented'] as const;
export type ApprovalPresentationState = (typeof APPROVAL_PRESENTATION_STATES)[number];

/** Tetto proposto (copia di `PROPOSED_DAILY_DECISION_CAP` del Governor, controllata da una prova). */
export const PROPOSED_DAILY_DECISION_CAP = 5;

const payloadHashSchema = z.string().trim().toLowerCase().regex(/^[0-9a-f]{64}$/, 'Impronta del payload non valida');
const versionSchema = z.number().int('Versione non valida').min(1, 'Versione non valida');

export const approvalListQuerySchema = z.strictObject({
  limit: listQueryShape.limit,
  offset: listQueryShape.offset,
  status: z.enum(APPROVAL_STATUSES, 'Stato non valido').optional(),
  /**
   * In coda o presentate. Le richieste in coda si elencano in ordine di arrivo (quello in cui saranno presentate),
   * tutte le altre dalla più recente.
   */
  presentationState: z.enum(APPROVAL_PRESENTATION_STATES, 'Stato di presentazione non valido: queued o presented').optional(),
});
export type ApprovalListQuery = z.output<typeof approvalListQuerySchema>;

/**
 * Decisione del proprietario con compare-and-set: `expectedPayloadHash` è l'impronta del payload che ha letto,
 * `expectedVersion` la versione della richiesta. Impronta o versione diverse ⇒ 409. Il rifiuto richiede il motivo.
 */
export const approvalDecisionSchema = z.discriminatedUnion(
  'decision',
  [
    z.strictObject({
      decision: z.literal('approve'),
      expectedPayloadHash: payloadHashSchema,
      expectedVersion: versionSchema,
      reason: optionalField(z.string().max(1000, 'Al massimo 1000 caratteri')),
    }),
    z.strictObject({
      decision: z.literal('reject'),
      expectedPayloadHash: payloadHashSchema,
      expectedVersion: versionSchema,
      reason: requiredText(1000),
    }),
  ],
  { error: 'Decisione non valida: approve o reject' },
);
export type ApprovalDecisionRequest = z.output<typeof approvalDecisionSchema>;
export type ApprovalDecisionInput = z.input<typeof approvalDecisionSchema>;

/** Revoca di un consenso dato e non ancora usato: con motivo, sulla versione letta. */
export const approvalRevokeSchema = z.strictObject({ expectedVersion: versionSchema, reason: requiredText(1000) });
export type ApprovalRevokeRequest = z.output<typeof approvalRevokeSchema>;
export type ApprovalRevokeInput = z.input<typeof approvalRevokeSchema>;

/**
 * Rilancio dell'esecuzione di un consenso dato, non scaduto e non usato, sulla versione letta. Non è una nuova
 * approvazione e non cambia il consenso (stato, versione, scadenza): riaccoda lo stesso lavoro e il Governor rivaluta.
 */
export const approvalRequeueSchema = z.strictObject({ expectedVersion: versionSchema });
export type ApprovalRequeueRequest = z.output<typeof approvalRequeueSchema>;
export type ApprovalRequeueInput = z.input<typeof approvalRequeueSchema>;

/**
 * «Guarda adesso»: il proprietario presenta subito una richiesta in coda, oltre il tetto del giorno e senza consumarlo,
 * sulla versione letta. Non decide nulla: dopo, approvare o rifiutare resta una scelta a parte.
 */
export const approvalPresentSchema = z.strictObject({ expectedVersion: versionSchema });
export type ApprovalPresentRequest = z.output<typeof approvalPresentSchema>;
export type ApprovalPresentInput = z.input<typeof approvalPresentSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Risposte
// ---------------------------------------------------------------------------------------------------------------

export interface ApprovalResponse {
  id: string;
  status: ApprovalStatusValue;
  /** Vero se il consenso è APPROVED ma oltre la scadenza: non autorizza più, anche se non è ancora segnato EXPIRED. */
  expiredByTime: boolean;
  version: number;
  logicalActionId: string;
  idempotencyKey: string;
  operationType: string;
  provider: string;
  agentKey: string;
  taskId: string | null;
  riskLevel: 'L2';
  payloadHash: string;
  /** Versione della policy con cui il Governor ha chiesto il consenso. */
  policyVersion: number;
  /** Costo massimo dichiarato dall'agente, in centesimi di euro. */
  maxCostCents: number;
  resource: string | null;
  recipients: string[];
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  expiresAt: string | null;
  revokedBy: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
  consumedAt: string | null;
  expiredAt: string | null;
  /** Riga del ledger prenotata con il consumo, se c'è. */
  ledgerId: string | null;
  /** Stato della riga del ledger collegata (null se il consenso non è stato usato). */
  ledgerStatus: LedgerStatus | null;
  /**
   * Ultima valutazione del Governor dopo l'ultima approvazione, letta dall'audit (null se l'azione non è ancora stata
   * rivalutata). `providerNotRegistered`: consentita ma senza fornitore nel worker, quindi senza prenotazione.
   */
  lastEvaluation: ApprovalEvaluation | null;
  /** Ultimo rilancio dell'esecuzione chiesto dal proprietario (null se mai chiesto). */
  lastRequeuedAt: string | null;
  /** Quando è arrivata davanti al proprietario; null = in coda per il tetto giornaliero (si decide solo dopo). */
  presentedAt: string | null;
  presentation: ApprovalPresentationValue | null;
  /** Solo in coda: posizione da 1 in ordine di arrivo. Calcolata alla lettura, mai salvata. */
  queuePosition: number | null;
  /**
   * Solo in coda: giorno previsto di presentazione (`AAAA-MM-GG`, fuso Europe/Rome) dal tetto in uso e dalla
   * posizione. Una stima, calcolata alla lettura: cambia se cambia il tetto.
   */
  expectedPresentationDay: string | null;
}

export interface ApprovalEvaluation {
  outcome: DecisionOutcome;
  ruleCode: string | null;
  at: string;
  providerNotRegistered: boolean;
  /**
   * Consentita dal Governor ma fermata da un controllo del dominio prima della prenotazione (per esempio il destinatario
   * di una email non più in anagrafica): codice e motivo registrati dal Gateway. Il consenso non è stato consumato.
   * Assente o null se non è successo.
   */
  blockedBy?: { code: string; reason: string } | null;
}

export interface ApprovalDetailResponse extends ApprovalResponse {
  /** Il payload esatto su cui si decide (lo copre `payloadHash`). */
  payload: Record<string, unknown>;
  /** Eventi d'audit collegati al consenso, dal più vecchio: richiesta, decisioni del Governor, decisione, consumo… */
  history: AuditEventResponse[];
  /** La riga del ledger collegata, se il consenso è stato consumato. */
  ledger: LedgerEntryResponse | null;
  /**
   * Allegati dichiarati nel payload (oggi solo il PDF di un'email d'offerta: nome, tipo, dimensione, impronta); lista
   * vuota altrimenti. I byte si scaricano da `GET /outbound-emails/{id}/attachment`.
   */
  attachments: OutboundMailAttachmentRef[];
}

export interface ApprovalSummaryResponse {
  /** Richieste presentate e in attesa della decisione del proprietario (quelle in coda sono in `queued`). */
  pending: number;
  /** Richieste in attesa ma ancora in coda per il tetto giornaliero: non si decidono finché non sono presentate. */
  queued: number;
  /** Oggi nel fuso Europe/Rome (`AAAA-MM-GG`). */
  today: string;
  /** Richieste presentate oggi entro il tetto. */
  presentedToday: number;
  /** Richieste presentate oggi fuori dal tetto: urgenti o guardate prima dal proprietario. */
  presentedTodayOutsideCap: number;
  /** Tetto giornaliero in uso. */
  dailyCap: number;
  /** Vero se la policy non indica il tetto: vale il valore proposto, non approvato. */
  capIsProposed: boolean;
  /** Consensi dati, non ancora usati e non oltre la scadenza. */
  approvedUsable: number;
  /** Conteggi per stato registrato. */
  byStatus: Record<ApprovalStatusValue, number>;
}

// ---------------------------------------------------------------------------------------------------------------
// Coda dei lavori (pg-boss), condivisa tra API e worker
// ---------------------------------------------------------------------------------------------------------------

/** Esecuzione di un'azione approvata: accodata nella stessa transazione dell'approvazione. */
export const APPROVAL_EXECUTION_QUEUE = 'approval-execution';
/** Pianificazione periodica che segna scaduti i consensi oltre il termine. */
export const APPROVAL_EXPIRY_QUEUE = 'approval-expiry';
export const APPROVAL_EXPIRY_SCHEDULE = '*/10 * * * *';
export const APPROVAL_QUEUE_OPTIONS = { retryLimit: 3, retryDelay: 60, expireInSeconds: 900 } as const;

/** Dati del lavoro: solo identificativi. Il worker ricostruisce l'azione dalla richiesta salvata. */
export const approvalExecutionJobSchema = z.strictObject({ organizationId: idSchema, approvalId: idSchema });
export type ApprovalExecutionJob = z.output<typeof approvalExecutionJobSchema>;
