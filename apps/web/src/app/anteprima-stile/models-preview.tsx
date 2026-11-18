// Scheda «Modelli» con dati dimostrativi (anteprima dello stile, solo in sviluppo). Nessuna chiamata all'API: agenti,
// voci, forzature e violazioni sono inventati e marcati "(demo)". Il modulo del cambio usa un'azione dimostrativa che
// risponde con due violazioni della classe dei dati, così si provano «Annulla» e «Forza» con la tastiera.
import type { ModelAgentAssignmentResponse, ModelAssignmentsResponse } from '@iconweave/contracts';
import { ModelAssignmentForm } from '../../components/model-assignment-form';
import { ModelCatalogCreateForm } from '../../components/model-catalog-form';
import {
  AgentForcedBand,
  AgentTasksTable,
  ModelCatalogTable,
  ModelConnections,
  ModelOverrideBands,
  ModelsIntro,
  ModelsNav,
  ModelStopBand,
} from '../../components/models';
import { BudgetVersionsTable, BudgetWindow } from '../../components/model-budget';
import { ModelBudgetForm } from '../../components/model-budget-form';
import { Card } from '../../components/ui';
import { previewCatalogCreate, previewModelAssignment, previewModelBudget } from './actions';
import { DEMO_ASSIGNMENT_ID, DEMO_BUDGET, DEMO_BUDGET_UNSET, DEMO_BUDGET_VERSIONS, DEMO_CATALOG, DEMO_CONNECTION, DEMO_EXPIRED_OVERRIDE_ID, DEMO_FABLE_ID, DEMO_OPUS_ID, DEMO_OVERRIDE_ID } from './models-preview-data';

const OPUS = { id: DEMO_OPUS_ID, key: 'opus-api', label: 'Opus 5.5, API diretta (demo)', route: 'anthropic_api', modelId: 'claude-opus-5-5', endpoint: null, region: 'us', active: true } as const;
const FABLE = { id: DEMO_FABLE_ID, key: 'fable-eu', label: 'Fable su Bedrock UE (demo)', route: 'anthropic_bedrock', modelId: 'eu.anthropic.fable-5-2', endpoint: null, region: 'eu', active: true } as const;

const OVERRIDE = {
  id: DEMO_OVERRIDE_ID,
  reason: 'Prova di una settimana sulle bozze (demo)',
  createdBy: 'demo',
  createdAt: '2026-11-17T09:00:00.000Z',
  expiresAt: '2026-12-17T09:00:00.000Z',
  revokedAt: null,
} as const;

const CMO: ModelAgentAssignmentResponse = {
  agent: { key: 'cmo', name: 'CMO (demo)', active: true },
  current: { id: DEMO_ASSIGNMENT_ID, version: 2, primary: OPUS, fallback: FABLE, effort: 'high', createdBy: 'demo', createdAt: '2026-11-17T09:00:00.000Z' },
  version: 2,
  tasks: [
    {
      taskKey: 'cmo.drafting',
      label: 'Bozze di offerte ed email (demo)',
      dataClass: 'personal',
      allowedRegions: ['local', 'eu'],
      needs: { structuredOutput: true },
      candidates: [
        { role: 'primary', entryId: OPUS.id, region: 'us', status: 'forced', denyCode: null, override: { ...OVERRIDE, status: 'active' }, expiredOverride: null },
        { role: 'fallback', entryId: FABLE.id, region: 'eu', status: 'allowed', denyCode: null, override: null, expiredOverride: null },
      ],
      decision: { allowed: true, denyCode: null },
    },
    {
      taskKey: 'cmo.mail_triage',
      label: 'Smistamento della posta in arrivo (demo)',
      dataClass: 'personal',
      allowedRegions: ['local', 'eu'],
      needs: { structuredOutput: true },
      candidates: [
        {
          role: 'primary',
          entryId: OPUS.id,
          region: 'us',
          status: 'denied',
          denyCode: 'MODEL_DATA_CLASS_DENIED',
          override: null,
          expiredOverride: { ...OVERRIDE, id: DEMO_EXPIRED_OVERRIDE_ID, expiresAt: '2026-11-10T09:00:00.000Z', status: 'expired' },
        },
        { role: 'fallback', entryId: FABLE.id, region: 'eu', status: 'allowed', denyCode: null, override: null, expiredOverride: null },
      ],
      decision: { allowed: true, denyCode: null },
    },
  ],
};

const ASSIGNMENTS: ModelAssignmentsResponse = { emergencyStopActive: true, items: [CMO], forcedActive: 1, blockedByExpiry: 1 };

export function ModelsPreview() {
  return (
    <Card title="Modelli degli agenti (demo)" className="span-12">
      <ModelsNav active="agenti" />
      <ModelsIntro />
      <ModelStopBand />
      <ModelOverrideBands assignments={ASSIGNMENTS} />
      <AgentForcedBand item={CMO} />
      <AgentTasksTable item={CMO} />
      <h3 className="model-subtitle">Cambia modello (demo: risponde sempre con due violazioni)</h3>
      <ModelAssignmentForm
        agentName="CMO (demo)"
        version={2}
        primaryId={OPUS.id}
        fallbackId={FABLE.id}
        effort="high"
        entries={[
          { value: OPUS.id, label: `${OPUS.label} · Stati Uniti` },
          { value: FABLE.id, label: `${FABLE.label} · UE` },
        ]}
        efforts={[
          { value: 'medium', label: 'medio' },
          { value: 'high', label: 'alto' },
        ]}
        action={previewModelAssignment}
      />
      <h3 className="model-subtitle">Catalogo (demo: una voce per OpenAI, OpenRouter, LM Studio e ChatGPT con l’abbonamento)</h3>
      <ModelCatalogTable entries={DEMO_CATALOG} hrefOf={null} />
      <h3 className="model-subtitle">Nuova voce del catalogo (demo: controlla il modulo, non salva nulla; prova anche la strada «ChatGPT con l’abbonamento»)</h3>
      <ModelCatalogCreateForm action={previewCatalogCreate} today="2026-11-17" />
      <h3 className="model-subtitle">Collegamenti (demo: ChatGPT con l’abbonamento da riautorizzare)</h3>
      <ModelConnections connection={DEMO_CONNECTION} />
      <h3 className="model-subtitle">Spesa dei modelli (demo: mese oltre l’80%, giorno al tetto)</h3>
      <div className="budget-windows">
        <BudgetWindow title="Mese" period="novembre 2026" window={DEMO_BUDGET.month} thresholds={[50, 80]} />
        <BudgetWindow title="Giorno" period="18/11/2026" window={DEMO_BUDGET.day} thresholds={[50, 80]} />
      </div>
      <BudgetVersionsTable rows={DEMO_BUDGET_VERSIONS} />
      <h3 className="model-subtitle">Cambia il tetto (demo: controlla il modulo e la conferma, non salva nulla)</h3>
      <ModelBudgetForm budget={DEMO_BUDGET} action={previewModelBudget} />
      <h3 className="model-subtitle">Primo tetto (demo: valori proposti precompilati, cambio da scrivere)</h3>
      <ModelBudgetForm budget={DEMO_BUDGET_UNSET} action={previewModelBudget} />
    </Card>
  );
}
