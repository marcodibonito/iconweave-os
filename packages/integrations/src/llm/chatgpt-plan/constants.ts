import { CHATGPT_PLAN_BASE_URL } from '@iconweave/core';

// Costanti del flusso ufficiale di OpenAI «Sign in with ChatGPT» per app open source o ospitate in locale (uso del piano
// ChatGPT, registrazione dinamica). Fonti: developers.openai.com/siwc/token-sharing-open-source e le sue pagine
// «Sign in», «Accounts and sessions», «Models and inference», «Token reference», «Errors and recovery», «Preview
// limitations», più i metadati pubblicati in https://auth.openai.com/.well-known/openid-configuration (issuer,
// jwks_uri, endpoint, algoritmo RS256). Nessun identificativo client di altre app (Codex o altre): alla prima
// registrazione si usa `dynamic_agent_client`, poi solo il client rilasciato a noi. Mai gli endpoint `backend-api`.

export const CHATGPT_ISSUER = 'https://auth.openai.com';
export const CHATGPT_AUTHORIZE_URL = 'https://auth.openai.com/api/accounts/authorize';
export const CHATGPT_TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token';
/** `jwks_uri` dei metadati OpenID pubblicati. */
export const CHATGPT_JWKS_URL = 'https://auth.openai.com/.well-known/jwks.json';
/** `id_token_signing_alg_values_supported` dei metadati pubblicati: solo RS256. */
export const CHATGPT_ID_TOKEN_ALGORITHMS = ['RS256'] as const;

/** Client della prima registrazione dinamica: non si salva mai. */
export const CHATGPT_DYNAMIC_CLIENT_ID = 'dynamic_agent_client';
/** Nome mostrato alla prima registrazione (`agent_name_hint`): metadato di presentazione, non un'identità. */
export const CHATGPT_AGENT_NAME = 'Iconweave OS';
/** Permesso che autorizza l'uso del piano: si legge SOLO dagli scope concessi, mai dal token d'identità. */
export const CHATGPT_PLAN_SCOPE = 'chatgpt.tokens.use.direct';
export const CHATGPT_SCOPES = ['openid', 'profile', 'email', 'offline_access', 'resource.invoke', CHATGPT_PLAN_SCOPE] as const;
/** `resource` della richiesta e dello scambio: l'API pubblica di OpenAI. */
export const CHATGPT_RESOURCE = CHATGPT_PLAN_BASE_URL;
/** Percorso del ritorno su 127.0.0.1 (mai `localhost`): resta uguale, cambia solo la porta. */
export const CHATGPT_CALLBACK_PATH = '/auth/callback';

/** Rinnovo quando mancano meno di 5 minuti alla scadenza del token d'accesso (che dura un'ora). */
export const CHATGPT_REFRESH_MARGIN_MS = 5 * 60_000;
/** Tetto di una richiesta al servizio dei token. */
export const CHATGPT_TOKEN_TIMEOUT_MS = 30_000;

/** Percorso predefinito del file delle credenziali, fuori dal repository. */
export const CHATGPT_DEFAULT_CREDENTIALS_FILE = '~/.config/iconweave/chatgpt-credentials.json';

/**
 * Errori del rinnovo che rendono inutilizzabile il token di aggiornamento («Errors and recovery», «Refresh errors»):
 * si cancellano i token e si ripete l'accesso con il client già rilasciato.
 */
export const CHATGPT_TERMINAL_REFRESH_ERRORS = [
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
] as const;
