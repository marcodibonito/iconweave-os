// Modelli per agente visti dall'interfaccia: regioni, classi dei dati, strade, livelli di ragionamento, esiti per
// compito, forzature, chiamate e collegamenti in parole. Qui non si decide nulla: classe dei dati, regione ed esiti li
// calcola il codice (`@iconweave/core`, `model-rules.ts`) e li restituisce l'API; l'interfaccia sceglie come dirli.
// Logica pura, provata in model-labels.test.ts.
import {
  MODEL_OVERRIDE_TTL_DAYS,
  type ModelAgentAssignmentResponse,
  type ModelAssignmentsResponse,
  type ModelCallOutcomeFilter,
  type ModelCallStatus,
  type ModelCandidateRejection,
  type ModelConnectionResponse,
  type ModelDataClass,
  type ModelDataRegion,
  type ModelDenyCodeValue,
  type ModelEffortValue,
  type ModelEndpointValue,
  type ModelEntryBrief,
  type ModelEntryConnection,
  isModelEndpointRoute,
  type ModelOverrideBrief,
  type ModelOverrideRenewBlock,
  type ModelOverrideStatus,
  type ModelRetentionValue,
  type ModelRole,
  type ModelRouteConnection,
  type ModelRouteValue,
  type ModelSummaryResponse,
  type ModelTaskCandidateState,
  type ModelViolationResponse,
  OVERRIDE_RENEW_WINDOW_DAYS,
} from '@iconweave/contracts';
import { isModelBudgetDenyCode, modelCallOutcome } from '@iconweave/contracts';
import { BUDGET_DENY_TEXT } from './model-budget-labels';
import type { Label } from './crm-labels';
import { countLabel, formatDate, formatDateTime } from './format';

// ——— Parole fisse ———

/** Dove il modello tratterebbe i dati, calcolato dal codice dalla strada, dal modello e dalla regione AWS. */
export const REGION_TEXT: Readonly<Record<ModelDataRegion, string>> = {
  local: 'locale',
  eu: 'UE',
  us: 'Stati Uniti',
};

/** Regione in parole; null ⇒ la voce non è utilizzabile (l'API dice perché in `regionProblem`). */
export const regionText = (region: ModelDataRegion | null): string => (region === null ? 'regione non calcolabile' : REGION_TEXT[region]);

/** Frase «li tratterebbe …»: negli Stati Uniti, in UE, sui nostri server. */
export const REGION_PLACE: Readonly<Record<ModelDataRegion, string>> = {
  local: 'sui nostri server',
  eu: "nell'Unione europea",
  us: 'negli Stati Uniti',
};

export const regionPlace = (region: ModelDataRegion | null): string => (region === null ? 'in una regione che il sistema non sa calcolare' : REGION_PLACE[region]);

/** Classe dei dati di un compito, fissata dal codice. */
export const DATA_CLASS_TEXT: Readonly<Record<ModelDataClass, string>> = {
  public: 'pubblici',
  internal: 'interni, senza dati personali',
  confidential: 'riservati',
  personal: 'personali',
};

export const dataClassText = (value: ModelDataClass | null): string => (value === null ? 'classe non più registrata' : DATA_CLASS_TEXT[value]);

export const ROUTE_TEXT: Readonly<Record<ModelRouteValue, string>> = {
  anthropic_api: 'API diretta di Anthropic',
  anthropic_bedrock: 'Claude su AWS Bedrock',
  openai: 'API di OpenAI',
  openrouter: 'OpenRouter (aggregatore)',
  lmstudio: 'LM Studio (modelli locali)',
  openai_chatgpt: 'ChatGPT con l’abbonamento',
};

/** Chiavi del `.env` letto solo dal worker, per strada: solo i nomi, mai i valori. */
export const ROUTE_KEYS: Readonly<Record<ModelRouteValue, string>> = {
  anthropic_api: 'ANTHROPIC_API_KEY',
  anthropic_bedrock: 'AWS_REGION con le credenziali AWS (chiavi di accesso, profilo o ruolo della macchina)',
  openai: 'OPENAI_API_KEY (endpoint globale) e/o OPENAI_EU_API_KEY (progetto con regione Europa)',
  openrouter: 'OPENROUTER_API_KEY',
  lmstudio: 'LMSTUDIO_BASE_URL (solo 127.0.0.1, localhost o [::1]) e, se serve, LMSTUDIO_API_KEY',
  openai_chatgpt:
    'CHATGPT_CREDENTIALS_FILE, facoltativo: dove pnpm chatgpt:setup scrive le credenziali, fuori dal repository (senza, la cartella di configurazione predefinita)',
};

/** Nota fissa: il piano ChatGPT ha la sua strada; la chiave dell'API di OpenAI è un'altra strada, a consumo. */
export const CHATGPT_NOTE = `Il piano ChatGPT si può collegare con “Sign in with ChatGPT” (strada “${ROUTE_TEXT.openai_chatgpt}”); la chiave dell'API di OpenAI resta un'altra strada, a consumo.`;

/** Nota fissa accanto ai collegamenti: l'abbonamento a Claude non è una strada. */
export const CLAUDE_PLAN_NOTE =
  "L'abbonamento a Claude (Pro, Max) non si collega: i termini di Anthropic ne vietano l'uso nelle applicazioni di terzi. Per Claude usa l'API diretta o Bedrock.";

/**
 * Nota del modulo (e della scheda della voce) per ChatGPT con l'abbonamento, che non ha campi propri: costo nel piano,
 * anteprima per app locali, riserva a uso esaurito, DPA secondo il piano, regione.
 */
