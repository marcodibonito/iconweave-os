import {
  MODEL_CALL_OUTCOME_FILTERS,
  MODEL_CALL_STATUSES,
  MODEL_CANDIDATE_REJECTIONS,
  MODEL_DATA_CLASSES,
  MODEL_DATA_REGIONS,
  MODEL_DENY_CODE_VALUES,
  MODEL_EFFORT_VALUES,
  MODEL_ENDPOINT_VALUES,
  type ModelConnectionResponse,
  MODEL_OVERRIDE_RENEW_BLOCKS,
  MODEL_OVERRIDE_STATUSES,
  MODEL_RETENTION_VALUES,
  MODEL_ROUTE_VALUES,
  type ModelAgentAssignmentResponse,
  type ModelOverrideBrief,
  type ModelRouteValue,
  type ModelSummaryResponse,
  type ModelTaskCandidateState,
  type ModelViolationResponse,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  agentHasForced,
  blockedBandText,
  blockedRows,
  CALL_OUTCOME,
  CALL_STATUS,
  callOutcomeLabel,
  candidateText,
  CHATGPT_NOTE,
  CHATGPT_PLAN_NOTES,
  CHATGPT_REAUTHORIZE_STEPS,
  chatgptHonestStatus,
  chatgptReauthorizationWatch,
  CLAUDE_PLAN_NOTE,
  connectionLine,
  DATA_CLASS_TEXT,
  deactivateMessage,
  DENY_TEXT,
  denyText,
  EFFORT_TEXT,
  ENDPOINT_HELP,
  ENDPOINT_TEXT,
  endpointsLine,
  entryConnectionText,
  entryOf,
  forceConfirmMessage,
  forcedBandText,
  forcedRows,
  LMSTUDIO_NOTE,
  MODEL_ID_HINT,
  modelRoutesSummary,
  modelSummaryText,
  modelWatch,
  OVERRIDE_STATUS,
  pricesText,
  needsReauthorization,
  proposedPrice,
  proposedPriceHint,
  routeConnectionLabel,
  routeSteps,
  REGION_TEXT,
  regionReason,
  regionText,
  REJECTION_TEXT,
  RENEW_BLOCK_TEXT,
  RETENTION_TEXT,
  ROUTE_KEYS,
  ROUTE_STEPS,
  ROUTE_TEXT,
  routeConfigText,
  usedByText,
  violationText,
} from './model-labels';

const ENTRY_US = { id: 'e-us', key: 'opus-api', label: 'Opus 5.5 (API diretta)', route: 'anthropic_api', modelId: 'claude-opus-5-5', endpoint: null, region: 'us', active: true } as const;
const ENTRY_EU = { id: 'e-eu', key: 'fable-eu', label: 'Fable su Bedrock', route: 'anthropic_bedrock', modelId: 'eu.anthropic.fable-5-2', endpoint: null, region: 'eu', active: true } as const;

const override = (fields: Partial<ModelOverrideBrief> = {}): ModelOverrideBrief => ({
  id: 'o-1',
  reason: 'Prova sul campo',
  createdBy: 'u-1',
  createdAt: '2026-11-17T09:00:00.000Z',
  expiresAt: '2026-12-17T09:00:00.000Z',
  revokedAt: null,
  status: 'active',
  ...fields,
});

const candidate = (fields: Partial<ModelTaskCandidateState>): ModelTaskCandidateState => ({
  role: 'primary',
  entryId: ENTRY_US.id,
  region: 'us',
  status: 'allowed',
  denyCode: null,
  override: null,
  expiredOverride: null,
  ...fields,
});

const agent = (candidates: ModelTaskCandidateState[], fallback = false): ModelAgentAssignmentResponse => ({
  agent: { key: 'cmo', name: 'CMO', active: true },
  current: {
    id: 'a-1',
    version: 3,
    primary: ENTRY_US,
    fallback: fallback ? ENTRY_EU : null,
    effort: 'high',
    createdBy: 'u-1',
    createdAt: '2026-11-17T09:00:00.000Z',
  },
  version: 3,
  tasks: [
    {
      taskKey: 'cmo.drafting',
      label: 'Bozze di offerte ed email',
      dataClass: 'personal',
      allowedRegions: ['local', 'eu'],
      needs: { structuredOutput: true },
      candidates,
      decision: { allowed: true, denyCode: null },
    },
  ],
});

