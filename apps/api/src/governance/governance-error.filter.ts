import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import { GovernanceError, type GovernanceErrorCode, PolicyChangeError } from '@iconweave/integrations';
import type { DatabaseResponder } from '../common/database-responder.js';

interface JsonResponse {
  status(code: number): { json(body: unknown): unknown };
}

const statusByCode: Partial<Record<GovernanceErrorCode, number>> = {
  POLICY_VERSION_CONFLICT: 409,
  EMERGENCY_STOP_ALREADY_ACTIVE: 409,
  EMERGENCY_STOP_NOT_ACTIVE: 409,
  POLICY_LOOSENING_FORBIDDEN: 403,
  CAPABILITY_NOT_FOUND: 404,
  DELEGATION_NOT_FOUND: 404,
  DELEGATION_EXISTS: 409,
  LEDGER_NOT_FOUND: 404,
  AUDIT_WRITE_FAILED: 500,
  PROVIDER_NOT_REGISTERED: 500,
  PROVIDER_INVALID: 500,
  CONFIG_INVALID: 500,
  APPROVAL_NOT_FOUND: 404,
  APPROVAL_VERSION_CONFLICT: 409,
  APPROVAL_HASH_MISMATCH: 409,
  APPROVAL_STATE_CONFLICT: 409,
  APPROVAL_NOT_REQUEUEABLE: 409,
  APPROVAL_NOT_PRESENTED: 409,
  APPROVAL_ALREADY_PRESENTED: 409,
  APPROVAL_REASON_REQUIRED: 422,
  RECONCILIATION_NOT_UNCERTAIN: 409,
  RECONCILIATION_VERIFICATION_REQUIRED: 409,
  RECONCILIATION_VERIFICATION_PENDING: 409,
  RECONCILIATION_EVIDENCE_INVALID: 400,
};

/**
 * Errori del governo delle azioni ⇒ risposta con codice e messaggio in italiano.
 * Conflitto di versione 409, dati incoerenti con le regole della policy 422; database non raggiungibile 503.
 */
@Catch(GovernanceError)
export class GovernanceErrorFilter implements ExceptionFilter {
  constructor(private readonly database: DatabaseResponder) {}

  catch(error: GovernanceError, host: ArgumentsHost): void {
    // Un errore del governo che nasce dal database non raggiungibile (per esempio l'audit non scritto) ⇒ 503.
    if (this.database.handleUnavailable(error, host)) return;
    const status = statusByCode[error.code] ?? 422;
    const missingGates = error instanceof PolicyChangeError && error.missingGates.length > 0 ? { missingGates: [...error.missingGates] } : {};
    host
      .switchToHttp()
      .getResponse<JsonResponse>()
      .status(status)
      .json({ statusCode: status, code: error.code, message: error.message, ...missingGates });
  }
}
