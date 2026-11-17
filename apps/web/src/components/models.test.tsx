import type { ModelAgentAssignmentResponse, ModelCatalogEntryResponse, ModelViolationResponse } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CLOSED_VIOLATION_PANEL, type ViolationPanelState, violationPanelAfter } from '../lib/model-forms';
import { watchFormReset } from './form';
import { ModelAssignmentForm, ModelViolationsPanel } from './model-assignment-form';
import { ModelCatalogCreateForm } from './model-catalog-form';
import { AgentTasksTable, ModelCatalogTable, ModelConnections, ModelOverrideBands, ModelsNav } from './models';

const noop = () => undefined;

const violation = (fields: Partial<ModelViolationResponse> = {}): ModelViolationResponse => ({
  taskKey: 'cmo.drafting',
  taskLabel: '<b>Bozze</b>',
  dataClass: 'personal',
  entryId: 'e-us',
  entryKey: 'opus-api',
  entryLabel: 'Opus <script>alert(1)</script>',
  region: 'us',
  role: 'primary',
  ...fields,
});

const item: ModelAgentAssignmentResponse = {
  agent: { key: 'cmo', name: 'CMO', active: true },
  current: {
    id: 'a-1',
    version: 2,
    primary: { id: 'e-us', key: 'opus-api', label: 'Opus', route: 'anthropic_api', modelId: 'claude-opus-5-5', endpoint: null, region: 'us', active: true },
    fallback: null,
    effort: 'high',
    createdBy: 'u-1',
    createdAt: '2026-11-17T09:00:00.000Z',
  },
  version: 2,
  tasks: [
    {
      taskKey: 'cmo.drafting',
      label: 'Bozze di offerte ed email',
      dataClass: 'personal',
      allowedRegions: ['local', 'eu'],
      needs: { structuredOutput: true },
      candidates: [
        {
          role: 'primary',
          entryId: 'e-us',
          region: 'us',
          status: 'forced',
          denyCode: null,
          override: { id: 'o-1', reason: 'r', createdBy: 'u-1', createdAt: '2026-11-17T09:00:00.000Z', expiresAt: '2026-12-17T09:00:00.000Z', revokedAt: null, status: 'active' },
          expiredOverride: null,
        },
      ],
      decision: { allowed: false, denyCode: 'EMERGENCY_STOP' },
    },
  ],
};

describe('violazioni con «Annulla» e «Forza»', () => {
  it('primo passo: le violazioni in parole come testo semplice, «Annulla» e «Forza», nessun campo da inviare', () => {
    const html = renderToStaticMarkup(<ModelViolationsPanel violations={[violation()]} mismatch={false} forcing={false} onCancel={noop} onForce={noop} />);
    expect(html).toContain('Il modello scelto non è ammesso per alcuni compiti');
    expect(html).toContain('&lt;b&gt;Bozze&lt;/b&gt;: dati personali');
    expect(html).toContain('Opus &lt;script&gt;alert(1)&lt;/script&gt; (voce principale) li tratterebbe negli Stati Uniti');
    expect(html).not.toContain('<script>');
    expect(html).toMatch(/<button type="button"[^>]*>Annulla<\/button>/);
    expect(html).toMatch(/<button type="button"[^>]*>Forza<\/button>/);
    expect(html).not.toContain('force.violations');
    expect(html).not.toContain('type="submit"');
  });

  it('dopo «Forza»: motivo obbligatorio con contatore, violazioni nel campo nascosto, invio «Forza e salva»', () => {
    const html = renderToStaticMarkup(<ModelViolationsPanel violations={[violation()]} mismatch={false} forcing onCancel={noop} onForce={noop} />);
    expect(html).toContain('name="force.reason"');
    expect(html).toContain('aria-required="true"');
    expect(html).toContain('0 di 2000 caratteri');
    expect(html).toContain('name="force.violations"');
    expect(html).toContain('value="[{&quot;taskKey&quot;:&quot;cmo.drafting&quot;,&quot;entryId&quot;:&quot;e-us&quot;,&quot;role&quot;:&quot;primary&quot;}]"');
    expect(html).toMatch(/type="submit"[^>]*>Forza e salva</);
    expect(html).toMatch(/30 giorni/);
    expect(html).toMatch(/DPA/);
  });

  it('elenco cambiato: lo dice e chiede di confermare di nuovo', () => {
    const html = renderToStaticMarkup(<ModelViolationsPanel violations={[violation()]} mismatch forcing onCancel={noop} onForce={noop} />);
    expect(html).toContain('L’elenco è cambiato: conferma di nuovo');
  });

  it('modulo del cambio: tre scelte, versione letta, «Salva il modello»', () => {
    const html = renderToStaticMarkup(
      <ModelAssignmentForm
        agentName="CMO"
        version={2}
        primaryId="e-us"
        fallbackId={null}
        effort="high"
        entries={[{ value: 'e-us', label: 'Opus · Stati Uniti' }]}
        efforts={[{ value: 'high', label: 'alto' }]}
        action={async () => ({ kind: 'state', state: { status: 'idle', fieldErrors: {} } })}
      />,
    );
    expect(html).toContain('name="primaryEntryId"');
    expect(html).toContain('name="fallbackEntryId"');
    expect(html).toContain('Nessuna riserva');
    expect(html).toContain('name="effort"');
    expect(html).toContain('name="expectedVersion" value="2"');
    expect(html).toContain('Salva il modello');
    expect(html).not.toContain('force.reason');
  });
});

