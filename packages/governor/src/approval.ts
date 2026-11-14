import type { RiskLevel } from '@iconweave/core';

// Regole pure del consenso del proprietario (baseline v3.2, sezione 12; regola 3 di CLAUDE.md): stati, transizioni,
// durata del consenso e controllo di un consenso contro un'azione. Nessun framework, database, rete o LLM.

/**
 * Stati del consenso:
 * - `PENDING`: richiesta con payload e hash fissati, in attesa del proprietario (non scade);
 * - `APPROVED`: consenso dato, vale `APPROVAL_TTL_HOURS` ore dall'approvazione;
 * - `REJECTED`: rifiuto motivato;
 * - `EXPIRED`: consenso non usato entro la scadenza;
 * - `REVOKED`: consenso ritirato prima dell'effetto, con motivo;
 * - `CONSUMED`: usato da una sola prenotazione nel ledger.
 */
export const APPROVAL_STATUSES = Object.freeze(['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'REVOKED', 'CONSUMED'] as const);
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/** Transizioni ammesse, e nessun'altra. Gli stati senza uscite sono finali e non si riusano mai. */
export const APPROVAL_TRANSITIONS: Readonly<Record<ApprovalStatus, readonly ApprovalStatus[]>> = Object.freeze({
  PENDING: Object.freeze(['APPROVED', 'REJECTED'] as const),
  APPROVED: Object.freeze(['CONSUMED', 'EXPIRED', 'REVOKED'] as const),
  REJECTED: Object.freeze([] as const),
  EXPIRED: Object.freeze([] as const),
  REVOKED: Object.freeze([] as const),
  CONSUMED: Object.freeze([] as const),
});

export const isApprovalStatus = (value: unknown): value is ApprovalStatus =>
  typeof value === 'string' && (APPROVAL_STATUSES as readonly string[]).includes(value);

export const canTransitionApproval = (from: ApprovalStatus, to: ApprovalStatus): boolean =>
  APPROVAL_TRANSITIONS[from].includes(to);

export const isFinalApprovalStatus = (status: ApprovalStatus): boolean => APPROVAL_TRANSITIONS[status].length === 0;

/** Durata del consenso dato (regola 3): 48 ore dall'approvazione. Unico punto in cui si fissa nel codice. */
export const APPROVAL_TTL_HOURS = 48;
export const APPROVAL_TTL_MS = APPROVAL_TTL_HOURS * 3_600_000;

/** Scadenza di un consenso dato in quell'istante. */
export const approvalExpiresAt = (approvedAt: Date): Date => new Date(approvedAt.getTime() + APPROVAL_TTL_MS);

/**
 * Vero se il consenso non autorizza più per il tempo trascorso: approvato (o consumato) con la scadenza raggiunta,
 * anche se nessuno l'ha ancora segnato `EXPIRED`.
 */
export const approvalTimeExpired = (approval: { expiresAt: string | null }, now: Date): boolean =>
  approval.expiresAt === null || Date.parse(approval.expiresAt) <= now.getTime();

/** Il consenso come lo vede il Governor: letto dal database dal Tool Gateway, mai dall'azione. */
export interface ApprovalSnapshot {
  id: string;
  organizationId: string;
  logicalActionId: string;
  agentKey: string;
  operationType: string;
  payloadHash: string;
  riskLevel: RiskLevel;
  status: ApprovalStatus;
  /** Scadenza (istante ISO) del consenso dato; null finché è in attesa o se è stato rifiutato. */
  expiresAt: string | null;
  /** Riga del ledger prenotata con il consumo (solo `CONSUMED`). */
  consumedLedgerId: string | null;
}

/** Motivi per cui un consenso non autorizza l'azione. */
export const APPROVAL_CHECK_CODES = [
  'APPROVAL_NOT_FOUND',
  'APPROVAL_ACTION_MISMATCH',
  'APPROVAL_HASH_MISMATCH',
  'APPROVAL_PENDING',
  'APPROVAL_REJECTED',
  'APPROVAL_REVOKED',
  'APPROVAL_EXPIRED',
  'APPROVAL_CONSUMED',
] as const;
export type ApprovalCheckCode = (typeof APPROVAL_CHECK_CODES)[number];

export interface ApprovalCheckInput {
  /** Il consenso caricato con l'identificativo indicato nell'azione, nell'azienda del contesto; null se non esiste. */
  approval: ApprovalSnapshot | null;
  approvalId: string;
  organizationId: string;
  logicalActionId: string;
  agentKey: string;
  operationType: string;
  payloadHash: string;
  level: RiskLevel;
  /**
   * Prenotazione già esistente nel ledger per questa azione logica, se c'è. Un consenso consumato vale solo per la
   * prenotazione che l'ha consumato (riconsegna dello stesso lavoro, reclamo): mai per un'altra.
   */
  ledgerId: string | null;
  now: Date;
}

export type ApprovalCheck =
  | { ok: true; /** Vero se il consenso è già stato consumato da questa stessa prenotazione. */ alreadyConsumed: boolean }
  | { ok: false; code: ApprovalCheckCode; reason: string };

const fail = (code: ApprovalCheckCode, reason: string): ApprovalCheck => ({ ok: false, code, reason });

/**
 * Controllo di un consenso contro un'azione: stessa azienda, stesso identificativo, stessa azione logica, stesso
 * agente, stessa operazione, stesso livello (L2), stesso hash del payload; poi stato e scadenza. Ordine dei controlli:
 * esistenza → corrispondenza dell'azione → hash → stato → scadenza.
 */
export function checkApproval(input: ApprovalCheckInput): ApprovalCheck {
  const { approval } = input;
  if (!approval || approval.id !== input.approvalId || approval.organizationId !== input.organizationId) {
    return fail('APPROVAL_NOT_FOUND', 'Consenso inesistente in questa azienda.');
  }
  if (
    approval.logicalActionId !== input.logicalActionId ||
    approval.agentKey !== input.agentKey ||
    approval.operationType !== input.operationType ||
    approval.riskLevel !== 'L2' ||
    input.level !== 'L2'
  ) {
    return fail('APPROVAL_ACTION_MISMATCH', "Il consenso riguarda un'altra azione (azione logica, agente, operazione o livello).");
  }
  if (approval.payloadHash !== input.payloadHash) {
    return fail('APPROVAL_HASH_MISMATCH', 'Il payload è cambiato dopo la richiesta: serve una nuova azione logica e un nuovo consenso.');
  }
  switch (approval.status) {
    case 'PENDING':
      return fail('APPROVAL_PENDING', 'Il proprietario non ha ancora deciso.');
    case 'REJECTED':
      return fail('APPROVAL_REJECTED', 'Il proprietario ha rifiutato questa azione.');
    case 'REVOKED':
      return fail('APPROVAL_REVOKED', 'Il proprietario ha revocato il consenso.');
    case 'EXPIRED':
      return fail('APPROVAL_EXPIRED', 'Consenso scaduto.');
    case 'CONSUMED':
      if (input.ledgerId === null || approval.consumedLedgerId !== input.ledgerId) {
        return fail('APPROVAL_CONSUMED', "Consenso già usato da un'altra prenotazione: non si riusa.");
      }
      break;
    case 'APPROVED':
      break;
  }
  if (approvalTimeExpired(approval, input.now)) {
    return fail('APPROVAL_EXPIRED', `Consenso oltre la scadenza di ${APPROVAL_TTL_HOURS} ore.`);
  }
  return { ok: true, alreadyConsumed: approval.status === 'CONSUMED' };
}
