import type { PolicyErrorCode } from '@iconweave/governor';

/** Errori del Tool Gateway e dei servizi di governo. Il codice decide la risposta (HTTP o del worker). */
export type GovernanceErrorCode =
  | PolicyErrorCode
  | 'AUDIT_WRITE_FAILED'
  | 'ORGANIZATION_INVALID'
  | 'PROVIDER_NOT_REGISTERED'
  | 'PROVIDER_INVALID'
  | 'CONFIG_INVALID'
  | 'LEDGER_NOT_FOUND'
  | 'EMERGENCY_STOP_REASON_REQUIRED'
  | 'EMERGENCY_STOP_ALREADY_ACTIVE'
  | 'EMERGENCY_STOP_NOT_ACTIVE';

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
