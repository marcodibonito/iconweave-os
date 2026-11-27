import { describe, expect, it } from 'vitest';
import {
  ALLOWED_REGIONS,
  assignmentViolations,
  type AssignmentFacts,
  type CatalogEntryFacts,
  CACHE_PRICE_MULTIPLIERS,
  CHATGPT_PLAN_BASE_URL,
  isEndpointRoute,
  isModelRoute,
  isOpenAICompatibleRoute,
  checkLocalModelBaseUrl,
  checkRouteConfig,
  DATA_CLASSES,
  DATA_REGIONS,
  decideModelCall,
  estimateModelCost,
  findModelTask,
  MODEL_AGENT_KEYS,
  MODEL_BASE_URLS,
  MODEL_ID_PATTERN,
  MODEL_ROUTES,
  modelBaseUrl,
  routeEndpoint,
  MODEL_TASK_KEY_PATTERN,
  MODEL_TASKS,
  type ModelCallInput,
  modelRegion,
  OVERRIDE_TTL_DAYS,
  overrideExpiresAt,
  type OverrideFacts,
  parsePricePerMTok,
  regionAllowed,
  tasksOfAgent,
} from '../src/index.js';

// Regole della scelta del modello per agente (scheda D03, classe dei dati con forzatura del proprietario).

const NOW = new Date('2026-11-17T10:00:00.000Z');

const api = (fields: Partial<CatalogEntryFacts> = {}): CatalogEntryFacts => ({
  id: 'voce-api',
  active: true,
  route: 'anthropic_api',
  modelId: 'claude-opus-5-5',
  routeConfig: {},
  capabilities: { structuredOutput: true, maxContextTokens: 1_000_000 },
  ...fields,
});

const bedrockEu = (fields: Partial<CatalogEntryFacts> = {}): CatalogEntryFacts => ({
  id: 'voce-bedrock-eu',
  active: true,
  route: 'anthropic_bedrock',
  modelId: 'anthropic.claude-opus-5-5',
  routeConfig: { awsRegion: 'eu-central-1' },
  capabilities: { structuredOutput: true, maxContextTokens: 1_000_000 },
  ...fields,
});

const assignment = (fields: Partial<AssignmentFacts> = {}): AssignmentFacts => ({
  id: 'assegnazione-1',
  version: 1,
  primaryEntryId: 'voce-api',
  fallbackEntryId: null,
  effort: 'medium',
  ...fields,
});

const override = (fields: Partial<OverrideFacts> = {}): OverrideFacts => ({
  id: 'forzatura-1',
  agentKey: 'cmo',
  taskKey: 'cmo.drafting',
  entryId: 'voce-api',
  expiresAt: new Date(NOW.getTime() + 60_000),
  revokedAt: null,
  ...fields,
});

const input = (fields: Partial<ModelCallInput> = {}): ModelCallInput => ({
  emergencyStopActive: false,
  agentKey: 'rnd',
  agent: { active: true },
  taskKey: 'rnd.research',
  assignment: assignment(),
  entries: [api(), bedrockEu()],
  overrides: [],
  now: NOW,
  ...fields,
});

describe('classi dei dati e regioni', () => {
  const expected: Record<string, Record<string, boolean>> = {
    public: { local: true, eu: true, us: true },
    internal: { local: true, eu: true, us: true },
    confidential: { local: true, eu: true, us: false },
    personal: { local: true, eu: true, us: false },
  };
  for (const dataClass of DATA_CLASSES) {
    for (const region of DATA_REGIONS) {
      it(`${dataClass} × ${region} ⇒ ${expected[dataClass]?.[region] ? 'ammessa' : 'negata'}`, () => {
        expect(regionAllowed(dataClass, region)).toBe(expected[dataClass]?.[region]);
      });
    }
    it(`${dataClass} × regione sconosciuta ⇒ negata`, () => {
      expect(regionAllowed(dataClass, null)).toBe(false);
    });
  }

  it('ordine di delicatezza e tabella completa', () => {
    expect(DATA_CLASSES).toEqual(['public', 'internal', 'confidential', 'personal']);
    expect(DATA_REGIONS).toEqual(['local', 'eu', 'us']);
    expect(Object.keys(ALLOWED_REGIONS).sort()).toEqual([...DATA_CLASSES].sort());
  });
});

