/** Errori di dominio dell'accesso del proprietario. Il codice decide la risposta HTTP. */
export type AuthErrorCode =
  | 'AUTH_NOT_CONFIGURED'
  | 'AUTH_DENIED'
  | 'AUTH_SESSION_REQUIRED'
  | 'AUTH_CODE_INVALID'
  | 'AUTH_TOO_MANY_FAILURES';

const messages: Record<AuthErrorCode, { status: number; message: string }> = {
  AUTH_NOT_CONFIGURED: { status: 503, message: 'Accesso non disponibile: configurazione del proprietario incompleta.' },
  AUTH_DENIED: { status: 401, message: 'Accesso negato.' },
  AUTH_SESSION_REQUIRED: { status: 401, message: 'Sessione assente o scaduta: accedi di nuovo.' },
  AUTH_CODE_INVALID: { status: 401, message: 'Codice non valido.' },
  AUTH_TOO_MANY_FAILURES: { status: 429, message: 'Troppi tentativi falliti: accesso sospeso, riprova tra qualche minuto.' },
};

export class AuthError extends Error {
  readonly status: number;

  constructor(readonly code: AuthErrorCode) {
    super(messages[code].message);
    this.name = 'AuthError';
    this.status = messages[code].status;
  }
}