const violation = (fields: Partial<ModelViolationResponse> = {}): ModelViolationResponse => ({
  taskKey: 'cmo.drafting',
  taskLabel: 'Bozze di offerte ed email',
  dataClass: 'personal',
  entryId: ENTRY_US.id,
  entryKey: ENTRY_US.key,
  entryLabel: ENTRY_US.label,
  region: 'us',
  role: 'primary',
  ...fields,
});

const summary = (fields: Partial<ModelSummaryResponse> = {}): ModelSummaryResponse => ({
  emergencyStopActive: false,
  forcedActive: 0,
  expiringSoon: 0,
  blockedByExpiry: 0,
  deniedByDataClass: 0,
  agentsWithoutModel: 0,
  budget: { configured: true, monthPercent: 0, dayPercent: 0, agentsWithModel: 0 },
  ...fields,
});

describe('parole fisse', () => {
  it('ogni valore dei contratti ha le sue parole', () => {
    for (const value of MODEL_DATA_REGIONS) expect(REGION_TEXT[value]).toBeTruthy();
    for (const value of MODEL_DATA_CLASSES) expect(DATA_CLASS_TEXT[value]).toBeTruthy();
    for (const value of MODEL_ROUTE_VALUES) expect(ROUTE_TEXT[value] && ROUTE_KEYS[value]).toBeTruthy();
    for (const value of MODEL_EFFORT_VALUES) expect(EFFORT_TEXT[value]).toBeTruthy();
    for (const value of MODEL_RETENTION_VALUES) expect(RETENTION_TEXT[value]).toBeTruthy();
    for (const value of MODEL_CANDIDATE_REJECTIONS) expect(REJECTION_TEXT[value]).toBeTruthy();
    for (const value of MODEL_DENY_CODE_VALUES) expect(DENY_TEXT[value]).toBeTruthy();
    for (const value of MODEL_OVERRIDE_STATUSES) expect(OVERRIDE_STATUS[value].label).toBeTruthy();
    for (const value of MODEL_OVERRIDE_RENEW_BLOCKS) expect(RENEW_BLOCK_TEXT[value]).toBeTruthy();
    for (const value of MODEL_CALL_STATUSES) expect(CALL_STATUS[value].text).toBeTruthy();
  });

  it('regioni e classi come le chiede il proprietario', () => {
    expect([REGION_TEXT.us, REGION_TEXT.eu, REGION_TEXT.local]).toEqual(['Stati Uniti', 'UE', 'locale']);
    expect(DATA_CLASS_TEXT).toEqual({ public: 'pubblici', internal: 'interni, senza dati personali', confidential: 'riservati', personal: 'personali' });
    expect(ROUTE_TEXT).toEqual({
      anthropic_api: 'API diretta di Anthropic',
      anthropic_bedrock: 'Claude su AWS Bedrock',
      openai: 'API di OpenAI',
      openrouter: 'OpenRouter (aggregatore)',
      lmstudio: 'LM Studio (modelli locali)',
      openai_chatgpt: 'ChatGPT con l’abbonamento',
    });
    expect(regionText(null)).toBe('regione non calcolabile');
  });

  it('le chiavi delle strade sono solo nomi, mai valori', () => {
    expect(ROUTE_KEYS.anthropic_api).toBe('ANTHROPIC_API_KEY');
    expect(ROUTE_KEYS.anthropic_bedrock).toMatch(/^AWS_REGION/);
  });

  it('codice di rifiuto sconosciuto detto per quello che è', () => {
    expect(denyText('EMERGENCY_STOP')).toBe("l'arresto di emergenza è attivo");
    expect(denyText('NUOVO_CODICE')).toMatch(/NUOVO_CODICE/);
    expect(denyText(null)).toBe('—');
    expect(denyText('constructor')).toMatch(/senza descrizione/);
  });

  it('collegamento: sì, no, non ancora noto; mai valori', () => {
    expect(connectionLine({ route: 'anthropic_api', configured: 'unknown', declaredAt: null })).toMatch(/non l’ha ancora dichiarata/);
    expect(connectionLine({ route: 'anthropic_api', configured: 'yes', declaredAt: '2026-11-17T08:00:00.000Z' })).toMatch(/ha le chiavi.*17 nov 2026/);
    expect(connectionLine({ route: 'anthropic_bedrock', configured: 'no', declaredAt: '2026-11-17T08:00:00.000Z' })).toMatch(/non ha le chiavi/);
  });
});