describe('compiti', () => {
  it('registro iniziale con agente e classe dei dati fissati dal codice', () => {
    expect(
      Object.entries(MODEL_TASKS).map(([key, t]) => [key, t.agentKey, t.dataClass, t.needs.structuredOutput]),
    ).toEqual([
      ['ceo.briefing', 'ceo', 'confidential', true],
      ['ceo.evening_report', 'ceo', 'confidential', true],
      ['ceo.offer_assessment', 'ceo', 'confidential', true],
      ['cfo.commentary', 'cfo', 'confidential', true],
      ['cfo.offer_review', 'cfo', 'confidential', true],
      ['cmo.mail_triage', 'cmo', 'personal', true],
      ['cmo.lead_qualification', 'cmo', 'personal', true],
      ['cmo.offer_draft', 'cmo', 'confidential', true],
      ['cmo.drafting', 'cmo', 'personal', false],
      ['cto.coding', 'cto', 'internal', false],
      ['cto.system_report', 'cto', 'internal', true],
      ['cto.offer_estimate', 'cto', 'confidential', true],
      ['rnd.weekly_review', 'rnd', 'confidential', true],
      ['rnd.initiative_dossier', 'rnd', 'confidential', true],
      ['cmo.initiative_review', 'cmo', 'confidential', true],
      ['cto.initiative_review', 'cto', 'confidential', true],
      ['cfo.initiative_review', 'cfo', 'confidential', true],
      ['ceo.initiative_recommendation', 'ceo', 'confidential', true],
      ['ceo.task_planning', 'ceo', 'confidential', true],
      ['ceo.task_update', 'ceo', 'confidential', true],
      ['cfo.task_update', 'cfo', 'confidential', true],
      ['cmo.task_update', 'cmo', 'confidential', true],
      ['cto.task_update', 'cto', 'confidential', true],
      ['rnd.task_update', 'rnd', 'confidential', true],
      ['rnd.research', 'rnd', 'public', false],
    ]);
  });

  it('ogni chiave ha il formato del database e comincia con il suo agente', () => {
    for (const [key, task] of Object.entries(MODEL_TASKS)) {
      expect(key).toMatch(MODEL_TASK_KEY_PATTERN);
      expect(key.split('.')[0]).toBe(task.agentKey);
      expect(task.label.trim()).not.toBe('');
    }
  });

  it('compiti per agente, in ordine; notifier non ne ha', () => {
    expect(tasksOfAgent('cmo').map((t) => t.key)).toEqual(['cmo.drafting', 'cmo.initiative_review', 'cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cmo.task_update']);
    expect(tasksOfAgent('cto').map((t) => t.key)).toEqual(['cto.coding', 'cto.initiative_review', 'cto.offer_estimate', 'cto.system_report', 'cto.task_update']);
    expect(tasksOfAgent('notifier')).toEqual([]);
    expect(tasksOfAgent('sconosciuto')).toEqual([]);
    expect(MODEL_AGENT_KEYS).toEqual(['ceo', 'cfo', 'cmo', 'cto', 'rnd']);
  });

  it('cerca solo chiavi proprie', () => {
    expect(findModelTask('__proto__')).toBeNull();
    expect(findModelTask('toString')).toBeNull();
    expect(findModelTask('rnd.research')?.dataClass).toBe('public');
  });

  it('una copia restituita non cambia il registro', () => {
    const task = findModelTask('cmo.mail_triage');
    if (task) task.needs.structuredOutput = false;
    expect(MODEL_TASKS['cmo.mail_triage'].needs.structuredOutput).toBe(true);
  });
});

describe('regione calcolata', () => {
  it('API diretta ⇒ Stati Uniti', () => {
    expect(modelRegion('anthropic_api', 'claude-opus-5-5', {})).toBe('us');
  });

  it('API diretta con configurazione ⇒ voce inutilizzabile', () => {
    expect(modelRegion('anthropic_api', 'claude-opus-5-5', { awsRegion: 'eu-central-1' })).toBeNull();
  });

  const bedrock: Array<[string, string, 'eu' | 'us' | null]> = [
    ['eu-central-1', 'anthropic.claude-opus-5-5', 'eu'],
    ['eu-west-3', 'anthropic.claude-sonnet-5-5', 'eu'],
    ['eu-central-1', 'eu.anthropic.claude-opus-5-5', 'eu'],
    ['eu-central-1', 'global.anthropic.claude-opus-5-5', 'us'],
    ['eu-central-1', 'us.anthropic.claude-opus-5-5', 'us'],
    ['eu-central-1', 'apac.anthropic.claude-opus-5-5', 'us'],
    ['eu-central-1', 'xx.anthropic.claude-opus-5-5', 'us'],
    ['eu-central-1', 'claude-opus-5-5', 'us'],
    ['eu-central-1', 'eu.claude-opus-5-5', 'us'],
    ['eu-central-1', 'anthropic.', 'us'],
    ['us-east-1', 'anthropic.claude-opus-5-5', 'us'],
    ['us-east-1', 'eu.anthropic.claude-opus-5-5', 'us'],
    ['ap-southeast-2', 'anthropic.claude-opus-5-5', 'us'],
  ];
  for (const [awsRegion, modelId, region] of bedrock) {
    it(`Bedrock ${awsRegion} · ${modelId} ⇒ ${region}`, () => {
      expect(modelRegion('anthropic_bedrock', modelId, { awsRegion })).toBe(region);
    });
  }

  it('Bedrock senza regione, con regione malformata o con campi in più ⇒ inutilizzabile', () => {
    expect(modelRegion('anthropic_bedrock', 'anthropic.claude-opus-5-5', {})).toBeNull();
    expect(modelRegion('anthropic_bedrock', 'anthropic.claude-opus-5-5', { awsRegion: 'europa' })).toBeNull();
    expect(modelRegion('anthropic_bedrock', 'anthropic.claude-opus-5-5', { awsRegion: 'eu-central-1', x: 1 })).toBeNull();
    expect(modelRegion('anthropic_bedrock', 'anthropic.claude-opus-5-5', null)).toBeNull();
    expect(modelRegion('anthropic_bedrock', 'anthropic.claude-opus-5-5', ['eu-central-1'])).toBeNull();
  });

  it('strada sconosciuta o identificativo malformato ⇒ nessuna regione', () => {
    expect(modelRegion('azure_openai', 'gpt-6', {})).toBeNull();
    expect(modelRegion('openai', 'gpt-6', {})).toBeNull();
    expect(modelRegion('anthropic_api', '', {})).toBeNull();
    expect(modelRegion('anthropic_api', 'modello con spazi', {})).toBeNull();
  });

  it('controllo della configurazione con il campo esatto', () => {
    expect(checkRouteConfig('anthropic_bedrock', { awsRegion: 'eu-central-1' })).toEqual({
      ok: true,
      config: { awsRegion: 'eu-central-1' },
    });
    expect(checkRouteConfig('anthropic_bedrock', { awsRegion: 'eu-central-1', apiKey: 'x' })).toMatchObject({
      ok: false,
      field: 'routeConfig.apiKey',
    });
    expect(checkRouteConfig('anthropic_api', { x: 1 })).toMatchObject({ ok: false, field: 'routeConfig.x' });
    expect(checkRouteConfig('altro', {})).toMatchObject({ ok: false, field: 'route' });
  });
});

