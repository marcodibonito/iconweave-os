import type { PolicyErrorCode } from '@iconweave/governor';

/** Errori del Tool Gateway e dei servizi di governo. Il codice decide la risposta (HTTP o del worker). */
export type GovernanceErrorCode =
  | PolicyErrorCode
  | 'AUDIT_WRITE_FAILED'
  | 'ORGANIZATION_INVALID'
  | 'PROVIDER_NOT_REGISTERED'
  | 'PROVIDER_INVALID'
  | 'CONFIG_INVALID'
  | 'PROPOSAL_INVALID'
  | 'LEDGER_NOT_FOUND'
  | 'EMERGENCY_STOP_REASON_REQUIRED'
  | 'EMERGENCY_STOP_ALREADY_ACTIVE'
  | 'EMERGENCY_STOP_NOT_ACTIVE'
  | 'APPROVAL_NOT_FOUND'
  | 'APPROVAL_VERSION_CONFLICT'
  | 'APPROVAL_HASH_MISMATCH'
  | 'APPROVAL_STATE_CONFLICT'
  | 'APPROVAL_NOT_REQUEUEABLE'
  | 'APPROVAL_NOT_PRESENTED'
  | 'APPROVAL_ALREADY_PRESENTED'
  | 'APPROVAL_REASON_REQUIRED'
  | 'RECONCILIATION_NOT_UNCERTAIN'
  | 'RECONCILIATION_VERIFICATION_REQUIRED'
  | 'RECONCILIATION_VERIFICATION_PENDING'
  | 'RECONCILIATION_EVIDENCE_INVALID';

export class GovernanceError extends Error {
  constructor(
    readonly code: GovernanceErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'GovernanceError';
  }
}

/** Scrittura dell'audit fallita: nessuna decisione si perde in silenzio, l'operazione si ferma. */
export class AuditWriteError extends GovernanceError {
  constructor(cause: unknown) {
    super('AUDIT_WRITE_FAILED', "Registrazione nell'audit non riuscita: operazione fermata.", { cause });
    this.name = 'AuditWriteError';
  }
}