describe('esiti per compito', () => {
  it('ammesso, forzato fino al …, negato perché …', () => {
    expect(candidateText(candidate({})).label).toBe('Ammesso');
    const forced = candidateText(candidate({ status: 'forced', override: override() }));
    expect(forced.label).toBe('Forzato fino al 17 dic 2026, 10:00');
    expect(forced.tone).toBe('orange');
    const denied = candidateText(candidate({ status: 'denied', denyCode: 'MODEL_DATA_CLASS_DENIED', expiredOverride: override({ status: 'expired' }) }));
    expect(denied.label).toBe('Negato');
    expect(denied.text).toMatch(/^Negato perché la classe dei dati.*La forzatura è scaduta il 17 dic 2026/);
  });

  it('forzate e bloccate dalla scadenza, dalla più vicina alla scadenza', () => {
    const item = agent(
      [
        candidate({ status: 'forced', override: override({ id: 'o-late', expiresAt: '2026-12-20T09:00:00.000Z' }) }),
        candidate({ role: 'fallback', entryId: ENTRY_EU.id, status: 'forced', override: override({ id: 'o-soon', expiresAt: '2026-12-01T09:00:00.000Z' }) }),
      ],
      true,
    );
    expect(forcedRows([item]).map((row) => row.override.id)).toEqual(['o-soon', 'o-late']);
    expect(agentHasForced(item)).toBe(true);
    expect(entryOf(item, ENTRY_EU.id)?.label).toBe(ENTRY_EU.label);
    expect(entryOf(item, 'altro')).toBeNull();
    expect(forcedBandText({ forcedActive: 2, items: [item] })).toBe('2 forzature attive: la prima scade il 1 dic 2026, 10:00.');
    expect(forcedBandText({ forcedActive: 0, items: [item] })).toBeNull();

    const blocked = agent([candidate({ status: 'denied', denyCode: 'MODEL_DATA_CLASS_DENIED', expiredOverride: override({ status: 'expired' }) })]);
    expect(blockedRows([blocked])).toHaveLength(1);
    expect(agentHasForced(blocked)).toBe(false);
    expect(blockedBandText(1)).toMatch(/^1 forzatura scaduta oggi blocca le chiamate/);
    expect(blockedBandText(0)).toBeNull();
  });
});

describe('violazioni e forzatura', () => {
  it('ogni violazione dice compito, dati, modello e dove li tratterebbe', () => {
    expect(violationText(violation())).toBe(
      'Bozze di offerte ed email: dati personali. Il modello Opus 5.5 (API diretta) (voce principale) li tratterebbe negli Stati Uniti, e la classe dei dati non lo ammette.',
    );
    expect(violationText(violation({ region: null, role: 'fallback' }))).toMatch(/voce di riserva\) li tratterebbe in una regione che il sistema non sa calcolare/);
  });

  it('la seconda conferma ripete compito, dati, modello, regione, durata, audit e limiti', () => {
    const text = forceConfirmMessage('CMO', [violation(), violation({ taskKey: 'cmo.mail_triage', taskLabel: 'Smistamento della posta in arrivo', role: 'fallback' })]);
    expect(text).toContain('Bozze di offerte ed email (dati personali) con Opus 5.5 (API diretta), voce principale, regione Stati Uniti');
    expect(text).toContain('Smistamento della posta in arrivo (dati personali)');
    expect(text).toMatch(/30 giorni/);
    expect(text).toMatch(/audit/);
    expect(text).toMatch(/DPA/);
    expect(text).toMatch(/valutazione d’impatto/);
  });
});