describe('forzatura', () => {
  it('scade dopo 30 giorni esatti (720 ore), anche a cavallo del cambio d’ora', () => {
    expect(OVERRIDE_TTL_DAYS).toBe(30);
    const created = new Date('2026-10-10T08:00:00.000Z');
    expect(overrideExpiresAt(created).toISOString()).toBe('2026-11-09T08:00:00.000Z');
  });
});

describe('decisione su una chiamata', () => {
  it('arresto di emergenza ⇒ negata prima di tutto', () => {
    const decision = decideModelCall(input({ emergencyStopActive: true, agent: null, taskKey: 'x' }));
    expect(decision).toMatchObject({ allowed: false, code: 'EMERGENCY_STOP' });
  });

  it('agente assente o disattivo ⇒ AGENT_INACTIVE', () => {
    expect(decideModelCall(input({ agent: null }))).toMatchObject({ allowed: false, code: 'AGENT_INACTIVE' });
    expect(decideModelCall(input({ agent: { active: false } }))).toMatchObject({ allowed: false, code: 'AGENT_INACTIVE' });
  });

  it('compito sconosciuto o di un altro agente', () => {
    expect(decideModelCall(input({ taskKey: 'rnd.altro' }))).toMatchObject({ allowed: false, code: 'TASK_UNKNOWN', task: null });
    expect(decideModelCall(input({ taskKey: '__proto__' }))).toMatchObject({ allowed: false, code: 'TASK_UNKNOWN' });
    expect(decideModelCall(input({ taskKey: 'cmo.drafting' }))).toMatchObject({ allowed: false, code: 'TASK_NOT_OF_AGENT' });
  });

  it('nessuna assegnazione ⇒ MODEL_NOT_ASSIGNED', () => {
    expect(decideModelCall(input({ assignment: null }))).toMatchObject({ allowed: false, code: 'MODEL_NOT_ASSIGNED' });
  });

  it('dati pubblici, API diretta ⇒ ammessa con il solo principale e il livello di ragionamento', () => {
    const decision = decideModelCall(input());
    expect(decision).toEqual({
      allowed: true,
      task: findModelTask('rnd.research'),
      assignmentId: 'assegnazione-1',
      effort: 'medium',
      candidates: [
        {
          role: 'primary',
          attempt: 1,
          entryId: 'voce-api',
          route: 'anthropic_api',
          modelId: 'claude-opus-5-5',
          routeConfig: {},
          region: 'us',
          forcedBy: null,
        },
      ],
      rejected: [],
    });
  });

  it('voce principale disattivata o non letta ⇒ MODEL_INACTIVE', () => {
    expect(decideModelCall(input({ entries: [api({ active: false })] }))).toMatchObject({
      allowed: false,
      code: 'MODEL_INACTIVE',
    });
    expect(decideModelCall(input({ entries: [] }))).toMatchObject({ allowed: false, code: 'MODEL_INACTIVE' });
  });

  it('regione non calcolabile ⇒ MODEL_REGION_UNKNOWN', () => {
    const decision = decideModelCall(input({ entries: [api({ route: 'openai' })] }));
    expect(decision).toMatchObject({ allowed: false, code: 'MODEL_REGION_UNKNOWN' });
  });

  it('compito con risposta strutturata e voce senza ⇒ MODEL_CAPABILITY_MISSING', () => {
    const decision = decideModelCall(
      input({
        agentKey: 'cmo',
        taskKey: 'cmo.mail_triage',
        assignment: assignment({ primaryEntryId: 'voce-bedrock-eu' }),
        entries: [bedrockEu({ capabilities: { structuredOutput: false, maxContextTokens: 200_000 } })],
      }),
    );
    expect(decision).toMatchObject({ allowed: false, code: 'MODEL_CAPABILITY_MISSING' });
  });

  it('CTO con due compiti: rapporto tecnico (dati interni, risposta strutturata) ammesso negli Stati Uniti', () => {
    const report = decideModelCall(input({ agentKey: 'cto', taskKey: 'cto.system_report' }));
    expect(report).toMatchObject({ allowed: true, task: { key: 'cto.system_report', dataClass: 'internal' } });
    expect(report.allowed && report.candidates.map((c) => [c.entryId, c.region, c.forcedBy])).toEqual([['voce-api', 'us', null]]);
    // Stessa voce senza risposta strutturata: il rapporto no, il lavoro sul codice sì.
    const plain = [api({ capabilities: { structuredOutput: false, maxContextTokens: 1_000_000 } })];
    expect(decideModelCall(input({ agentKey: 'cto', taskKey: 'cto.system_report', entries: plain }))).toMatchObject({
      allowed: false,
      code: 'MODEL_CAPABILITY_MISSING',
    });
    expect(decideModelCall(input({ agentKey: 'cto', taskKey: 'cto.coding', entries: plain }))).toMatchObject({ allowed: true });
    // Il compito resta del CTO: chiesto da un altro agente è negato.
    expect(decideModelCall(input({ agentKey: 'cfo', taskKey: 'cto.system_report' }))).toMatchObject({
      allowed: false,
      code: 'TASK_NOT_OF_AGENT',
    });
  });

  it('dati personali verso gli Stati Uniti senza forzatura ⇒ MODEL_DATA_CLASS_DENIED', () => {
    const decision = decideModelCall(input({ agentKey: 'cmo', taskKey: 'cmo.drafting' }));
    expect(decision).toEqual({
      allowed: false,
      code: 'MODEL_DATA_CLASS_DENIED',
      task: findModelTask('cmo.drafting'),
      rejected: [{ role: 'primary', entryId: 'voce-api', code: 'MODEL_DATA_CLASS_DENIED', region: 'us' }],
    });
  });

  it('dati riservati verso Bedrock in UE ⇒ ammessa senza forzatura', () => {
    const decision = decideModelCall(
      input({ agentKey: 'cfo', taskKey: 'cfo.commentary', assignment: assignment({ primaryEntryId: 'voce-bedrock-eu' }) }),
    );
    expect(decision.allowed && decision.candidates.map((c) => [c.entryId, c.region, c.forcedBy])).toEqual([
      ['voce-bedrock-eu', 'eu', null],
    ]);
  });

  describe('forzatura del proprietario', () => {
    const personal = (overrides: OverrideFacts[], now = NOW) =>
      decideModelCall(input({ agentKey: 'cmo', taskKey: 'cmo.drafting', overrides, now }));

    it('valida ⇒ candidato ammesso e segnato con la forzatura', () => {
      const decision = personal([override()]);
      expect(decision.allowed && decision.candidates.map((c) => [c.entryId, c.forcedBy])).toEqual([['voce-api', 'forzatura-1']]);
    });

    it('scaduta (anche all’istante esatto della scadenza) ⇒ negata', () => {
      expect(personal([override({ expiresAt: NOW })])).toMatchObject({ allowed: false, code: 'MODEL_DATA_CLASS_DENIED' });
      expect(personal([override({ expiresAt: new Date(NOW.getTime() - 1) })])).toMatchObject({ allowed: false });
      expect(personal([override({ expiresAt: new Date(NOW.getTime() + 1) })]).allowed).toBe(true);
    });

    it('revocata ⇒ negata', () => {
      expect(personal([override({ revokedAt: new Date(NOW.getTime() - 1000) })])).toMatchObject({
        allowed: false,
        code: 'MODEL_DATA_CLASS_DENIED',
      });
    });

    it('di un’altra voce, di un altro compito o di un altro agente ⇒ non vale', () => {
      expect(personal([override({ entryId: 'voce-bedrock-eu' })]).allowed).toBe(false);
      expect(personal([override({ taskKey: 'cmo.mail_triage' })]).allowed).toBe(false);
      expect(personal([override({ agentKey: 'cfo' })]).allowed).toBe(false);
    });

    it('con più forzature valide sceglie la più lontana dalla scadenza', () => {
      const decision = personal([
        override({ id: 'vecchia', expiresAt: new Date(NOW.getTime() + 1000) }),
        override({ id: 'nuova', expiresAt: new Date(NOW.getTime() + 5000) }),
        override({ id: 'revocata', expiresAt: new Date(NOW.getTime() + 9000), revokedAt: NOW }),
      ]);
      expect(decision.allowed && decision.candidates[0]?.forcedBy).toBe('nuova');
    });

    it('non supera l’arresto di emergenza né le capacità mancanti', () => {
      expect(
        decideModelCall(input({ agentKey: 'cmo', taskKey: 'cmo.drafting', overrides: [override()], emergencyStopActive: true })),
      ).toMatchObject({ allowed: false, code: 'EMERGENCY_STOP' });
      const triage = decideModelCall(
        input({
          agentKey: 'cmo',
          taskKey: 'cmo.mail_triage',
          entries: [api({ capabilities: { structuredOutput: false, maxContextTokens: 1 } })],
          overrides: [override({ taskKey: 'cmo.mail_triage' })],
        }),
      );
      expect(triage).toMatchObject({ allowed: false, code: 'MODEL_CAPABILITY_MISSING' });
    });
  });

  describe('riserva', () => {
    it('ammessa ⇒ due candidati, principale poi riserva', () => {
      const decision = decideModelCall(input({ assignment: assignment({ fallbackEntryId: 'voce-bedrock-eu' }) }));
      expect(decision.allowed && decision.candidates.map((c) => [c.role, c.attempt, c.entryId])).toEqual([
        ['primary', 1, 'voce-api'],
        ['fallback', 2, 'voce-bedrock-eu'],
      ]);
    });

    it('la riserva che la classe non ammette si scarta; la principale resta', () => {
      const decision = decideModelCall(
        input({
          agentKey: 'cmo',
          taskKey: 'cmo.drafting',
          assignment: assignment({ primaryEntryId: 'voce-bedrock-eu', fallbackEntryId: 'voce-api' }),
        }),
      );
      expect(decision.allowed && decision.candidates.map((c) => c.entryId)).toEqual(['voce-bedrock-eu']);
      expect(decision.rejected).toEqual([
        { role: 'fallback', entryId: 'voce-api', code: 'MODEL_DATA_CLASS_DENIED', region: 'us' },
      ]);
    });

    it('principale non ammessa e riserva ammessa ⇒ solo la riserva, che resta la seconda prova', () => {
      const decision = decideModelCall(
        input({
          agentKey: 'cmo',
          taskKey: 'cmo.drafting',
          assignment: assignment({ primaryEntryId: 'voce-api', fallbackEntryId: 'voce-bedrock-eu' }),
        }),
      );
      expect(decision.allowed && decision.candidates.map((c) => [c.role, c.attempt, c.entryId])).toEqual([
        ['fallback', 2, 'voce-bedrock-eu'],
      ]);
    });

    it('nessuna delle due ⇒ negata con il motivo della principale e i dettagli di entrambe', () => {
      const decision = decideModelCall(
        input({
          agentKey: 'cmo',
          taskKey: 'cmo.drafting',
          assignment: assignment({ primaryEntryId: 'voce-bedrock-eu', fallbackEntryId: 'voce-api' }),
          entries: [bedrockEu({ active: false }), api()],
        }),
      );
      expect(decision).toMatchObject({
        allowed: false,
        code: 'MODEL_INACTIVE',
        rejected: [
          { role: 'primary', code: 'MODEL_INACTIVE' },
          { role: 'fallback', code: 'MODEL_DATA_CLASS_DENIED' },
        ],
      });
    });

    it('stessa voce come riserva ⇒ un solo candidato', () => {
      const decision = decideModelCall(input({ assignment: assignment({ fallbackEntryId: 'voce-api' }) }));
      expect(decision.allowed && decision.candidates).toHaveLength(1);
    });

    it('ordine deterministico, qualunque sia l’ordine delle voci lette', () => {
      const a = decideModelCall(input({ assignment: assignment({ fallbackEntryId: 'voce-bedrock-eu' }) }));
      const b = decideModelCall(
        input({ assignment: assignment({ fallbackEntryId: 'voce-bedrock-eu' }), entries: [bedrockEu(), api()] }),
      );
      expect(a).toEqual(b);
    });
  });
});