export const CHATGPT_PLAN_NOTES: readonly string[] = [
  "Non ha campi da compilare: l'uso rientra nel piano ChatGPT del proprietario, quindi i prezzi proposti sono 0 e restano modificabili.",
  "È un'anteprima di OpenAI riservata alle app ospitate in locale.",
  "Quando l'uso incluso nel piano finisce, il sistema non riprova con ChatGPT: passa al modello di riserva dell'agente, se ce n'è uno, altrimenti la chiamata non riesce.",
  "Con Plus e Pro non c'è un accordo sul trattamento dei dati (DPA), con Business sì.",
  'I dati sono trattati negli Stati Uniti.',
  "L'accesso lo fai tu nel tuo terminale con pnpm chatgpt:setup: le credenziali restano in un file del worker, fuori dal repository, e qui non si vedono mai.",
];

/** Endpoint di OpenAI e OpenRouter, come scelta del modulo e nelle schede. */
export const ENDPOINT_TEXT: Readonly<Record<ModelEndpointValue, string>> = {
  global: 'Globale (Stati Uniti)',
  eu: 'Europeo (UE)',
};

/** Endpoint in parole minuscole, dentro una frase: «indirizzo globale», «indirizzo europeo». */
export const ENDPOINT_WORD: Readonly<Record<ModelEndpointValue, string>> = {
  global: 'globale',
  eu: 'europeo',
};

/** Che cosa serve per ciascun endpoint, sotto la scelta nel modulo (solo OpenAI e OpenRouter). */
export const ENDPOINT_HELP: Readonly<Record<'openai' | 'openrouter', string>> = {
  openai:
    "Globale: basta la chiave dell'API in OPENAI_API_KEY, e i dati valgono Stati Uniti. Europeo: serve un progetto OpenAI creato con regione Europa e la sua chiave in OPENAI_EU_API_KEY; è riservato ai clienti idonei e sui modelli recenti costa il 10% in più. Una voce europea non usa mai la chiave globale.",
  openrouter:
    "Globale: OpenRouter instrada verso fornitori in tutto il mondo, quindi vale Stati Uniti. Europeo: instradamento solo in UE, disponibile con i piani Business o Enterprise di OpenRouter (il sistema non può verificare il piano).",
};

/** Esempi di identificativo del modello, per strada. */
export const MODEL_ID_HINT: Readonly<Record<ModelRouteValue, string>> = {
  anthropic_api: 'Come lo chiama Anthropic, per esempio claude-opus-5-5.',
  anthropic_bedrock: 'Come lo chiama Bedrock, per esempio eu.anthropic.… (profilo europeo) o anthropic.….',
  openai: 'Come lo chiama OpenAI, per esempio gpt-5.1.',
  openrouter: 'Fornitore e modello come li chiama OpenRouter, per esempio openai/gpt-5.1 o anthropic/claude-opus-5-5.',
  lmstudio: 'Il nome del modello caricato in LM Studio, come compare nella scheda Developer (per esempio qwen3-32b).',
  openai_chatgpt: 'Lo slug di uno dei modelli disponibili con il tuo piano ChatGPT, come elencato da OpenAI per il tuo account.',
};

/** Suggerimento generico prima di scegliere la strada. */
export const MODEL_ID_HINT_ANY = 'Come lo chiama il fornitore: gli esempi cambiano con la strada scelta.';

/** Nota del modulo per LM Studio, che non ha campi propri. */
export const LMSTUDIO_NOTE =
  "LM Studio non ha campi da compilare: il modello gira sul Mac del worker, quindi la regione è locale. L'indirizzo del server lo indica il worker (LMSTUDIO_BASE_URL), solo sullo stesso computer. Il prezzo normale è 0: il modulo lo propone, ma puoi cambiarlo.";

/**
 * Prezzo proposto dal modulo per strada: 0 per LM Studio (gira in locale) e per ChatGPT con l'abbonamento (l'uso rientra
 * nel piano). Null ⇒ nessuna proposta. Resta sempre modificabile.
 */
export const proposedPrice = (route: string): string | null => (route === 'lmstudio' || route === 'openai_chatgpt' ? '0' : null);

/** Suggerimento sotto il prezzo in ingresso quando il modulo propone 0; null senza proposta. */
export function proposedPriceHint(route: string): string | null {
  if (route === 'lmstudio') return 'Proposto 0: il modello gira in locale. Cambialo se vuoi contare un costo.';
  if (route === 'openai_chatgpt') return 'Proposto 0: l’uso rientra nel piano ChatGPT. Cambialo se vuoi contare un costo.';
  return null;
}

/**
 * Perché la voce ha quella regione, in parole: dalla strada, dall'endpoint e dalla regione che l'API ha calcolato con
 * `@iconweave/core`. Non ricalcola nulla: se la regione è null dice il motivo dell'API.
 */
