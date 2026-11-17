import { AWS_REGION_PATTERN, checkLocalModelBaseUrl, MODEL_ROUTES, type ModelEndpoint, type ModelRoute } from '@iconweave/core';
import { declareModelProviderStatus, type Database, schema } from '@iconweave/database';
import {
  AnthropicProvider,
  CREDENTIALS_FAILURE_TEXT,
  ChatGptPlanProvider,
  ChatGptSession,
  type ChatGptSessionState,
  chatGptRemoteJwks,
  chatGptSessionStateOf,
  checkCredentialsPath,
  displayPath,
  type JWTVerifyGetKey,
  type LLMProvider,
  OpenAICompatibleProvider,
  readCredentialsFile,
} from '@iconweave/integrations';

// Strade verso i modelli, lette solo dal worker (file `.env` della radice). Oggi nessun lavoro chiama un modello: il
// worker registra gli adattatori nella porta d'ingresso e dichiara per azienda quali strade sono configurate.
// - `ANTHROPIC_API_KEY`: API diretta di Anthropic (`anthropic_api`). Assente ⇒ strada non configurata.
// - `AWS_REGION`: Claude in Amazon Bedrock (`anthropic_bedrock`). Assente o malformata ⇒ strada non configurata.
//   Le credenziali seguono la catena standard di AWS (`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`/`AWS_SESSION_TOKEN`,
//   `AWS_PROFILE`, ruolo dell'istanza; oppure `AWS_BEARER_TOKEN_BEDROCK`) e le legge solo l'SDK. La regione
//   dell'endpoint di ogni chiamata è quella della voce del catalogo, non `AWS_REGION`.
// - `OPENAI_API_KEY` (endpoint `global`) e/o `OPENAI_EU_API_KEY` (endpoint `eu`, chiave di un progetto creato con
//   regione Europa): API di OpenAI (`openai`). Una voce `eu` senza la chiave europea non usa mai quella globale: la porta
//   d'ingresso registra PROVIDER_NOT_CONFIGURED. L'abbonamento ChatGPT non è una chiave API.
// - `OPENROUTER_API_KEY`: aggregatore OpenRouter (`openrouter`), per entrambi gli endpoint.
// - `LMSTUDIO_BASE_URL`: server locale di LM Studio (`lmstudio`), ammesso SOLO con schema http/https e host 127.0.0.1,
//   localhost o [::1]; qualunque altro host fa rifiutare la strada (riga di log senza il valore). `LMSTUDIO_API_KEY`
//   facoltativa.
// - `CHATGPT_CREDENTIALS_FILE`: ChatGPT con l'abbonamento del proprietario (`openai_chatgpt`), flusso ufficiale «Sign in
//   with ChatGPT» per app locali. Le credenziali ruotano ogni ora: non stanno nel `.env` né nel database ma nel file
//   indicato (predefinito ~/.config/iconweave/chatgpt-credentials.json), scritto da `pnpm chatgpt:setup`, mai dentro
//   il progetto, cartella 700 e file 600. All'avvio il worker controlla percorso, permessi e contenuto: la strada è
//   registrata solo con un file valido (anche «da riautorizzare»: le chiamate rispondono AUTH senza contattare
//   OpenAI); un file leggibile da altri fa rifiutare la strada. Lo stato (configurata, da riautorizzare, non
//   configurata) si dichiara in `model_provider_status` all'avvio e a ogni cambio osservato dalla sessione.
// I valori non escono mai da qui: né nei log, né nel database, né negli errori.

export interface ModelWorkerConfig {
  /** Chiave dell'API diretta, oppure null. */
  anthropicApiKey: string | null;
  /** Bedrock attivabile (`AWS_REGION` presente e ben formata). */
  bedrock: boolean;
  /** Chiavi di OpenAI per endpoint (quelle presenti). */
  openaiApiKeys: Partial<Record<ModelEndpoint, string>>;
  /** Chiave di OpenRouter, oppure null. */
  openrouterApiKey: string | null;
  /** Indirizzo di LM Studio già controllato (loopback), oppure null. */
  lmstudioBaseUrl: string | null;
  /** Chiave facoltativa di LM Studio, oppure null. */
  lmstudioApiKey: string | null;
  /** `LMSTUDIO_BASE_URL` presente ma rifiutato: il motivo, mai il valore. */
  lmstudioRejected: string | null;
  /** `CHATGPT_CREDENTIALS_FILE` così com'è (null ⇒ percorso predefinito); si controlla con `inspectChatGptRoute`. */
  chatgptCredentialsFile: string | null;
}

const value = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const raw = env[name]?.trim();
  return raw ? raw : null;
};