describe('controllo di un’assegnazione proposta', () => {
  const apiEntry = { id: 'voce-api', route: 'anthropic_api', modelId: 'claude-opus-5-5', routeConfig: {} };
  const euEntry = {
    id: 'voce-eu',
    route: 'anthropic_bedrock',
    modelId: 'anthropic.claude-opus-5-5',
    routeConfig: { awsRegion: 'eu-west-1' },
  };

  it('CMO sull’API diretta ⇒ tutti i compiti personali e riservati, in ordine', () => {
    expect(assignmentViolations('cmo', apiEntry, null)).toEqual([
      { taskKey: 'cmo.drafting', dataClass: 'personal', entryId: 'voce-api', role: 'primary', region: 'us' },
      { taskKey: 'cmo.initiative_review', dataClass: 'confidential', entryId: 'voce-api', role: 'primary', region: 'us' },
      { taskKey: 'cmo.lead_qualification', dataClass: 'personal', entryId: 'voce-api', role: 'primary', region: 'us' },
      { taskKey: 'cmo.mail_triage', dataClass: 'personal', entryId: 'voce-api', role: 'primary', region: 'us' },
      { taskKey: 'cmo.offer_draft', dataClass: 'confidential', entryId: 'voce-api', role: 'primary', region: 'us' },
      { taskKey: 'cmo.task_update', dataClass: 'confidential', entryId: 'voce-api', role: 'primary', region: 'us' },
    ]);
  });

  it('principale in UE e riserva negli Stati Uniti ⇒ solo la riserva', () => {
    expect(assignmentViolations('cmo', euEntry, apiEntry)).toEqual([
      { taskKey: 'cmo.drafting', dataClass: 'personal', entryId: 'voce-api', role: 'fallback', region: 'us' },
      { taskKey: 'cmo.initiative_review', dataClass: 'confidential', entryId: 'voce-api', role: 'fallback', region: 'us' },
      { taskKey: 'cmo.lead_qualification', dataClass: 'personal', entryId: 'voce-api', role: 'fallback', region: 'us' },
      { taskKey: 'cmo.mail_triage', dataClass: 'personal', entryId: 'voce-api', role: 'fallback', region: 'us' },
      { taskKey: 'cmo.offer_draft', dataClass: 'confidential', entryId: 'voce-api', role: 'fallback', region: 'us' },
      { taskKey: 'cmo.task_update', dataClass: 'confidential', entryId: 'voce-api', role: 'fallback', region: 'us' },
    ]);
  });

  it('principale prima della riserva per ogni compito', () => {
    const usEntry = { ...apiEntry, id: 'altra-api' };
    expect(assignmentViolations('cmo', apiEntry, usEntry).map((v) => [v.taskKey, v.role])).toEqual([
      ['cmo.drafting', 'primary'],
      ['cmo.drafting', 'fallback'],
      ['cmo.initiative_review', 'primary'],
      ['cmo.initiative_review', 'fallback'],
      ['cmo.lead_qualification', 'primary'],
      ['cmo.lead_qualification', 'fallback'],
      ['cmo.mail_triage', 'primary'],
      ['cmo.mail_triage', 'fallback'],
      ['cmo.offer_draft', 'primary'],
      ['cmo.offer_draft', 'fallback'],
      ['cmo.task_update', 'primary'],
      ['cmo.task_update', 'fallback'],
    ]);
  });

  it('dati pubblici o interni ⇒ nessuna violazione; voce senza regione ⇒ violazione con regione nulla', () => {
    expect(assignmentViolations('rnd', euEntry, null)).toEqual([]);
    // la rassegna settimanale e il dossier dell'iniziativa (dati riservati) non vanno negli Stati Uniti; la ricerca pubblica sì
    expect(assignmentViolations('rnd', apiEntry, null)).toEqual([
      { taskKey: 'rnd.initiative_dossier', dataClass: 'confidential', entryId: 'voce-api', role: 'primary', region: 'us' },
      { taskKey: 'rnd.task_update', dataClass: 'confidential', entryId: 'voce-api', role: 'primary', region: 'us' },
      { taskKey: 'rnd.weekly_review', dataClass: 'confidential', entryId: 'voce-api', role: 'primary', region: 'us' },
    ]);
    expect(assignmentViolations('cto', euEntry, euEntry)).toEqual([]);
    // la stima su una trattativa e il parere sull'iniziativa (dati riservati) non vanno negli Stati Uniti: solo quei compiti del CTO sono in violazione
    expect(assignmentViolations('cto', apiEntry, euEntry)).toEqual([
      { taskKey: 'cto.initiative_review', dataClass: 'confidential', entryId: 'voce-api', role: 'primary', region: 'us' },
      { taskKey: 'cto.offer_estimate', dataClass: 'confidential', entryId: 'voce-api', role: 'primary', region: 'us' },
      { taskKey: 'cto.task_update', dataClass: 'confidential', entryId: 'voce-api', role: 'primary', region: 'us' },
    ]);
    expect(assignmentViolations('rnd', { ...apiEntry, route: 'openai' }, null)).toEqual([
      { taskKey: 'rnd.initiative_dossier', dataClass: 'confidential', entryId: 'voce-api', role: 'primary', region: null },
      { taskKey: 'rnd.research', dataClass: 'public', entryId: 'voce-api', role: 'primary', region: null },
      { taskKey: 'rnd.task_update', dataClass: 'confidential', entryId: 'voce-api', role: 'primary', region: null },
      { taskKey: 'rnd.weekly_review', dataClass: 'confidential', entryId: 'voce-api', role: 'primary', region: null },
    ]);
  });

  it('agente senza compiti ⇒ nessuna violazione (ma nessun modello assegnabile)', () => {
    expect(assignmentViolations('notifier', apiEntry, null)).toEqual([]);
  });
});