describe('riepiloghi', () => {
  it('Home: niente se tutto va bene; scadute prima, in scadenza dopo', () => {
    expect(modelWatch(summary())).toBeNull();
    expect(modelWatch(summary({ forcedActive: 3 }))).toBeNull();
    const blocked = modelWatch(summary({ blockedByExpiry: 2, expiringSoon: 1 }));
    expect(blocked).toMatchObject({ title: 'Modelli: forzature scadute', tone: 'danger' });
    expect(blocked?.detail).toBe('2 forzature scadute bloccano le chiamate di un compito');
    expect(modelWatch(summary({ expiringSoon: 1 }))).toMatchObject({ title: 'Modelli: forzature in scadenza', tone: 'warning', detail: '1 forzatura scade entro 7 giorni' });
  });

  it('Impostazioni: solo numeri veri, in parole', () => {
    expect(modelSummaryText(summary())).toBe('Nessuna forzatura attiva');
    expect(modelSummaryText(summary({ forcedActive: 2, blockedByExpiry: 1, expiringSoon: 1, agentsWithoutModel: 5 }))).toBe(
      '2 forzature attive, 1 scaduta che blocca, 1 in scadenza entro 7 giorni, 5 agenti senza modello',
    );
  });
});

describe('catalogo', () => {
  it('prezzi come stringhe dell\'API con la virgola, valuta e data; nessun calcolo', () => {
    expect(pricesText({ inputPricePerMTok: '3.00', outputPricePerMTok: '15.1234', priceCurrency: 'USD', pricesAsOf: '2026-11-17' })).toBe(
      '3,00 USD in ingresso, 15,1234 USD in uscita per milione di token, prezzi al 17 nov 2026',
    );
  });

  it('chi la usa e conferma di disattivazione che dice se è in uso', () => {
    expect(usedByText([])).toBe('Nessun agente');
    expect(usedByText([{ agentKey: 'cmo', role: 'primary' }, { agentKey: 'rnd', role: 'fallback' }])).toBe('CMO (principale), Ricerca (di riserva)');
    expect(deactivateMessage('Opus', [])).toMatch(/non è usata da nessun agente/);
    expect(deactivateMessage('Opus', [{ agentKey: 'cto', role: 'primary' }])).toMatch(/è usata da CTO \(principale\): da adesso le loro chiamate/);
  });
});