export function regionReason(entry: {
  route: ModelRouteValue;
  endpoint: ModelEndpointValue | null;
  region: ModelDataRegion | null;
  routeConfig?: Record<string, string>;
  regionProblem?: string | null;
}): string {
  if (entry.region === null) return `Regione non calcolabile: ${entry.regionProblem ?? 'configurazione della voce non valida'}`;
  const region = REGION_TEXT[entry.region];
  switch (entry.route) {
    case 'anthropic_api':
      return `API diretta di Anthropic: oggi non offre una regione UE, quindi vale ${region}.`;
    case 'anthropic_bedrock': {
      const aws = entry.routeConfig?.awsRegion;
      const where = aws ? `regione AWS ${aws}` : 'regione AWS della voce';
      return entry.region === 'eu'
        ? `Claude su Bedrock, ${where} con un modello servito in Europa: vale ${region}.`
        : `Claude su Bedrock, ${where}: regione non europea o profilo d'inferenza fuori dall'Europa, quindi vale ${region}.`;
    }
    case 'openai':
      return entry.region === 'eu'
        ? `OpenAI, indirizzo europeo: progetto creato con regione Europa, quindi vale ${region}.`
        : `OpenAI, indirizzo globale: i dati possono essere trattati negli Stati Uniti, quindi vale ${region}.`;
    case 'openrouter':
      return entry.region === 'eu'
        ? `OpenRouter, indirizzo europeo: instrada solo verso fornitori in UE, quindi vale ${region}.`
        : `OpenRouter, indirizzo globale: instrada verso fornitori in tutto il mondo, quindi vale ${region}.`;
    case 'lmstudio':
      return `LM Studio: il modello gira sul Mac del worker, quindi vale ${region}.`;
    case 'openai_chatgpt':
      // La regione la calcola il codice (sempre `us` per questa strada); il perché è fisso.
      return "ChatGPT con l'abbonamento: OpenAI tratta i dati negli Stati Uniti; non c'è un indirizzo europeo per questo accesso.";
  }
}

/** Configurazione della voce in parole: regione AWS, endpoint, oppure niente. */
export function routeConfigText(entry: { route: ModelRouteValue; endpoint: ModelEndpointValue | null; routeConfig: Record<string, string> }): string | null {
  if (entry.route === 'anthropic_bedrock') return entry.routeConfig.awsRegion ? `Regione AWS ${entry.routeConfig.awsRegion}` : null;
  if (isModelEndpointRoute(entry.route)) return entry.endpoint ? `Endpoint ${ENDPOINT_TEXT[entry.endpoint].toLowerCase()}` : 'Endpoint non valido';
  if (entry.route === 'lmstudio') return 'Server locale del worker';
  if (entry.route === 'openai_chatgpt') return 'Accesso con il piano ChatGPT del proprietario';
  return null;
}

export const EFFORT_TEXT: Readonly<Record<ModelEffortValue, string>> = {
  low: 'basso',
  medium: 'medio',
  high: 'alto',
  xhigh: 'molto alto',
  max: 'massimo',
};

export const RETENTION_TEXT: Readonly<Record<ModelRetentionValue, string>> = {
  standard: 'standard del fornitore',
  zero: 'zero (nessuna conservazione dichiarata)',
};

export const ROLE_TEXT: Readonly<Record<ModelRole, string>> = {
  primary: 'principale',
  fallback: 'di riserva',
};

/** Nomi degli agenti che possono avere un modello, quando l'API non dà il nome (filtri delle chiamate). */
export const AGENT_TEXT: Readonly<Record<string, string>> = {
  ceo: 'CEO',
  cfo: 'CFO',
  cmo: 'CMO',
  cto: 'CTO',
  rnd: 'Ricerca',
  // Le chiamate del confronto tra modelli (D03) non sono di un agente: le fa il proprietario dalla pagina del confronto.
  benchmark: 'Confronto tra modelli',
};

export const agentText = (key: string): string => AGENT_TEXT[key] ?? key;

/** Chi ha scritto catalogo, assegnazioni e forzature: solo il proprietario, dalla sua sessione (l'API lo impone). */
export const AUTHOR_TEXT = 'Il proprietario';

/** Perché una voce non vale per un compito. */
export const REJECTION_TEXT: Readonly<Record<ModelCandidateRejection, string>> = {
  MODEL_INACTIVE: 'la voce del catalogo è disattivata',
  MODEL_REGION_UNKNOWN: 'il sistema non sa calcolare dove la voce tratta i dati',
  MODEL_CAPABILITY_MISSING: 'la voce non ha le capacità che il compito chiede (risposte strutturate)',
  MODEL_DATA_CLASS_DENIED: 'la classe dei dati del compito non ammette la regione della voce',
};

/** Perché una chiamata adesso sarebbe negata. */
export const DENY_TEXT: Readonly<Record<ModelDenyCodeValue, string>> = {
  EMERGENCY_STOP: "l'arresto di emergenza è attivo",
  AGENT_INACTIVE: "l'agente è disattivato",
  TASK_UNKNOWN: 'il compito non è registrato nel codice',
  TASK_NOT_OF_AGENT: 'il compito non è di questo agente',
  MODEL_NOT_ASSIGNED: "l'agente non ha un modello",
  ...REJECTION_TEXT,
};

/** Codice di rifiuto in parole; un codice che l'interfaccia non conosce si dice per quello che è. */
export const denyText = (code: string | null): string =>
  code === null
    ? '—'
    : Object.hasOwn(DENY_TEXT, code)
      ? DENY_TEXT[code as ModelDenyCodeValue]
      : isModelBudgetDenyCode(code)
        ? BUDGET_DENY_TEXT[code]
        : `codice senza descrizione nell'interfaccia (${code})`;