describe('costo stimato', () => {
  const zero = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

  it('token per prezzo al milione, quattro decimali', () => {
    expect(estimateModelCost({ ...zero, inputTokens: 1_000_000, outputTokens: 1_000_000 }, { inputPerMTok: '5', outputPerMTok: '25' })).toBe(
      '30.0000',
    );
    expect(estimateModelCost({ ...zero, inputTokens: 1234, outputTokens: 567 }, { inputPerMTok: '5', outputPerMTok: '25' })).toBe('0.0203');
  });

  it('cache: lettura 0,1× e scrittura 1,25× il prezzo d’ingresso, senza virgola mobile', () => {
    expect(estimateModelCost({ ...zero, cacheReadTokens: 1_000_000 }, { inputPerMTok: '3', outputPerMTok: '15' })).toBe('0.3000');
    expect(estimateModelCost({ ...zero, cacheWriteTokens: 1_000_000 }, { inputPerMTok: '3', outputPerMTok: '15' })).toBe('3.7500');
    // 0.1 + 0.2 in virgola mobile darebbe 0.30000000000000004
    expect(estimateModelCost({ ...zero, inputTokens: 100_000, outputTokens: 20_000 }, { inputPerMTok: '1', outputPerMTok: '10' })).toBe(
      '0.3000',
    );
  });

  it('arrotonda a metà verso l’alto al centesimo di centesimo', () => {
    // 50 token × 1 / 1e6 = 0,00005 ⇒ 0,0001
    expect(estimateModelCost({ ...zero, inputTokens: 50 }, { inputPerMTok: '1', outputPerMTok: '1' })).toBe('0.0001');
    // 49 token ⇒ 0,000049 ⇒ 0,0000
    expect(estimateModelCost({ ...zero, inputTokens: 49 }, { inputPerMTok: '1', outputPerMTok: '1' })).toBe('0.0000');
  });

  it('prezzi con sei decimali e importi grandi restano esatti', () => {
    expect(
      estimateModelCost({ ...zero, inputTokens: 123_456_789, outputTokens: 0 }, { inputPerMTok: '0.000001', outputPerMTok: '0' }),
    ).toBe('0.0001');
    expect(
      estimateModelCost({ inputTokens: 9_000_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, { inputPerMTok: '999999.999999', outputPerMTok: '0' }),
    ).toBe('8999999999.9910');
  });

  it('prezzi e token non validi ⇒ errore', () => {
    expect(() => parsePricePerMTok('-1')).toThrow(/Prezzo non valido/);
    expect(() => parsePricePerMTok('1.1234567')).toThrow(/Prezzo non valido/);
    expect(() => estimateModelCost({ ...zero, inputTokens: -1 }, { inputPerMTok: '1', outputPerMTok: '1' })).toThrow(/Token/);
    expect(() => estimateModelCost({ ...zero, inputTokens: 1.5 }, { inputPerMTok: '1', outputPerMTok: '1' })).toThrow(/Token/);
    expect(parsePricePerMTok('2.5')).toBe(2_500_000n);
  });
});

describe('ChatGPT con l’abbonamento (openai_chatgpt)', () => {
  it('nessuna configurazione, regione Stati Uniti, indirizzo fisso dell’API pubblica', () => {
    expect(isModelRoute('openai_chatgpt')).toBe(true);
    expect(checkRouteConfig('openai_chatgpt', {})).toEqual({ ok: true, config: {} });
    expect(modelRegion('openai_chatgpt', 'gpt-6.1-sol', {})).toBe('us');
    expect(CHATGPT_PLAN_BASE_URL).toBe('https://api.openai.com/v1');
    expect(modelBaseUrl('openai_chatgpt', {})).toBe('https://api.openai.com/v1');
    expect(routeEndpoint('openai_chatgpt', {})).toBeNull();
    // non è una strada compatibile OpenAI né con endpoint
    expect(isOpenAICompatibleRoute('openai_chatgpt')).toBe(false);
    expect(isEndpointRoute('openai_chatgpt')).toBe(false);
  });

  it('configurazioni non valide: endpoint, indirizzi o credenziali nella voce non passano mai', () => {
    expect(checkRouteConfig('openai_chatgpt', { endpoint: 'eu' })).toMatchObject({ ok: false, field: 'routeConfig.endpoint' });
    expect(checkRouteConfig('openai_chatgpt', { baseURL: 'https://chatgpt.com/backend-api' })).toMatchObject({
      ok: false,
      field: 'routeConfig.baseURL',
    });
    expect(checkRouteConfig('openai_chatgpt', { accessToken: 'x' })).toMatchObject({ ok: false, field: 'routeConfig.accessToken' });
    expect(checkRouteConfig('openai_chatgpt', null)).toMatchObject({ ok: false, field: 'routeConfig' });
    expect(modelRegion('openai_chatgpt', 'gpt-6.1-sol', { endpoint: 'eu' })).toBeNull();
    expect(modelBaseUrl('openai_chatgpt', { endpoint: 'eu' })).toBeNull();
  });

  it('cache: multipli prudenti come l’API di OpenAI; con prezzi 0 il costo stimato è 0', () => {
    expect(CACHE_PRICE_MULTIPLIERS.openai_chatgpt).toEqual({ read: [1n, 1n], write: [5n, 4n] });
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 };
    expect(estimateModelCost(usage, { inputPerMTok: '0', outputPerMTok: '0', cache: CACHE_PRICE_MULTIPLIERS.openai_chatgpt })).toBe('0.0000');
    // il costo resta quello dei prezzi della voce, se il proprietario ne dichiara uno
    expect(estimateModelCost(usage, { inputPerMTok: '1', outputPerMTok: '2', cache: CACHE_PRICE_MULTIPLIERS.openai_chatgpt })).toBe('5.2500');
  });

  it('classe dei dati: dati personali e riservati negati senza forzatura (regione Stati Uniti)', () => {
    expect(regionAllowed('personal', modelRegion('openai_chatgpt', 'gpt-6.1-sol', {}))).toBe(false);
    expect(regionAllowed('confidential', modelRegion('openai_chatgpt', 'gpt-6.1-sol', {}))).toBe(false);
    expect(regionAllowed('public', modelRegion('openai_chatgpt', 'gpt-6.1-sol', {}))).toBe(true);
  });
});