export function readModelConfig(env: NodeJS.ProcessEnv): ModelWorkerConfig {
  const region = value(env, 'AWS_REGION');
  const openaiApiKeys: Partial<Record<ModelEndpoint, string>> = {};
  const openaiGlobal = value(env, 'OPENAI_API_KEY');
  const openaiEu = value(env, 'OPENAI_EU_API_KEY');
  if (openaiGlobal) openaiApiKeys.global = openaiGlobal;
  if (openaiEu) openaiApiKeys.eu = openaiEu;
  const lmstudioRaw = value(env, 'LMSTUDIO_BASE_URL');
  const lmstudio = lmstudioRaw === null ? null : checkLocalModelBaseUrl(lmstudioRaw);
  return {
    anthropicApiKey: value(env, 'ANTHROPIC_API_KEY'),
    bedrock: region !== null && AWS_REGION_PATTERN.test(region),
    openaiApiKeys,
    openrouterApiKey: value(env, 'OPENROUTER_API_KEY'),
    lmstudioBaseUrl: lmstudio?.ok ? lmstudio.url : null,
    lmstudioApiKey: value(env, 'LMSTUDIO_API_KEY'),
    lmstudioRejected: lmstudio && !lmstudio.ok ? lmstudio.reason : null,
    chatgptCredentialsFile: value(env, 'CHATGPT_CREDENTIALS_FILE'),
  };
}

/** Esito del controllo del file delle credenziali di ChatGPT all'avvio: mai valori. */
export interface ChatGptRouteInspection {
  /** Percorso controllato (fuori dal progetto), oppure null se il percorso è rifiutato. */
  path: string | null;
  state: ChatGptSessionState;
  /** Perché la strada non è utilizzabile, in parole (senza percorso né contenuto); null se configurata. */
  reason: string | null;
}

/**
 * Controlla il file delle credenziali di ChatGPT: percorso fuori dal progetto, permessi (cartella 700, file 600, stesso
 * utente), contenuto valido. File mancante ⇒ non configurata, senza motivo d'allarme.
 */
export async function inspectChatGptRoute(config: ModelWorkerConfig, projectRoot: string): Promise<ChatGptRouteInspection> {
  const checked = await checkCredentialsPath(config.chatgptCredentialsFile, projectRoot);
  if (!checked.ok) return { path: null, state: 'not_configured', reason: `CHATGPT_CREDENTIALS_FILE rifiutato: ${checked.reason}` };
  const read = await readCredentialsFile(checked.path);
  if (!read.ok) return { path: checked.path, state: 'not_configured', reason: read.failure === 'MISSING' ? null : CREDENTIALS_FAILURE_TEXT[read.failure] };
  const state = chatGptSessionStateOf(read.record);
  return {
    path: checked.path,
    state,
    reason:
      state === 'reauthorization_required'
        ? 'da riautorizzare: esegui pnpm chatgpt:setup --riautorizza nel tuo terminale'
        : state === 'not_configured'
          ? 'accesso non ancora completato (esegui pnpm chatgpt:setup)'
          : null,
  };
}

/** Stato dichiarato di una strada: configurata e, per `openai` e `openrouter`, con quali endpoint. */
export interface ModelRouteDeclaration {
  configured: boolean;
  endpoints: ModelEndpoint[];
  /** Solo `openai_chatgpt`: configurata ma da riautorizzare. */
  reauthorizationRequired: boolean;
}

/** Dichiarazione di `openai_chatgpt` dallo stato della sessione. */
export const chatGptDeclaration = (state: ChatGptSessionState): ModelRouteDeclaration => ({
  configured: state !== 'not_configured',
  endpoints: [],
  reauthorizationRequired: state === 'reauthorization_required',
});

export interface ChatGptSetupOptions {
  inspection: ChatGptRouteInspection;
  /** Cambio di stato osservato durante il lavoro (rinnovo terminale, nuovo accesso): per la dichiarazione. */
  onStateChange?: (state: ChatGptSessionState) => void;
  /** Solo per le prove: JWKS locale al posto di quello pubblicato da OpenAI. */
  jwks?: JWTVerifyGetKey;
}

export interface ModelProvidersSetup {
  providers: LLMProvider[];
  /** Strada ⇒ configurata sì/no, per tutte le strade note. */
  routes: Record<ModelRoute, boolean>;
  /** Strada ⇒ configurata ed endpoint, per tutte le strade note (quello che si dichiara nel database). */
  declarations: Record<ModelRoute, ModelRouteDeclaration>;
  /** Riga di log all'avvio: mai i valori. */
  status: string;
}