export const OVERRIDE_STATUS: Readonly<Record<ModelOverrideStatus, Label & { text: string }>> = {
  active: { label: 'Attiva', tone: 'orange', text: 'Vale adesso: le chiamate di quel compito con quella voce sono ammesse e segnate come forzate.' },
  expired: { label: 'Scaduta', tone: 'danger', text: `Passati i ${MODEL_OVERRIDE_TTL_DAYS} giorni: le chiamate tornano negate finché non la rinnovi o cambi modello.` },
  revoked: { label: 'Revocata', tone: 'neutral', text: 'Tolta dal proprietario: non vale più.' },
  superseded: { label: 'Sostituita', tone: 'neutral', text: "L'agente non usa più quella voce: la forzatura non vale." },
};

export const RENEW_BLOCK_TEXT: Readonly<Record<ModelOverrideRenewBlock, string>> = {
  REVOKED: 'È stata revocata: per forzare di nuovo riassegna il modello confermando la forzatura.',
  TOO_EARLY: `È ancora attiva: si rinnova solo negli ultimi ${OVERRIDE_RENEW_WINDOW_DAYS} giorni prima della scadenza.`,
  NOT_IN_ASSIGNMENT: "L'assegnazione corrente dell'agente non usa più questa voce.",
  NOT_NEEDED: 'La classe dei dati del compito ora ammette questa voce: non serve una forzatura.',
  NEWER_OVERRIDE: "C'è già una forzatura più recente e valida per lo stesso agente, compito e voce.",
};

export const CALL_STATUS: Readonly<Record<ModelCallStatus, Label & { text: string }>> = {
  started: { label: 'In corso', tone: 'medium', text: 'La chiamata è partita e non ha ancora un esito.' },
  completed: { label: 'Completata', tone: 'success', text: 'Il modello ha risposto e la risposta ha passato il controllo dello schema.' },
  refused: { label: 'Rifiutata dal modello', tone: 'orange', text: 'Il modello ha rifiutato di rispondere.' },
  failed: { label: 'Fallita', tone: 'danger', text: 'Errore del fornitore o risposta che non ha passato il controllo.' },
  denied: { label: 'Negata', tone: 'neutral', text: 'Negata prima di partire dai controlli deterministici: nessuna richiesta al fornitore.' },
};

/**
 * Esito di una chiamata in parole (puntata 106): gli stati del registro più «Interrotta», una chiamata `failed` con il
 * codice `INTERRUPTED`, chiusa dal sistema perché il lavoro a cui apparteneva si è fermato durante la chiamata.
 */
export const CALL_OUTCOME: Readonly<Record<ModelCallOutcomeFilter, Label & { text: string }>> = {
  ...CALL_STATUS,
  failed: { label: 'Fallita', tone: 'danger', text: 'Errore del fornitore o risposta che non ha passato il controllo.' },
  interrupted: {
    label: 'Interrotta',
    tone: 'orange',
    text:
      'Il lavoro a cui apparteneva (un rapporto o una riga di un confronto) si è fermato mentre la chiamata era in corso, per ' +
      'esempio perché il worker è stato fermato o il tempo della presa in carico è scaduto; oppure la chiamata non apparteneva a ' +
      'nessun lavoro ed era aperta da troppo tempo. Il sistema l’ha chiusa senza ripeterla: le si addebita tutta la prenotazione, ' +
      'come per un esito incerto, perché non si sa se il fornitore abbia lavorato.',
  },
};

/** Etichetta dell'esito di una chiamata: «Interrotta» per le chiamate chiuse dal sistema, altrimenti lo stato. */
export const callOutcomeLabel = (call: { status: ModelCallStatus; errorCode: string | null }): Label & { text: string } =>
  CALL_OUTCOME[modelCallOutcome(call)];

export const CONNECTION_TEXT: Readonly<Record<'yes' | 'no' | 'unknown', Label>> = {
  yes: { label: 'Configurata', tone: 'success' },
  no: { label: 'Non configurata', tone: 'neutral' },
  unknown: { label: 'Non ancora noto', tone: 'neutral' },
};

type RouteRow = Pick<ModelRouteConnection, 'route' | 'configured'> & Partial<Pick<ModelRouteConnection, 'reauthorizationRequired'>>;

/** ChatGPT con l'abbonamento configurata ma da riautorizzare (solo quella strada, solo se configurata). */
export const needsReauthorization = (row: RouteRow): boolean =>
  row.route === 'openai_chatgpt' && row.configured === 'yes' && row.reauthorizationRequired === true;

/** Stati di ChatGPT con l'abbonamento: autorizzato, da riautorizzare (cosa da fare), non configurato, non ancora noto. */
export const CHATGPT_CONNECTION_TEXT: Readonly<Record<'authorized' | 'reauthorize' | 'no' | 'unknown', Label>> = {
  authorized: { label: 'Autorizzato', tone: 'success' },
  reauthorize: { label: 'Da riautorizzare', tone: 'danger' },
  no: { label: 'Non configurato', tone: 'neutral' },
  unknown: { label: 'Non ancora noto', tone: 'neutral' },
};

/** Etichetta dello stato di una strada: per ChatGPT con l'abbonamento i suoi quattro stati, per le altre configurata sì/no. */
export function routeConnectionLabel(row: RouteRow): Label {
  if (row.route !== 'openai_chatgpt') return CONNECTION_TEXT[row.configured];
  if (row.configured === 'unknown') return CHATGPT_CONNECTION_TEXT.unknown;
  if (row.configured === 'no') return CHATGPT_CONNECTION_TEXT.no;
  return needsReauthorization(row) ? CHATGPT_CONNECTION_TEXT.reauthorize : CHATGPT_CONNECTION_TEXT.authorized;
}