describe('strade compatibili OpenAI', () => {
  it('le strade note comprendono openai, openrouter e lmstudio, ciascuna con i suoi moltiplicatori della cache', () => {
    expect(MODEL_ROUTES).toEqual(['anthropic_api', 'anthropic_bedrock', 'openai', 'openrouter', 'lmstudio', 'openai_chatgpt']);
    for (const route of MODEL_ROUTES) expect(CACHE_PRICE_MULTIPLIERS[route]).toBeDefined();
    // OpenAI: lettura a prezzo pieno (sconto che dipende dal modello), scrittura 1,25×; LM Studio: nulla di diverso.
    expect(CACHE_PRICE_MULTIPLIERS.openai).toEqual({ read: [1n, 1n], write: [5n, 4n] });
    expect(CACHE_PRICE_MULTIPLIERS.openrouter).toEqual({ read: [1n, 1n], write: [5n, 4n] });
    expect(CACHE_PRICE_MULTIPLIERS.lmstudio).toEqual({ read: [1n, 1n], write: [1n, 1n] });
  });

  it('openai: global ⇒ Stati Uniti, eu ⇒ UE, con l’indirizzo fisso', () => {
    expect(modelRegion('openai', 'gpt-5.1', { endpoint: 'global' })).toBe('us');
    expect(modelRegion('openai', 'gpt-5.1', { endpoint: 'eu' })).toBe('eu');
    expect(modelBaseUrl('openai', { endpoint: 'global' })).toBe('https://api.openai.com/v1');
    expect(modelBaseUrl('openai', { endpoint: 'eu' })).toBe('https://eu.api.openai.com/v1');
    expect(routeEndpoint('openai', { endpoint: 'eu' })).toBe('eu');
  });

  it('openrouter: global ⇒ Stati Uniti (instrada ovunque), eu ⇒ UE', () => {
    expect(modelRegion('openrouter', 'anthropic/claude-opus-5-5', { endpoint: 'global' })).toBe('us');
    expect(modelRegion('openrouter', 'meta-llama/llama-4-maverick:free', { endpoint: 'eu' })).toBe('eu');
    expect(modelBaseUrl('openrouter', { endpoint: 'global' })).toBe('https://openrouter.ai/api/v1');
    expect(modelBaseUrl('openrouter', { endpoint: 'eu' })).toBe('https://eu.openrouter.ai/api/v1');
    expect(MODEL_BASE_URLS.openrouter.eu).toBe('https://eu.openrouter.ai/api/v1');
  });

  it('lmstudio: nessuna configurazione, regione locale, nessun indirizzo dal catalogo', () => {
    expect(modelRegion('lmstudio', 'qwen3-32b@q4_k_m', {})).toBe('local');
    expect(checkRouteConfig('lmstudio', {})).toEqual({ ok: true, config: {} });
    expect(modelBaseUrl('lmstudio', {})).toBeNull();
    expect(routeEndpoint('lmstudio', {})).toBeNull();
    expect(modelBaseUrl('anthropic_api', {})).toBeNull();
  });

  it('configurazioni non valide: rifiuto con il campo esatto, mai una regione indovinata', () => {
    expect(checkRouteConfig('openai', {})).toMatchObject({ ok: false, field: 'routeConfig.endpoint' });
    expect(checkRouteConfig('openai', { endpoint: 'us' })).toMatchObject({ ok: false, field: 'routeConfig.endpoint' });
    expect(checkRouteConfig('openrouter', { endpoint: 'EU' })).toMatchObject({ ok: false, field: 'routeConfig.endpoint' });
    // un indirizzo nella configurazione non passa mai, né come endpoint né come campo in più
    expect(checkRouteConfig('openai', { endpoint: 'https://attaccante.example/v1' })).toMatchObject({
      ok: false,
      field: 'routeConfig.endpoint',
    });
    expect(checkRouteConfig('openrouter', { endpoint: 'eu', baseURL: 'http://169.254.169.254/' })).toMatchObject({
      ok: false,
      field: 'routeConfig.baseURL',
    });
    expect(checkRouteConfig('openai', { endpoint: 'global', apiKey: 'x' })).toMatchObject({ ok: false, field: 'routeConfig.apiKey' });
    expect(checkRouteConfig('lmstudio', { baseURL: 'http://127.0.0.1:1234/v1' })).toMatchObject({
      ok: false,
      field: 'routeConfig.baseURL',
    });
    expect(checkRouteConfig('openai', null)).toMatchObject({ ok: false, field: 'routeConfig' });
    expect(checkRouteConfig('openai', ['eu'])).toMatchObject({ ok: false, field: 'routeConfig' });
    expect(modelRegion('openai', 'gpt-5.1', { endpoint: 'eu', extra: true })).toBeNull();
    expect(modelRegion('openrouter', 'qwen/qwen3-32b', { endpoint: 'mars' })).toBeNull();
    expect(modelRegion('lmstudio', 'qwen3-32b', { endpoint: 'eu' })).toBeNull();
    expect(modelBaseUrl('openai', { endpoint: 'eu', baseURL: 'http://x' })).toBeNull();
    // configurazione di un'altra strada
    expect(checkRouteConfig('openai', { awsRegion: 'eu-central-1' })).toMatchObject({ ok: false, field: 'routeConfig.awsRegion' });
  });

  it('identificativi tipici ammessi; spazi e caratteri di controllo no', () => {
    for (const id of [
      'gpt-5.1',
      'openai/gpt-5.1',
      'anthropic/claude-opus-5-5',
      'meta-llama/llama-4-maverick:free',
      'qwen/qwen3-32b',
      'qwen3-32b@q4_k_m',
    ]) {
      expect(MODEL_ID_PATTERN.test(id)).toBe(true);
    }
    for (const id of ['gpt 5', 'gpt-5\n', 'gpt-5\t', 'gpt-\u00005', '']) expect(MODEL_ID_PATTERN.test(id)).toBe(false);
  });

  it('classe dei dati: openrouter global negato per i dati personali, eu e lmstudio ammessi', () => {
    const entry = (id: string, route: string, routeConfig: unknown): CatalogEntryFacts => ({
      id,
      active: true,
      route,
      modelId: 'qwen/qwen3-32b',
      routeConfig,
      capabilities: { structuredOutput: true, maxContextTokens: 128_000 },
    });
    const base = (primary: CatalogEntryFacts): ModelCallInput => ({
      emergencyStopActive: false,
      agentKey: 'cmo',
      agent: { active: true },
      taskKey: 'cmo.mail_triage',
      assignment: { id: 'a', version: 1, primaryEntryId: primary.id, fallbackEntryId: null, effort: 'medium' },
      entries: [primary],
      overrides: [],
      now: NOW,
    });
    expect(decideModelCall(base(entry('or-global', 'openrouter', { endpoint: 'global' })))).toMatchObject({
      allowed: false,
      code: 'MODEL_DATA_CLASS_DENIED',
    });
    expect(decideModelCall(base(entry('or-eu', 'openrouter', { endpoint: 'eu' })))).toMatchObject({
      allowed: true,
      candidates: [{ route: 'openrouter', region: 'eu', routeConfig: { endpoint: 'eu' } }],
    });
    expect(decideModelCall(base(entry('lm', 'lmstudio', {})))).toMatchObject({
      allowed: true,
      candidates: [{ route: 'lmstudio', region: 'local' }],
    });
  });

  it('server locale: solo loopback con http o https; il motivo non ripete il valore', () => {
    expect(checkLocalModelBaseUrl('http://127.0.0.1:1234/v1')).toEqual({ ok: true, url: 'http://127.0.0.1:1234/v1' });
    expect(checkLocalModelBaseUrl('http://localhost:1234')).toEqual({ ok: true, url: 'http://localhost:1234/v1' });
    expect(checkLocalModelBaseUrl('https://[::1]:1234/v1/')).toEqual({ ok: true, url: 'https://[::1]:1234/v1' });
    for (const bad of [
      'http://192.168.1.10:1234/v1',
      'http://169.254.169.254/latest',
      'http://localhost.attaccante.example/v1',
      'http://127.0.0.1.nip.io/v1',
      'ftp://127.0.0.1/v1',
      'file:///etc/passwd',
      'http://utente:segreto@127.0.0.1:1234/v1',
      'http://127.0.0.1:1234/v1?x=1',
      'non un indirizzo',
      '',
    ]) {
      const check = checkLocalModelBaseUrl(bad);
      expect(check.ok).toBe(false);
      if (!check.ok && bad !== '') expect(check.reason).not.toContain(bad);
    }
  });
});