export function modelProvidersSetup(
  config: ModelWorkerConfig,
  options: { fetch?: typeof fetch; chatgpt?: ChatGptSetupOptions } = {},
): ModelProvidersSetup {
  const extra = options.fetch ? { fetch: options.fetch } : {};
  const providers: LLMProvider[] = [];
  const endpoints: Partial<Record<ModelRoute, ModelEndpoint[]>> = {};
  if (config.anthropicApiKey) providers.push(new AnthropicProvider({ route: 'anthropic_api', apiKey: config.anthropicApiKey, ...extra }));
  if (config.bedrock) providers.push(new AnthropicProvider({ route: 'anthropic_bedrock', ...extra }));
  const openaiEndpoints = (['eu', 'global'] as const).filter((endpoint) => config.openaiApiKeys[endpoint]);
  if (openaiEndpoints.length > 0) {
    providers.push(new OpenAICompatibleProvider({ route: 'openai', apiKeys: { ...config.openaiApiKeys }, ...extra }));
    endpoints.openai = [...openaiEndpoints];
  }
  if (config.openrouterApiKey) {
    providers.push(new OpenAICompatibleProvider({ route: 'openrouter', apiKey: config.openrouterApiKey, ...extra }));
    endpoints.openrouter = ['eu', 'global'];
  }
  if (config.lmstudioBaseUrl) {
    providers.push(
      new OpenAICompatibleProvider({ route: 'lmstudio', baseURL: config.lmstudioBaseUrl, apiKey: config.lmstudioApiKey, ...extra }),
    );
  }
  // ChatGPT con l'abbonamento: registrato solo con un file valido (utilizzabile o da riautorizzare).
  const chatgpt = options.chatgpt?.inspection ?? { path: null, state: 'not_configured' as const, reason: null };
  if (chatgpt.path !== null && chatgpt.state !== 'not_configured') {
    const session = new ChatGptSession({
      credentialsPath: chatgpt.path,
      jwks: options.chatgpt?.jwks ?? chatGptRemoteJwks(),
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(options.chatgpt?.onStateChange ? { onStateChange: options.chatgpt.onStateChange } : {}),
    });
    providers.push(new ChatGptPlanProvider({ session, ...extra }));
  }
  const configured = new Set(providers.map((p) => p.route));
  const routes = Object.fromEntries(MODEL_ROUTES.map((route) => [route, configured.has(route)])) as Record<ModelRoute, boolean>;
  const declarations = Object.fromEntries(
    MODEL_ROUTES.map((route) => [
      route,
      route === 'openai_chatgpt'
        ? chatGptDeclaration(routes.openai_chatgpt ? chatgpt.state : 'not_configured')
        : { configured: routes[route], endpoints: endpoints[route] ?? [], reauthorizationRequired: false },
    ]),
  ) as Record<ModelRoute, ModelRouteDeclaration>;
  const names = MODEL_ROUTES.filter((route) => routes[route]).map((route) =>
    route === 'openai' && openaiEndpoints.length < 2
      ? `openai (solo ${openaiEndpoints[0]})`
      : route === 'openai_chatgpt' && chatgpt.state === 'reauthorization_required'
        ? 'openai_chatgpt (da riautorizzare)'
        : route,
  );
  // Percorso mostrato con ~ al posto della cartella dell'utente (niente nome utente nel log).
  const chatgptNote =
    chatgpt.reason !== null
      ? `; ChatGPT con l'abbonamento: ${chatgpt.reason}${chatgpt.path ? ` (${displayPath(chatgpt.path)})` : ''}`
      : routes.openai_chatgpt && chatgpt.path
        ? `; credenziali di ChatGPT in ${displayPath(chatgpt.path)}`
        : '';
  const rejected =
    (config.lmstudioRejected ? `; LMSTUDIO_BASE_URL rifiutato (${config.lmstudioRejected}): solo 127.0.0.1, localhost o [::1]` : '') + chatgptNote;
  const status =
    names.length === 0
      ? `modelli non configurati (nessuna chiave o strada impostata)${rejected}`
      : `modelli: strade configurate ${names.join(', ')} (nessun lavoro li usa ancora)${rejected}`;
  return { providers, routes, declarations, status };
}

/** Dichiara per ogni azienda le strade configurate e i loro endpoint (scrive solo se qualcosa cambia). */
export async function declareModelRoutes(
  db: Database,
  declarations: Record<ModelRoute, ModelRouteDeclaration>,
  now: Date,
): Promise<void> {
  const orgs = await db.select({ id: schema.organizations.id }).from(schema.organizations);
  for (const org of orgs) {
    for (const route of MODEL_ROUTES) {
      const { configured, endpoints, reauthorizationRequired } = declarations[route];
      await declareModelProviderStatus(db, { organizationId: org.id, route, configured, endpoints, reauthorizationRequired, now });
    }
  }
}

/** Dichiara per ogni azienda il nuovo stato di `openai_chatgpt` (scrive solo se cambia). */
export async function declareChatGptState(db: Database, state: ChatGptSessionState, now: Date): Promise<void> {
  const { configured, reauthorizationRequired } = chatGptDeclaration(state);
  const orgs = await db.select({ id: schema.organizations.id }).from(schema.organizations);
  for (const org of orgs) {
    await declareModelProviderStatus(db, { organizationId: org.id, route: 'openai_chatgpt', configured, reauthorizationRequired, now });
  }
}