/** Comandi del proprietario per ChatGPT con l'abbonamento: solo nel suo terminale. */
export const CHATGPT_SETUP_COMMAND = 'pnpm chatgpt:setup';
export const CHATGPT_REAUTHORIZE_COMMAND = 'pnpm chatgpt:setup --riautorizza';

/** Frase sullo stato di una strada, dalla dichiarazione del worker (mai valori né percorsi). */
export function connectionLine(row: Pick<ModelRouteConnection, 'route' | 'configured' | 'declaredAt'> & Partial<Pick<ModelRouteConnection, 'reauthorizationRequired'>>): string {
  if (row.configured === 'unknown') return 'Il worker non l’ha ancora dichiarata: si saprà al suo prossimo avvio.';
  const when = row.declaredAt ? ` (dichiarato dal worker il ${formatDateTime(row.declaredAt)})` : '';
  if (row.route === 'openai_chatgpt') {
    if (needsReauthorization(row)) {
      return `OpenAI ha rifiutato il rinnovo dell'accesso con ChatGPT${when}: le chiamate su queste voci non partono finché non rifai l'accesso con ${CHATGPT_REAUTHORIZE_COMMAND} nel tuo terminale.`;
    }
    return row.configured === 'yes'
      ? `Il worker ha un accesso valido con il piano ChatGPT${when}.`
      : `Il worker non ha ancora un accesso con ChatGPT${when}: esegui ${CHATGPT_SETUP_COMMAND} nel tuo terminale, poi riavvia o attendi il worker.`;
  }
  if (row.route === 'lmstudio') {
    return row.configured === 'yes'
      ? `Il worker ha l'indirizzo del server locale di LM Studio${when}.`
      : `Il worker non ha un indirizzo valido del server locale di LM Studio${when}: le chiamate su queste voci non partirebbero.`;
  }
  return row.configured === 'yes'
    ? `Il worker ha le chiavi di questa strada${when}.`
    : `Il worker non ha le chiavi di questa strada${when}: le chiamate su queste voci non partirebbero.`;
}

/** Stato degli endpoint di OpenAI e OpenRouter, dalla dichiarazione del worker; null per le altre strade. */
export function endpointsLine(row: Pick<ModelRouteConnection, 'route' | 'configured' | 'endpoints'>): string | null {
  if (!isModelEndpointRoute(row.route)) return null;
  if (row.configured === 'unknown') return 'Endpoint attivi: non ancora noti.';
  const active = new Set(row.endpoints);
  const parts = (['global', 'eu'] as const).map((endpoint) => `${ENDPOINT_WORD[endpoint]} ${active.has(endpoint) ? 'sì' : 'no'}`);
  const note =
    row.route === 'openrouter' && active.has('eu')
      ? " L'europeo funziona solo con un piano Business o Enterprise di OpenRouter: il worker non lo può verificare."
      : row.route === 'openai' && active.has('global') && !active.has('eu')
        ? ' Le voci con endpoint europeo non partirebbero: manca la chiave del progetto europeo.'
        : '';
  return `Endpoint attivi: ${parts.join(', ')}.${note}`;
}

/** Passi da fare per collegare una strada: solo nomi delle chiavi ed esempi, mai valori. */
export const ROUTE_STEPS: Readonly<Record<ModelRouteValue, readonly string[]>> = {
  anthropic_api: ['Crea una chiave nella console di Anthropic e scrivila in ANTHROPIC_API_KEY nel .env del worker.', 'Riavvia il worker.'],
  anthropic_bedrock: [
    'Imposta AWS_REGION nel .env del worker, con le credenziali AWS (chiavi di accesso, profilo o ruolo della macchina).',
    'Abilita i modelli Claude nella console di Bedrock, nella regione della voce.',
    'Riavvia il worker.',
  ],
  openai: [
    "Crea una chiave dell'API di OpenAI (non l'abbonamento a ChatGPT) e scrivila in OPENAI_API_KEY: vale per l'endpoint globale.",
    "Per l'endpoint europeo crea un progetto con regione Europa (riservato ai clienti idonei, +10% sui modelli recenti) e scrivi la sua chiave in OPENAI_EU_API_KEY.",
    'Riavvia il worker.',
  ],
  openrouter: [
    'Crea una chiave su OpenRouter e scrivila in OPENROUTER_API_KEY: vale per entrambi gli endpoint.',
    "L'endpoint europeo richiede un piano Business o Enterprise di OpenRouter.",
    'Riavvia il worker.',
  ],
  lmstudio: [
    'In LM Studio carica il modello e avvia il server dalla scheda Developer.',
    'Scrivi LMSTUDIO_BASE_URL=http://127.0.0.1:1234/v1 nel .env del worker: deve essere un indirizzo dello stesso computer (127.0.0.1, localhost o [::1]), ogni altro viene rifiutato.',
    "Se nel server hai attivato l'autenticazione, scrivi il token in LMSTUDIO_API_KEY.",
    'Riavvia il worker.',
  ],
  openai_chatgpt: [
    "Serve un piano ChatGPT idoneo; è un'anteprima di OpenAI riservata alle app ospitate in locale (con Plus e Pro non c'è un DPA, con Business sì).",
    `Nel tuo terminale esegui ${CHATGPT_SETUP_COMMAND} e accedi con ChatGPT nel browser.`,
    'Poi riavvia il worker o attendi che dichiari di nuovo la strada.',
  ],
};

/** Passi da fare per ChatGPT con l'abbonamento da riautorizzare. */
export const CHATGPT_REAUTHORIZE_STEPS: readonly string[] = [
  `Nel tuo terminale esegui ${CHATGPT_REAUTHORIZE_COMMAND} e accedi di nuovo con ChatGPT nel browser.`,
  'Poi riavvia il worker o attendi che dichiari di nuovo la strada.',
];