describe('strade compatibili OpenAI', () => {
  it('endpoint, esempi di identificativo, passi e note: in parole, mai valori segreti', () => {
    for (const value of MODEL_ENDPOINT_VALUES) expect(ENDPOINT_TEXT[value]).toBeTruthy();
    expect(ENDPOINT_TEXT).toEqual({ global: 'Globale (Stati Uniti)', eu: 'Europeo (UE)' });
    for (const value of MODEL_ROUTE_VALUES) {
      expect(MODEL_ID_HINT[value]).toBeTruthy();
      expect(ROUTE_STEPS[value].length).toBeGreaterThan(0);
    }
    expect(MODEL_ID_HINT.openai).toMatch(/gpt-5\.1/);
    expect(MODEL_ID_HINT.openrouter).toMatch(/openai\/gpt-5\.1.*anthropic\/claude-opus-5-5/);
    expect(MODEL_ID_HINT.lmstudio).toMatch(/caricato in LM Studio/);
    expect(ENDPOINT_HELP.openai).toMatch(/OPENAI_EU_API_KEY.*idonei.*10%/);
    expect(ENDPOINT_HELP.openrouter).toMatch(/Business o Enterprise/);
    expect(ROUTE_STEPS.openai.join(' ')).toMatch(/OPENAI_API_KEY.*OPENAI_EU_API_KEY/);
    expect(ROUTE_STEPS.openrouter.join(' ')).toMatch(/OPENROUTER_API_KEY/);
    expect(ROUTE_STEPS.lmstudio.join(' ')).toMatch(/scheda Developer.*LMSTUDIO_BASE_URL=http:\/\/127\.0\.0\.1:1234\/v1.*stesso computer/);
    expect(CHATGPT_NOTE).toBe(
      "Il piano ChatGPT si può collegare con “Sign in with ChatGPT” (strada “ChatGPT con l’abbonamento”); la chiave dell'API di OpenAI resta un'altra strada, a consumo.",
    );
    expect(CLAUDE_PLAN_NOTE).toBe(
      "L'abbonamento a Claude (Pro, Max) non si collega: i termini di Anthropic ne vietano l'uso nelle applicazioni di terzi. Per Claude usa l'API diretta o Bedrock.",
    );
    expect(LMSTUDIO_NOTE).toMatch(/Mac del worker.*locale/);
    const all = JSON.stringify([ROUTE_STEPS, ROUTE_KEYS, ENDPOINT_HELP, MODEL_ID_HINT, CHATGPT_PLAN_NOTES, CHATGPT_REAUTHORIZE_STEPS]);
    expect(all).not.toMatch(/sk-|Bearer|password/i);
    // Nessun percorso completo con il nome utente, nessun valore.
    expect(all).not.toMatch(/\/Users\/|\/home\/|~\/|chatgpt-credentials\.json/);
  });

  it('ChatGPT con l’abbonamento: nota del modulo, esempio di identificativo, passi; nessun nome di modello certo', () => {
    const notes = CHATGPT_PLAN_NOTES.join(' ');
    expect(notes).toMatch(/rientra nel piano ChatGPT del proprietario.*prezzi proposti sono 0 e restano modificabili/);
    expect(notes).toMatch(/anteprima di OpenAI riservata alle app ospitate in locale/);
    expect(notes).toMatch(/uso incluso nel piano finisce, il sistema non riprova con ChatGPT: passa al modello di riserva dell'agente, se ce n'è uno, altrimenti la chiamata non riesce/);
    expect(notes).not.toMatch(/si ferma/);
    expect(notes).toMatch(/Plus e Pro non c'è un accordo sul trattamento dei dati \(DPA\), con Business sì/);
    expect(notes).toMatch(/trattati negli Stati Uniti/);
    expect(MODEL_ID_HINT.openai_chatgpt).toMatch(/slug.*come elencato da OpenAI per il tuo account/);
    expect(MODEL_ID_HINT.openai_chatgpt).not.toMatch(/gpt-\d/);
    expect(ROUTE_STEPS.openai_chatgpt.join(' ')).toMatch(/pnpm chatgpt:setup.*riavvia il worker o attendi/);
    expect(CHATGPT_REAUTHORIZE_STEPS.join(' ')).toMatch(/pnpm chatgpt:setup --riautorizza/);
    expect(routeConfigText({ route: 'openai_chatgpt', endpoint: null, routeConfig: {} })).toBe('Accesso con il piano ChatGPT del proprietario');
  });

  it('prezzo proposto 0 per LM Studio e ChatGPT con l’abbonamento, con il suo perché', () => {
    expect(proposedPrice('lmstudio')).toBe('0');
    expect(proposedPrice('openai_chatgpt')).toBe('0');
    for (const route of ['openai', 'openrouter', 'anthropic_api', 'anthropic_bedrock', '']) {
      expect(proposedPrice(route)).toBeNull();
      expect(proposedPriceHint(route)).toBeNull();
    }
    expect(proposedPriceHint('lmstudio')).toMatch(/gira in locale/);
    expect(proposedPriceHint('openai_chatgpt')).toMatch(/rientra nel piano ChatGPT.*Cambialo/);
  });

  it('regione in parole con il perché, dalla regione dell\'API', () => {
    expect(regionReason({ route: 'openrouter', endpoint: 'global', region: 'us' })).toBe(
      'OpenRouter, indirizzo globale: instrada verso fornitori in tutto il mondo, quindi vale Stati Uniti.',
    );
    expect(regionReason({ route: 'openrouter', endpoint: 'eu', region: 'eu' })).toMatch(/indirizzo europeo.*vale UE/);
    expect(regionReason({ route: 'openai', endpoint: 'eu', region: 'eu' })).toMatch(/regione Europa, quindi vale UE/);
    expect(regionReason({ route: 'openai', endpoint: 'global', region: 'us' })).toMatch(/indirizzo globale.*vale Stati Uniti/);
    expect(regionReason({ route: 'lmstudio', endpoint: null, region: 'local' })).toBe('LM Studio: il modello gira sul Mac del worker, quindi vale locale.');
    expect(regionReason({ route: 'anthropic_api', endpoint: null, region: 'us' })).toMatch(/non offre una regione UE/);
    expect(regionReason({ route: 'anthropic_bedrock', endpoint: null, region: 'eu', routeConfig: { awsRegion: 'eu-central-1' } })).toMatch(/eu-central-1.*vale UE/);
    expect(regionReason({ route: 'openai', endpoint: null, region: null, regionProblem: 'Indica l’endpoint' })).toBe('Regione non calcolabile: Indica l’endpoint');
    expect(regionReason({ route: 'openai_chatgpt', endpoint: null, region: 'us' })).toBe(
      "ChatGPT con l'abbonamento: OpenAI tratta i dati negli Stati Uniti; non c'è un indirizzo europeo per questo accesso.",
    );
  });

  it('configurazione della voce in parole', () => {
    expect(routeConfigText({ route: 'openai', endpoint: 'eu', routeConfig: { endpoint: 'eu' } })).toBe('Endpoint europeo (ue)');
    expect(routeConfigText({ route: 'openrouter', endpoint: 'global', routeConfig: { endpoint: 'global' } })).toBe('Endpoint globale (stati uniti)');
    expect(routeConfigText({ route: 'anthropic_bedrock', endpoint: null, routeConfig: { awsRegion: 'eu-west-1' } })).toBe('Regione AWS eu-west-1');
    expect(routeConfigText({ route: 'lmstudio', endpoint: null, routeConfig: {} })).toBe('Server locale del worker');
    expect(routeConfigText({ route: 'anthropic_api', endpoint: null, routeConfig: {} })).toBeNull();
  });

  it('collegamento della voce: OpenAI europeo con la sola chiave globale ⇒ strada configurata, endpoint europeo no', () => {
    const eu = entryConnectionText({ route: 'openai', endpoint: 'eu', connection: { route: 'yes', endpoint: 'no', reauthorizationRequired: false } });
    expect(eu.label).toBe('Strada configurata, endpoint europeo no');
    expect(eu.text).toMatch(/OPENAI_EU_API_KEY/);
    expect(entryConnectionText({ route: 'openrouter', endpoint: 'eu', connection: { route: 'yes', endpoint: 'yes', reauthorizationRequired: false } }).label).toBe('Collegata');
    expect(entryConnectionText({ route: 'lmstudio', endpoint: null, connection: { route: 'yes', endpoint: null, reauthorizationRequired: false } }).label).toBe('Collegata');
    expect(entryConnectionText({ route: 'lmstudio', endpoint: null, connection: { route: 'no', endpoint: null, reauthorizationRequired: false } }).label).toBe('Strada non configurata');
    expect(entryConnectionText({ route: 'openai', endpoint: 'global', connection: { route: 'unknown', endpoint: 'unknown', reauthorizationRequired: false } }).label).toBe('Non ancora noto');
    expect(entryConnectionText({ route: 'openai', endpoint: 'global', connection: { route: 'yes', endpoint: 'unknown', reauthorizationRequired: false } }).label).toBe('Endpoint non noto');
  });

  it('collegamento della voce ChatGPT con l’abbonamento: autorizzato, da riautorizzare, non configurato', () => {
    const of = (route: 'yes' | 'no' | 'unknown', reauthorizationRequired: boolean) =>
      entryConnectionText({ route: 'openai_chatgpt', endpoint: null, connection: { route, endpoint: null, reauthorizationRequired } });
    expect(of('yes', false)).toMatchObject({ label: 'Autorizzato', tone: 'success' });
    expect(of('yes', true)).toMatchObject({ label: 'Da riautorizzare', tone: 'danger' });
    expect(of('yes', true).text).toMatch(/pnpm chatgpt:setup --riautorizza nel tuo terminale/);
    expect(of('no', false)).toMatchObject({ label: 'Non configurato', tone: 'neutral' });
    expect(of('no', false).text).toBe('Esegui pnpm chatgpt:setup nel tuo terminale, poi riavvia o attendi il worker.');
    expect(of('unknown', false).label).toBe('Non ancora noto');
  });

  it('stato della strada ChatGPT con l’abbonamento: etichette, frasi, passi, riepilogo e stato onesto', () => {
    const at = '2026-11-17T08:00:00.000Z';
    const row = (configured: 'yes' | 'no' | 'unknown', reauthorizationRequired: boolean): ModelConnectionResponse['routes'][number] => ({
      route: 'openai_chatgpt',
      configured,
      endpoints: [],
      reauthorizationRequired,
      declaredAt: configured === 'unknown' ? null : at,
    });
    expect(routeConnectionLabel(row('yes', false))).toEqual({ label: 'Autorizzato', tone: 'success' });
    expect(routeConnectionLabel(row('yes', true))).toEqual({ label: 'Da riautorizzare', tone: 'danger' });
    expect(routeConnectionLabel(row('no', false))).toEqual({ label: 'Non configurato', tone: 'neutral' });
    expect(routeConnectionLabel(row('unknown', false))).toEqual({ label: 'Non ancora noto', tone: 'neutral' });
    // Segno incoerente su una strada non configurata: resta «Non configurato».
    expect(routeConnectionLabel(row('no', true)).label).toBe('Non configurato');
    expect(routeConnectionLabel({ route: 'openai', configured: 'yes', reauthorizationRequired: true })).toEqual({ label: 'Configurata', tone: 'success' });
    expect(needsReauthorization(row('yes', true))).toBe(true);
    expect(needsReauthorization({ route: 'lmstudio', configured: 'yes', reauthorizationRequired: true })).toBe(false);

    expect(connectionLine(row('yes', false))).toMatch(/accesso valido con il piano ChatGPT.*17 nov 2026/);
    expect(connectionLine(row('yes', true))).toMatch(/rifiutato il rinnovo.*pnpm chatgpt:setup --riautorizza nel tuo terminale/);
    expect(connectionLine(row('no', false))).toMatch(/esegui pnpm chatgpt:setup nel tuo terminale, poi riavvia o attendi il worker/);
    expect(routeSteps(row('yes', true))).toBe(CHATGPT_REAUTHORIZE_STEPS);
    expect(routeSteps(row('no', false))).toBe(ROUTE_STEPS.openai_chatgpt);

    const connection = (routes: ModelConnectionResponse['routes']): ModelConnectionResponse => ({ emergencyStopActive: false, routes });
    expect(modelRoutesSummary(connection([row('yes', true)]))).toBe('strade dei modelli configurate nel worker: ChatGPT con l’abbonamento (da riautorizzare)');
    expect(modelRoutesSummary(connection([row('yes', false)]))).toBe('strade dei modelli configurate nel worker: ChatGPT con l’abbonamento (autorizzato)');
    expect(chatgptHonestStatus(connection([row('yes', true)]))).toMatchObject({ label: 'Da riautorizzare', text: expect.stringMatching(/--riautorizza/) });
    expect(chatgptHonestStatus(connection([row('no', false)]))?.text).toMatch(/esegui pnpm chatgpt:setup nel tuo terminale/);
    expect(chatgptHonestStatus(connection([row('yes', false)]))?.label).toBe('Autorizzato');
    expect(chatgptHonestStatus(null)).toBeNull();
    expect(chatgptHonestStatus(connection([]))).toBeNull();
  });

  it('«Da guardare»: ChatGPT da riautorizzare solo se una sua voce attiva è assegnata a un agente', () => {
    const at = '2026-11-17T08:00:00.000Z';
    const connection = (reauthorizationRequired: boolean): ModelConnectionResponse => ({
      emergencyStopActive: false,
      routes: [{ route: 'openai_chatgpt', configured: 'yes', endpoints: [], reauthorizationRequired, declaredAt: at }],
    });
    const brief = (route: ModelRouteValue, active: boolean) => ({ id: `${route}-${active}`, key: 'k', label: 'Voce', route, modelId: 'm', endpoint: null, region: 'us' as const, active });
    const agent = (name: string, primary: ReturnType<typeof brief>, fallback: ReturnType<typeof brief> | null) =>
      ({
        agent: { key: name.toLowerCase(), name, active: true },
        current: { id: 'a', version: 1, primary, fallback, effort: 'medium', createdBy: 'u', createdAt: at },
        version: 1,
        tasks: [],
      }) as ModelAgentAssignmentResponse;
    const none = { items: [{ agent: { key: 'ceo', name: 'CEO', active: true }, current: null, version: 0, tasks: [] }] as ModelAgentAssignmentResponse[] };
    const cto = { items: [agent('CTO', brief('openai_chatgpt', true), null)] };
    const onlyInactive = { items: [agent('CTO', brief('openai_chatgpt', false), null)] };
    const asFallback = { items: [agent('CTO', brief('anthropic_api', true), brief('openai_chatgpt', true)), agent('CFO', brief('anthropic_api', true), null)] };

    expect(chatgptReauthorizationWatch(connection(false), cto)).toBeNull();
    expect(chatgptReauthorizationWatch(connection(true), none)).toBeNull();
    expect(chatgptReauthorizationWatch(connection(true), onlyInactive)).toBeNull();
    expect(chatgptReauthorizationWatch(connection(true), cto)).toEqual({
      title: 'ChatGPT da riautorizzare',
      detail: "OpenAI ha rifiutato il rinnovo dell'accesso: le chiamate di CTO su questa strada non partirebbero",
      tone: 'danger',
      meta: 'Esegui pnpm chatgpt:setup --riautorizza nel tuo terminale',
    });
    expect(chatgptReauthorizationWatch(connection(true), asFallback)?.detail).toMatch(/di CTO su/);
  });

  it('stato delle strade: endpoint attivi, LM Studio in parole sue, riepilogo per Impostazioni', () => {
    const at = '2026-11-17T08:00:00.000Z';
    expect(endpointsLine({ route: 'openai', configured: 'yes', endpoints: ['global'] })).toBe(
      'Endpoint attivi: globale sì, europeo no. Le voci con endpoint europeo non partirebbero: manca la chiave del progetto europeo.',
    );
    expect(endpointsLine({ route: 'openrouter', configured: 'yes', endpoints: ['eu', 'global'] })).toMatch(/globale sì, europeo sì\. .*Business o Enterprise/);
    expect(endpointsLine({ route: 'openai', configured: 'unknown', endpoints: [] })).toBe('Endpoint attivi: non ancora noti.');
    expect(endpointsLine({ route: 'lmstudio', configured: 'yes', endpoints: [] })).toBeNull();
    expect(connectionLine({ route: 'lmstudio', configured: 'yes', declaredAt: at })).toMatch(/indirizzo del server locale di LM Studio/);
    expect(connectionLine({ route: 'lmstudio', configured: 'no', declaredAt: at })).toMatch(/non ha un indirizzo valido/);
    const connection = (routes: ModelConnectionResponse['routes']): ModelConnectionResponse => ({ emergencyStopActive: false, routes });
    expect(modelRoutesSummary(connection([{ route: 'openai', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null }]))).toMatch(/non ha ancora dichiarato/);
    expect(modelRoutesSummary(connection([{ route: 'openai', configured: 'no', endpoints: [], reauthorizationRequired: false, declaredAt: at }]))).toBe('nessuna strada dei modelli configurata nel worker');
    expect(
      modelRoutesSummary(
        connection([
          { route: 'anthropic_api', configured: 'yes', endpoints: [], reauthorizationRequired: false, declaredAt: at },
          { route: 'openai', configured: 'yes', endpoints: ['global'], reauthorizationRequired: false, declaredAt: at },
          { route: 'openrouter', configured: 'yes', endpoints: ['eu', 'global'], reauthorizationRequired: false, declaredAt: at },
          { route: 'lmstudio', configured: 'no', endpoints: [], reauthorizationRequired: false, declaredAt: at },
        ]),
      ),
    ).toBe('strade dei modelli configurate nel worker: API diretta di Anthropic, API di OpenAI (solo globale), OpenRouter (aggregatore) (globale ed europeo)');
  });
});

describe('chiamate interrotte (puntata 106)', () => {
  it('un esito in parole per ogni filtro; «Interrotta» distinta da «Fallita» dal solo codice', () => {
    for (const value of MODEL_CALL_OUTCOME_FILTERS) expect(CALL_OUTCOME[value].text).toBeTruthy();
    expect(callOutcomeLabel({ status: 'failed', errorCode: 'INTERRUPTED' }).label).toBe('Interrotta');
    expect(callOutcomeLabel({ status: 'failed', errorCode: 'TIMEOUT' }).label).toBe('Fallita');
    expect(callOutcomeLabel({ status: 'failed', errorCode: null }).label).toBe('Fallita');
    expect(callOutcomeLabel({ status: 'started', errorCode: null }).label).toBe(CALL_STATUS.started.label);
    expect(CALL_OUTCOME.interrupted.text).toMatch(/prenotazione/);
    for (const word of ['superat', 'promoss', 'pass', 'pronto per il rilascio']) expect(CALL_OUTCOME.interrupted.text).not.toContain(word);
  });
});
