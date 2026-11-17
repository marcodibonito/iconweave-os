import {
  MODEL_CALL_STATUSES,
  MODEL_CANDIDATE_REJECTIONS,
  MODEL_DATA_CLASSES,
  MODEL_DATA_REGIONS,
  MODEL_DENY_CODE_VALUES,
  MODEL_EFFORT_VALUES,
  MODEL_OVERRIDE_RENEW_BLOCKS,
  MODEL_OVERRIDE_STATUSES,
  MODEL_RETENTION_VALUES,
  MODEL_ROUTE_VALUES,
  type ModelAgentAssignmentResponse,
  type ModelOverrideBrief,
  type ModelSummaryResponse,
  type ModelTaskCandidateState,
  type ModelViolationResponse,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  agentHasForced,
  blockedBandText,
  blockedRows,
  CALL_STATUS,
  candidateText,
  connectionLine,
  DATA_CLASS_TEXT,
  deactivateMessage,
  DENY_TEXT,
  denyText,
  EFFORT_TEXT,
  entryOf,
  forceConfirmMessage,
  forcedBandText,
  forcedRows,
  modelSummaryText,
  modelWatch,
  OVERRIDE_STATUS,
  pricesText,
  REGION_TEXT,
  regionText,
  REJECTION_TEXT,
  RENEW_BLOCK_TEXT,
  RETENTION_TEXT,
  ROUTE_KEYS,
  ROUTE_TEXT,
  usedByText,
  violationText,
} from './model-labels';

const ENTRY_US = { id: 'e-us', key: 'opus-api', label: 'Opus 5.5 (API diretta)', route: 'anthropic_api', modelId: 'claude-opus-5-5', region: 'us', active: true } as const;
const ENTRY_EU = { id: 'e-eu', key: 'fable-eu', label: 'Fable su Bedrock', route: 'anthropic_bedrock', modelId: 'eu.anthropic.fable-5-2', region: 'eu', active: true } as const;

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
    expect(ROUTE_TEXT).toEqual({ anthropic_api: 'API diretta di Anthropic', anthropic_bedrock: 'Claude su AWS Bedrock' });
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