describe('pannello delle violazioni dopo l’invio', () => {
  const forcingPanel: ViolationPanelState = { violations: [violation()], mismatch: false, forcing: true };

  it('«Forza e salva» riuscito: il pannello si chiude senza aspettare un reindirizzamento', () => {
    const next = violationPanelAfter(forcingPanel, {
      kind: 'state',
      state: { status: 'success', fieldErrors: {}, message: 'Esempio: forzatura confermata (demo, nulla è stato salvato).' },
    });
    expect(next).toEqual(CLOSED_VIOLATION_PANEL);
    // il modulo chiuso torna a «Salva il modello», senza il campo del motivo
    expect(next.violations).toBeNull();
    expect(next.forcing).toBe(false);
    expect(next.mismatch).toBe(false);
  });

  it('errore: il pannello resta com’è, con il motivo scritto', () => {
    const next = violationPanelAfter(forcingPanel, { kind: 'state', state: { status: 'error', fieldErrors: { 'force.reason': 'Manca' } } });
    expect(next).toBe(forcingPanel);
  });

  it('violazioni: elenco nuovo; con l’elenco cambiato si resta nella forzatura, altrimenti si torna a «Annulla»/«Forza»', () => {
    const fresh = [violation({ taskKey: 'cmo.mail_triage' })];
    expect(violationPanelAfter(forcingPanel, { kind: 'violations', violations: fresh, mismatch: true })).toEqual({
      violations: fresh,
      mismatch: true,
      forcing: true,
    });
    expect(violationPanelAfter(forcingPanel, { kind: 'violations', violations: fresh, mismatch: false })).toEqual({
      violations: fresh,
      mismatch: false,
      forcing: false,
    });
  });
});

describe('contatore dei campi di testo e azzeramento del modulo', () => {
  it('al reset del modulo il contatore riceve il valore vero del campo, letto dopo l’azzeramento', async () => {
    const form = new EventTarget();
    const field = { form, value: 'Motivo scritto prima del salvataggio' };
    const seen: string[] = [];
    const stop = watchFormReset(field, (value) => seen.push(value));
    form.dispatchEvent(new Event('reset'));
    // l'azzeramento avviene dopo l'evento, nella stessa chiamata a form.reset()
    field.value = '';
    await Promise.resolve();
    expect(seen).toEqual(['']);

    stop();
    form.dispatchEvent(new Event('reset'));
    await Promise.resolve();
    expect(seen).toEqual(['']);
  });

  it('campo fuori da un modulo: niente da ascoltare', () => {
    expect(() => watchFormReset({ form: null, value: '' }, () => undefined)()).not.toThrow();
  });
});