/** Passi da mostrare per una strada, secondo il suo stato: da riautorizzare ⇒ i passi della riautorizzazione. */
export const routeSteps = (row: RouteRow): readonly string[] => (needsReauthorization(row) ? CHATGPT_REAUTHORIZE_STEPS : ROUTE_STEPS[row.route]);

/** Collegamento di una voce in parole, dallo stato calcolato dall'API (`connection`). */
export function entryConnectionText(entry: { route: ModelRouteValue; endpoint: ModelEndpointValue | null; connection: ModelEntryConnection }): {
  label: string;
  tone: Label['tone'];
  text: string;
} {
  const { connection } = entry;
  if (connection.route === 'unknown') return { label: 'Non ancora noto', tone: 'neutral', text: 'Il worker non ha ancora dichiarato questa strada.' };
  if (entry.route === 'openai_chatgpt') {
    if (connection.route === 'no') {
      return { ...CHATGPT_CONNECTION_TEXT.no, text: `Esegui ${CHATGPT_SETUP_COMMAND} nel tuo terminale, poi riavvia o attendi il worker.` };
    }
    if (connection.reauthorizationRequired) {
      return {
        ...CHATGPT_CONNECTION_TEXT.reauthorize,
        text: `OpenAI ha rifiutato il rinnovo dell'accesso: esegui ${CHATGPT_REAUTHORIZE_COMMAND} nel tuo terminale. Fino ad allora le chiamate su questa voce non partirebbero.`,
      };
    }
    return { ...CHATGPT_CONNECTION_TEXT.authorized, text: 'Il worker ha un accesso valido con il piano ChatGPT.' };
  }
  if (connection.route === 'no') return { label: 'Strada non configurata', tone: 'neutral', text: 'Le chiamate su questa voce non partirebbero.' };
  if (connection.endpoint === null || connection.endpoint === 'yes') {
    return { label: 'Collegata', tone: 'success', text: 'Il worker ha ciò che serve per questa voce.' };
  }
  const which = entry.endpoint ? `endpoint ${ENDPOINT_WORD[entry.endpoint]}` : 'endpoint';
  if (connection.endpoint === 'unknown') return { label: 'Endpoint non noto', tone: 'neutral', text: `Strada configurata, ${which} non ancora noto.` };
  const missing = entry.route === 'openai' && entry.endpoint === 'eu' ? ' Manca la chiave del progetto europeo (OPENAI_EU_API_KEY).' : '';
  return { label: `Strada configurata, ${which} no`, tone: 'orange', text: `Le chiamate su questa voce non partirebbero.${missing}` };
}

/** Riga di `HonestStatus`: strade dei modelli dichiarate dal worker, in breve. */
export function modelRoutesSummary(connection: ModelConnectionResponse): string {
  const configured = connection.routes.filter((row) => row.configured === 'yes');
  if (connection.routes.every((row) => row.configured === 'unknown')) return 'il worker non ha ancora dichiarato le strade dei modelli';
  if (configured.length === 0) return 'nessuna strada dei modelli configurata nel worker';
  const names = configured.map((row) => {
    if (row.route === 'openai_chatgpt') return `${ROUTE_TEXT[row.route]} (${routeConnectionLabel(row).label.toLowerCase()})`;
    if (!isModelEndpointRoute(row.route)) return ROUTE_TEXT[row.route];
    const endpoints = (['global', 'eu'] as const).filter((endpoint) => row.endpoints.includes(endpoint)).map((endpoint) => ENDPOINT_WORD[endpoint]);
    return `${ROUTE_TEXT[row.route]} (${endpoints.length === 2 ? 'globale ed europeo' : `solo ${endpoints[0] ?? 'nessun endpoint'}`})`;
  });
  return `strade dei modelli configurate nel worker: ${names.join(', ')}`;
}

/**
 * Stato vero di ChatGPT con l'abbonamento per `HonestStatus`: etichetta e frase con il passo da fare, mai valori né
 * percorsi. Null se lo stato delle strade non si legge.
 */
export function chatgptHonestStatus(connection: ModelConnectionResponse | null | undefined): (Label & { text: string }) | null {
  const row = connection?.routes.find((r) => r.route === 'openai_chatgpt');
  if (!row) return null;
  const label = routeConnectionLabel(row);
  if (row.configured === 'unknown') return { ...label, text: 'il worker non ha ancora dichiarato questa strada' };
  if (row.configured === 'no') return { ...label, text: `per collegarla esegui ${CHATGPT_SETUP_COMMAND} nel tuo terminale, poi riavvia o attendi il worker` };
  if (needsReauthorization(row)) return { ...label, text: `OpenAI ha rifiutato il rinnovo dell'accesso: esegui ${CHATGPT_REAUTHORIZE_COMMAND} nel tuo terminale` };
  return { ...label, text: 'il worker ha un accesso valido con il piano ChatGPT' };
}

/**
 * Riga di «Da guardare» in Home per ChatGPT con l'abbonamento: solo se la strada è da riautorizzare e almeno una voce
 * attiva di quella strada è assegnata (principale o riserva) a un agente. Agenti in ordine di elenco, senza ripetizioni.
 */
