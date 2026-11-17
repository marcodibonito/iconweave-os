import { AWS_REGION_PATTERN, MODEL_ROUTES, type ModelRoute } from '@iconweave/core';
import { declareModelProviderStatus, type Database, schema } from '@iconweave/database';
import { AnthropicProvider, type LLMProvider } from '@iconweave/integrations';

// Strade verso i modelli, lette solo dal worker (file `.env` della radice). Oggi nessun lavoro chiama un modello: il
// worker registra gli adattatori nella porta d'ingresso e dichiara per azienda quali strade sono configurate.
// - `ANTHROPIC_API_KEY`: API diretta di Anthropic (`anthropic_api`). Assente ⇒ strada non configurata.
// - `AWS_REGION`: Claude in Amazon Bedrock (`anthropic_bedrock`). Assente o malformata ⇒ strada non configurata.
//   Le credenziali seguono la catena standard di AWS (`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`/`AWS_SESSION_TOKEN`,
//   `AWS_PROFILE`, ruolo dell'istanza; oppure `AWS_BEARER_TOKEN_BEDROCK`) e le legge solo l'SDK. La regione
//   dell'endpoint di ogni chiamata è quella della voce del catalogo, non `AWS_REGION`.
// I valori non escono mai da qui: né nei log, né nel database, né negli errori.

export interface ModelWorkerConfig {
  /** Chiave dell'API diretta, oppure null. */
  anthropicApiKey: string | null;
  /** Bedrock attivabile (`AWS_REGION` presente e ben formata). */
  bedrock: boolean;
}

const value = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const raw = env[name]?.trim();
  return raw ? raw : null;
};

export function readModelConfig(env: NodeJS.ProcessEnv): ModelWorkerConfig {
  const region = value(env, 'AWS_REGION');
  return {
    anthropicApiKey: value(env, 'ANTHROPIC_API_KEY'),
    bedrock: region !== null && AWS_REGION_PATTERN.test(region),
  };
}

export interface ModelProvidersSetup {
  providers: LLMProvider[];
  /** Strada ⇒ configurata sì/no, per tutte le strade note. */
  routes: Record<ModelRoute, boolean>;
  /** Riga di log all'avvio: mai i valori. */
  status: string;
}

export function modelProvidersSetup(config: ModelWorkerConfig, options: { fetch?: typeof fetch } = {}): ModelProvidersSetup {
  const extra = options.fetch ? { fetch: options.fetch } : {};
  const providers: LLMProvider[] = [];
  if (config.anthropicApiKey) providers.push(new AnthropicProvider({ route: 'anthropic_api', apiKey: config.anthropicApiKey, ...extra }));
  if (config.bedrock) providers.push(new AnthropicProvider({ route: 'anthropic_bedrock', ...extra }));
  const configured = new Set(providers.map((p) => p.route));
  const routes = Object.fromEntries(MODEL_ROUTES.map((route) => [route, configured.has(route)])) as Record<ModelRoute, boolean>;
  const names = MODEL_ROUTES.filter((route) => routes[route]);
  const status =
    names.length === 0
      ? 'modelli non configurati (ANTHROPIC_API_KEY e AWS_REGION mancanti)'
      : `modelli: strade configurate ${names.join(', ')} (nessun lavoro li usa ancora)`;
  return { providers, routes, status };
}

/** Dichiara per ogni azienda le strade configurate (scrive solo se qualcosa cambia). */
export async function declareModelRoutes(db: Database, routes: Record<ModelRoute, boolean>, now: Date): Promise<void> {
  const orgs = await db.select({ id: schema.organizations.id }).from(schema.organizations);
  for (const org of orgs) {
    for (const route of MODEL_ROUTES) {
      await declareModelProviderStatus(db, { organizationId: org.id, route, configured: routes[route], now });
    }
  }
}