describe('scheda Modelli', () => {
  it('navigazione con la parte attiva', () => {
    const html = renderToStaticMarkup(<ModelsNav active="catalogo" />);
    const active = /<a [^>]*aria-current="page"[^>]*>([^<]*)<\/a>/.exec(html);
    expect(active?.[1]).toBe('Catalogo');
    expect(active?.[0]).toContain('href="/impostazioni/modelli/catalogo"');
  });

  it('compiti: classe dei dati, regioni ammesse, esito forzato e decisione negata col motivo', () => {
    const html = renderToStaticMarkup(<AgentTasksTable item={item} />);
    expect(html).toContain('personali');
    expect(html).toContain('Ammesse: locale, UE');
    expect(html).toContain('Forzato fino al 17 dic 2026, 10:00');
    expect(html).toContain("perché l&#x27;arresto di emergenza è attivo");
  });

  it('fasce: forzature attive con la prima scadenza; nessuna fascia di scadute se non ce ne sono', () => {
    const html = renderToStaticMarkup(<ModelOverrideBands assignments={{ emergencyStopActive: false, items: [item], forcedActive: 1, blockedByExpiry: 0 }} />);
    expect(html).toContain('1 forzatura attiva: la prima scade il 17 dic 2026, 10:00.');
    expect(html).toContain('CMO · Bozze di offerte ed email · Opus · Stati Uniti (principale)');
    expect(html).not.toContain('Forzature scadute');
  });

  it('collegamenti: stato per strada e nomi delle chiavi, mai valori', () => {
    const html = renderToStaticMarkup(
      <ModelConnections
        connection={{
          emergencyStopActive: false,
          routes: [
            { route: 'anthropic_api', configured: 'yes', endpoints: [], reauthorizationRequired: false, declaredAt: '2026-11-17T08:00:00.000Z' },
            { route: 'anthropic_bedrock', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
          ],
        }}
      />,
    );
    expect(html).toContain('Configurata');
    expect(html).toContain('Non ancora noto');
    expect(html).toContain('ANTHROPIC_API_KEY');
    expect(html).toContain('AWS_REGION');
  });

  it('collegamenti delle strade compatibili OpenAI: endpoint attivi, passi e la nota su ChatGPT', () => {
    const html = renderToStaticMarkup(
      <ModelConnections
        connection={{
          emergencyStopActive: false,
          routes: [
            { route: 'openai', configured: 'yes', endpoints: ['global'], reauthorizationRequired: false, declaredAt: '2026-11-17T08:00:00.000Z' },
            { route: 'openrouter', configured: 'no', endpoints: [], reauthorizationRequired: false, declaredAt: '2026-11-17T08:00:00.000Z' },
            { route: 'lmstudio', configured: 'unknown', endpoints: [], reauthorizationRequired: false, declaredAt: null },
          ],
        }}
      />,
    );
    expect(html).toContain('Endpoint attivi: globale sì, europeo no.');
    expect(html).toContain('OPENAI_EU_API_KEY');
    expect(html).toContain('OPENROUTER_API_KEY');
    expect(html).toContain('LMSTUDIO_BASE_URL=http://127.0.0.1:1234/v1');
    expect(html).toContain('scheda Developer');
    expect(html).toContain('Il piano ChatGPT si può collegare con “Sign in with ChatGPT”');
    expect(html).toContain('L&#x27;abbonamento a Claude (Pro, Max) non si collega');
    expect(html).toContain('aria-label="Passi per collegare LM Studio (modelli locali)"');
  });

  it('collegamenti di ChatGPT con l’abbonamento: autorizzato, da riautorizzare evidenziato, non configurato; mai percorsi', () => {
    const render = (configured: 'yes' | 'no' | 'unknown', reauthorizationRequired: boolean) =>
      renderToStaticMarkup(
        <ModelConnections
          connection={{
            emergencyStopActive: false,
            routes: [{ route: 'openai_chatgpt', configured, endpoints: [], reauthorizationRequired, declaredAt: configured === 'unknown' ? null : '2026-11-17T08:00:00.000Z' }],
          }}
        />,
      );
    const authorized = render('yes', false);
    expect(authorized).toContain('>Autorizzato<');
    expect(authorized).not.toContain('model-connection-todo');
    expect(authorized).toContain('aria-label="Passi per collegare ChatGPT con l’abbonamento"');

    const reauth = render('yes', true);
    expect(reauth).toContain('>Da riautorizzare<');
    expect(reauth).toContain('model-connection model-connection-todo');
    expect(reauth).toContain('Da fare: nel tuo terminale esegui <code class="gov-code">pnpm chatgpt:setup --riautorizza</code>');
    expect(reauth).toContain('aria-label="Passi per riautorizzare ChatGPT con l’abbonamento"');

    const missing = render('no', false);
    expect(missing).toContain('>Non configurato<');
    expect(missing).toContain('esegui pnpm chatgpt:setup nel tuo terminale, poi riavvia o attendi il worker');
    expect(missing).not.toContain('--riautorizza');

    for (const html of [authorized, reauth, missing]) {
      expect(html).toContain('L&#x27;abbonamento a Claude (Pro, Max) non si collega');
      expect(html).not.toMatch(/\/Users\/|\/home\/|chatgpt-credentials\.json|~\//);
    }
  });

  it('catalogo: strada, endpoint, regione con il perché e collegamento; nomi come testo semplice', () => {
    const entry: ModelCatalogEntryResponse = {
      id: 'e-1',
      key: 'router-global',
      label: 'GPT <b>via</b> OpenRouter',
      route: 'openrouter',
      modelId: 'openai/gpt-5.1',
      routeConfig: { endpoint: 'global' },
      endpoint: 'global',
      region: 'us',
      regionProblem: null,
      connection: { route: 'yes', endpoint: 'yes', reauthorizationRequired: false },
      retention: 'standard',
      dpa: false,
      inputPricePerMTok: '1.25',
      outputPricePerMTok: '10.00',
      priceCurrency: 'USD',
      pricesAsOf: '2026-11-17',
      capabilities: { structuredOutput: true, maxContextTokens: 400000 },
      active: true,
      version: 1,
      createdBy: 'u-1',
      createdAt: '2026-11-17T09:00:00.000Z',
      updatedAt: '2026-11-17T09:00:00.000Z',
      usedBy: [],
    };
    const openaiEu: ModelCatalogEntryResponse = { ...entry, id: 'e-2', key: 'openai-eu', label: 'GPT UE', route: 'openai', modelId: 'gpt-5.1', routeConfig: { endpoint: 'eu' }, endpoint: 'eu', region: 'eu', connection: { route: 'yes', endpoint: 'no', reauthorizationRequired: false } };
    const html = renderToStaticMarkup(<ModelCatalogTable entries={[entry, openaiEu]} hrefOf={(e) => `/impostazioni/modelli/catalogo/${e.id}`} />);
    expect(html).toContain('GPT &lt;b&gt;via&lt;/b&gt; OpenRouter');
    expect(html).toContain('OpenRouter, indirizzo globale: instrada verso fornitori in tutto il mondo, quindi vale Stati Uniti.');
    expect(html).toContain('Endpoint globale (stati uniti)');
    expect(html).toContain('Strada configurata, endpoint europeo no');
    expect(html).toContain('href="/impostazioni/modelli/catalogo/e-2"');
  });
});

describe('modulo del catalogo', () => {
  it('prima della strada: nessun campo di configurazione, esempi generici; mai un campo per un indirizzo', () => {
    const html = renderToStaticMarkup(<ModelCatalogCreateForm action={async () => ({ status: 'idle', fieldErrors: {} })} today="2026-11-17" />);
    expect(html).toContain('name="route"');
    expect(html).toContain('<option value="openai">API di OpenAI</option>');
    expect(html).toContain('<option value="lmstudio">LM Studio (modelli locali)</option>');
    expect(html).not.toContain('name="routeConfig.endpoint"');
    expect(html).not.toContain('name="routeConfig.awsRegion"');
    expect(html).not.toMatch(/name="[^"]*(url|baseUrl|apiKey)[^"]*"/i);
  });
});