export function chatgptReauthorizationWatch(
  connection: ModelConnectionResponse,
  assignments: Pick<ModelAssignmentsResponse, 'items'>,
): { title: string; detail: string; tone: 'danger'; meta: string } | null {
  const row = connection.routes.find((r) => r.route === 'openai_chatgpt');
  if (!row || !needsReauthorization(row)) return null;
  const agents = assignments.items
    .filter((item) => [item.current?.primary, item.current?.fallback].some((entry) => entry?.route === 'openai_chatgpt' && entry.active))
    .map((item) => item.agent.name);
  if (agents.length === 0) return null;
  return {
    title: 'ChatGPT da riautorizzare',
    detail: `OpenAI ha rifiutato il rinnovo dell'accesso: le chiamate di ${agents.join(', ')} su questa strada non partirebbero`,
    tone: 'danger',
    meta: `Esegui ${CHATGPT_REAUTHORIZE_COMMAND} nel tuo terminale`,
  };
}

// ——— Voci e assegnazioni ———

/** Nome di una voce con la regione calcolata: «Opus 5.5 (API diretta) · Stati Uniti». */
export const entryName = (entry: Pick<ModelEntryBrief, 'label' | 'region'>): string => `${entry.label} · ${regionText(entry.region)}`;

/** Esito di una voce per un compito, in parole. */
export function candidateText(candidate: ModelTaskCandidateState): { label: string; tone: Label['tone']; text: string } {
  if (candidate.status === 'allowed') return { label: 'Ammesso', tone: 'success', text: 'La classe dei dati ammette questa voce.' };
  if (candidate.status === 'forced') {
    const until = candidate.override ? formatDateTime(candidate.override.expiresAt) : '—';
    return { label: `Forzato fino al ${until}`, tone: 'orange', text: 'La classe dei dati non lo ammetterebbe: vale solo per la tua forzatura.' };
  }
  const reason = candidate.denyCode === null ? 'motivo non indicato' : REJECTION_TEXT[candidate.denyCode];
  const expired = candidate.expiredOverride ? ` La forzatura è scaduta il ${formatDateTime(candidate.expiredOverride.expiresAt)}.` : '';
  return { label: 'Negato', tone: 'danger', text: `Negato perché ${reason}.${expired}` };
}

export interface ForcedRow {
  agentKey: string;
  agentName: string;
  taskLabel: string;
  role: ModelRole;
  entryId: string;
  override: ModelOverrideBrief;
}

/** Terne forzate adesso (voce ammessa solo dalla forzatura), dalla più vicina alla scadenza. */
export function forcedRows(items: readonly ModelAgentAssignmentResponse[]): ForcedRow[] {
  const rows: ForcedRow[] = [];
  for (const item of items) {
    for (const task of item.tasks) {
      for (const candidate of task.candidates) {
        if (candidate.status === 'forced' && candidate.override) {
          rows.push({ agentKey: item.agent.key, agentName: item.agent.name, taskLabel: task.label, role: candidate.role, entryId: candidate.entryId, override: candidate.override });
        }
      }
    }
  }
  return rows.sort((a, b) => Date.parse(a.override.expiresAt) - Date.parse(b.override.expiresAt));
}

/** Terne negate dopo la scadenza di una forzatura (le stesse contate da `blockedByExpiry`). */
export function blockedRows(items: readonly ModelAgentAssignmentResponse[]): ForcedRow[] {
  const rows: ForcedRow[] = [];
  for (const item of items) {
    for (const task of item.tasks) {
      for (const candidate of task.candidates) {
        if (candidate.status === 'denied' && candidate.expiredOverride) {
          rows.push({ agentKey: item.agent.key, agentName: item.agent.name, taskLabel: task.label, role: candidate.role, entryId: candidate.entryId, override: candidate.expiredOverride });
        }
      }
    }
  }
  return rows.sort((a, b) => Date.parse(a.override.expiresAt) - Date.parse(b.override.expiresAt));
}

/** Nome della voce dall'assegnazione corrente dell'agente (principale o riserva); l'identificativo se non c'è. */
export function entryOf(item: ModelAgentAssignmentResponse, entryId: string): ModelEntryBrief | null {
  const current = item.current;
  if (!current) return null;
  if (current.primary.id === entryId) return current.primary;
  if (current.fallback?.id === entryId) return current.fallback;
  return null;
}

/** Riga di una forzatura nella fascia: «CMO · Bozze di offerte ed email · voce principale». */
export const forcedRowText = (row: ForcedRow, entry: ModelEntryBrief | null): string =>
  `${row.agentName} · ${row.taskLabel} · ${entry ? entryName(entry) : 'voce'} (${ROLE_TEXT[row.role]})`;

/** Testo della fascia delle forzature attive: quante, prima scadenza. */
export function forcedBandText(assignments: Pick<ModelAssignmentsResponse, 'forcedActive' | 'items'>): string | null {
  if (assignments.forcedActive === 0) return null;
  const rows = forcedRows(assignments.items);
  const first = rows[0];
  const count = countLabel(assignments.forcedActive, 'forzatura attiva', 'forzature attive');
  return first ? `${count}: la prima scade il ${formatDateTime(first.override.expiresAt)}.` : `${count}.`;
}

/** Testo della fascia delle forzature scadute che oggi bloccano. */
export function blockedBandText(blocked: number): string | null {
  if (blocked === 0) return null;
  return `${countLabel(blocked, 'forzatura scaduta oggi blocca', 'forzature scadute oggi bloccano')} le chiamate: rinnovala con un motivo nuovo o assegna un modello che la classe dei dati ammette.`;
}

