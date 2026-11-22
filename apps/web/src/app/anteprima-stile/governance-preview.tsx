// Componenti del governo delle azioni con dati dimostrativi (anteprima dello stile, solo in sviluppo).
// Nessuna chiamata all'API: permessi, motivi ed eventi sono inventati e marcati "(demo)".
import type { CapabilityResponse, EmergencyStopResponse } from '@iconweave/contracts';
import {
  CapabilityView,
  EmergencyStopBanner,
  FilterForm,
  GovernanceTabs,
  HonestStatus,
  JsonBlock,
  LedgerStatusPill,
  LevelPill,
  OperationName,
  OutcomePill,
  RuleText,
} from '../../components/governance';
import { Button, Card, DataList, Notice, Pill } from '../../components/ui';
import { APPROVAL_OUTCOMES, approvalSituation, dailyCapLine, queueText } from '../../lib/approval-labels';
import { APPROVAL_PRESENTATION, dailyCapText } from '../../lib/governance-labels';

const STOP: EmergencyStopResponse = {
  active: true,
  lastChangeReason: 'Comportamento anomalo di un agente (demo)',
  changedBy: null,
  changedAt: '2026-11-13T08:30:00Z',
  uncertainActions: 2,
};

const CAPABILITIES: CapabilityResponse[] = [
  {
    agentKey: 'demo',
    operationType: 'fic.issued_invoices.list',
    maxLevel: 'L0',
    allowedResources: ['azienda-demo'],
    allowedRecipients: null,
    maxCostCentsPerAction: 0,
    expiresAt: null,
    suspension: null,
  },
  {
    agentKey: 'demo',
    operationType: 'calendar.event.create',
    maxLevel: 'L2',
    allowedResources: null,
    allowedRecipients: ['@cliente-demo.it'],
    maxCostCentsPerAction: 50,
    expiresAt: '2026-12-31T17:00:00Z',
    suspension: { reason: 'Verifica degli inviti in corso (demo)', at: '2026-11-12T10:00:00Z' },
  },
];

export function GovernancePreview() {
  const now = new Date('2026-11-13T09:00:00Z');
  return (
    <Card title="Governo delle azioni (demo)" className="span-12">
      <div className="sampler">
        <GovernanceTabs active="agenti" />
        <EmergencyStopBanner state={STOP} href="/anteprima-stile" />
        <div className="sampler-row">
          <LevelPill level="L0" />
          <LevelPill level="L1" />
          <LevelPill level="L2" />
          <LevelPill level="L3" />
          <OutcomePill outcome="ALLOW" />
          <OutcomePill outcome="REQUIRE_APPROVAL" />
          <OutcomePill outcome="DENY" />
        </div>
        <div className="sampler-row">
          <LedgerStatusPill status="PENDING" />
          <LedgerStatusPill status="EXECUTING" />
          <LedgerStatusPill status="COMPLETED" />
          <LedgerStatusPill status="FAILED" />
          <LedgerStatusPill status="UNKNOWN" />
          <LedgerStatusPill status="RECONCILING" />
          <LedgerStatusPill status="CANCELLED" />
        </div>
        <RuleText code="CAPABILITY_MISSING" />
        <OperationName type="mail.message.send" />
        <div className="gov-caps">
          {/* Il primo chiuso come nella pagina vera, il secondo aperto per confrontare il contenuto. */}
          {CAPABILITIES.map((capability, index) => (
            <CapabilityView
              key={capability.operationType}
              capability={capability}
              now={now}
              defaultOpen={index === 1}
              actions={
                <>
                  <Button size="sm" variant="secondary" disabled>
                    {capability.suspension ? 'Riattiva' : 'Sospendi'}
                  </Button>
                  <Button size="sm" variant="ghost" disabled>
                    Revoca
                  </Button>
                </>
              }
            />
          ))}
        </div>
        <FilterForm
          action="/anteprima-stile"
          label="Filtri dimostrativi"
          resetHref="/anteprima-stile"
          active={false}
          fields={[
            { name: 'demo-esito', label: 'Esito', allLabel: 'Tutti gli esiti', value: '', options: [{ value: 'DENY', label: 'Negata' }] },
            { name: 'demo-agente', label: 'Agente', allLabel: 'Tutti gli agenti', value: '', options: [{ value: 'demo', label: 'demo' }] },
          ]}
        />
        <JsonBlock value={{ companyId: 'azienda-demo', limit: 50, nota: 'payload dimostrativo' }} label="Payload dimostrativo" />
        <div className="sampler-row">
          <Button variant="danger" disabled>
            Arresta tutto
          </Button>
        </div>
        <HonestStatus />
        <DecisionCapPreview />
      </div>
    </Card>
  );
}

/**
 * Tetto giornaliero delle richieste di consenso (demo): riga del giorno, richiesta in coda con posizione e giorno
 * previsto e «Guarda adesso» spento, esiti in parole, tetto proposto della policy.
 */
function DecisionCapPreview() {
  const queued = approvalSituation({
    status: 'PENDING',
    expiredByTime: false,
    expiresAt: null,
    ledgerStatus: null,
    lastEvaluation: null,
    lastRequeuedAt: null,
    presentedAt: null,
    queuePosition: 2,
    expectedPresentationDay: '2026-11-14',
  });
  return (
    <div className="sampler">
      <p className="card-note">
        {dailyCapLine({ presentedToday: 5, dailyCap: 5, capIsProposed: true, presentedTodayOutsideCap: 1 })} · 3 richieste in attesa · 2 in coda (demo)
      </p>
      <div className="sampler-row">
        <Pill tone={queued.tone}>{queued.label}</Pill>
        <span>{queueText({ queuePosition: 2, expectedPresentationDay: '2026-11-14' }, '2026-11-13')}</span>
      </div>
      <Notice tone={queued.notice}>{queued.text}</Notice>
      <Notice tone={APPROVAL_OUTCOMES['email-preparata-in-coda'].tone}>{APPROVAL_OUTCOMES['email-preparata-in-coda'].text}</Notice>
      <Notice tone={APPROVAL_OUTCOMES['non-presentata'].tone}>{APPROVAL_OUTCOMES['non-presentata'].text}</Notice>
      <DataList
        items={[
          { label: 'Presentata il', value: `13 nov 2026, 09:30 · ${APPROVAL_PRESENTATION.owner_early.toLowerCase()}` },
          { label: 'Tetto in vigore', value: <><Pill tone="warning">Proposto</Pill> {dailyCapText({ dailyDecisionCap: 5, dailyDecisionCapIsProposed: true })}</> },
        ]}
      />
      <div className="sampler-row">
        <Button variant="secondary" disabled>
          Guarda adesso
        </Button>
      </div>
    </div>
  );
}