/** L'agente ha almeno un compito forzato adesso? */
export const agentHasForced = (item: ModelAgentAssignmentResponse): boolean =>
  item.tasks.some((task) => task.candidates.some((candidate) => candidate.status === 'forced'));

// ——— Violazioni e forzatura ———

/** Una violazione in parole: compito, quali dati, modello, dove li tratterebbe. */
export function violationText(violation: ModelViolationResponse): string {
  return `${violation.taskLabel}: dati ${DATA_CLASS_TEXT[violation.dataClass]}. Il modello ${violation.entryLabel} (voce ${ROLE_TEXT[violation.role]}) li tratterebbe ${regionPlace(violation.region)}, e la classe dei dati non lo ammette.`;
}

/** Seconda conferma della forzatura: ripete tutto e dice durata, audit e limiti. */
export function forceConfirmMessage(agentName: string, violations: readonly ModelViolationResponse[]): string {
  const lines = violations.map(
    (violation) =>
      `${violation.taskLabel} (dati ${DATA_CLASS_TEXT[violation.dataClass]}) con ${violation.entryLabel}, voce ${ROLE_TEXT[violation.role]}, regione ${regionText(violation.region)}`,
  );
  return [
    `Stai forzando per ${agentName}: ${lines.join('; ')}.`,
    `La forzatura dura ${MODEL_OVERRIDE_TTL_DAYS} giorni, resta nell'audit con il tuo motivo e si può revocare in ogni momento.`,
    'Non rende lecito il trattamento: servono comunque il DPA del fornitore e la valutazione d’impatto.',
  ].join(' ');
}

// ——— Riepilogo per Home e Impostazioni ———

/** Riga di «Da guardare» in Home: solo se una forzatura scaduta blocca o una attiva sta per scadere. */
export function modelWatch(summary: ModelSummaryResponse): { title: string; detail: string; tone: 'warning' | 'danger'; meta: string } | null {
  if (summary.blockedByExpiry > 0) {
    return {
      title: 'Modelli: forzature scadute',
      detail: `${countLabel(summary.blockedByExpiry, 'forzatura scaduta blocca', 'forzature scadute bloccano')} le chiamate di un compito`,
      tone: 'danger',
      meta: summary.expiringSoon > 0 ? `Altre ${summary.expiringSoon} in scadenza entro ${OVERRIDE_RENEW_WINDOW_DAYS} giorni` : 'Rinnova o cambia modello',
    };
  }
  if (summary.expiringSoon > 0) {
    return {
      title: 'Modelli: forzature in scadenza',
      detail: `${countLabel(summary.expiringSoon, 'forzatura scade', 'forzature scadono')} entro ${OVERRIDE_RENEW_WINDOW_DAYS} giorni`,
      tone: 'warning',
      meta: 'Si rinnova con un motivo nuovo',
    };
  }
  return null;
}

/** Riga del riepilogo di Impostazioni. */
export function modelSummaryText(summary: ModelSummaryResponse): string {
  const parts = [
    summary.forcedActive === 0 ? 'nessuna forzatura attiva' : countLabel(summary.forcedActive, 'forzatura attiva', 'forzature attive'),
    summary.blockedByExpiry > 0 ? countLabel(summary.blockedByExpiry, 'scaduta che blocca', 'scadute che bloccano') : null,
    summary.expiringSoon > 0 ? `${summary.expiringSoon} in scadenza entro ${OVERRIDE_RENEW_WINDOW_DAYS} giorni` : null,
    summary.agentsWithoutModel > 0 ? countLabel(summary.agentsWithoutModel, 'agente senza modello', 'agenti senza modello') : null,
  ].filter((part): part is string => part !== null);
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ——— Catalogo ———

/** Prezzo per milione di token come stringa dell'API, con la virgola e la valuta: «3,00 USD». Nessun calcolo. */
export const priceText = (value: string, currency: string): string => `${value.replace('.', ',')} ${currency}`;

/** Prezzi di una voce con la data: «3,00 USD in ingresso, 15,00 USD in uscita per milione di token, prezzi al 17 nov 2026». */
export const pricesText = (entry: { inputPricePerMTok: string; outputPricePerMTok: string; priceCurrency: string; pricesAsOf: string }): string =>
  `${priceText(entry.inputPricePerMTok, entry.priceCurrency)} in ingresso, ${priceText(entry.outputPricePerMTok, entry.priceCurrency)} in uscita per milione di token, prezzi al ${formatDate(entry.pricesAsOf)}`;

/** Capacità in parole. */
export const capabilitiesText = (capabilities: { structuredOutput: boolean; maxContextTokens: number }): string =>
  `${capabilities.structuredOutput ? 'risposte strutturate' : 'senza risposte strutturate'}, contesto fino a ${new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(capabilities.maxContextTokens)} token`;

/** Chi usa la voce, in parole. */
export function usedByText(usedBy: readonly { agentKey: string; role: ModelRole }[]): string {
  if (usedBy.length === 0) return 'Nessun agente';
  return usedBy.map((use) => `${agentText(use.agentKey)} (${ROLE_TEXT[use.role]})`).join(', ');
}

/** Testo della conferma di disattivazione: dice se la voce è in uso. */
export function deactivateMessage(label: string, usedBy: readonly { agentKey: string; role: ModelRole }[]): string {
  if (usedBy.length === 0) return `${label} non è usata da nessun agente: non comparirà più tra le voci da scegliere. Si può riattivare.`;
  return `${label} è usata da ${usedByText(usedBy)}: da adesso le loro chiamate su questa voce sarebbero negate (voce disattivata). Si può riattivare.`;
}
