import type {
  BackupSummaryResponse,
  RetentionSummaryResponse,
  InterruptedWorkSummaryResponse,
  EmergencyStopResponse,
  FicWriteConnectionResponse,
  GateListResponse,
  LedgerSummaryResponse,
  ModelConnectionResponse,
  ModelSummaryResponse,
  NotificationConnectionResponse,
  DelegationsResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { ActionForm, FormActions, SubmitButton, TextAreaField } from '../../components/form';
import { HonestStatus } from '../../components/governance';
import { ShieldIcon } from '../../components/icons';
import { LiveTopics } from '../../components/live-updates';
import { Card, DataList, IconTile, Notice, Pill } from '../../components/ui';
import { apiGet } from '../../lib/api-data';
import { getConnections } from '../../lib/connection-data';
import { getWorkerStatus } from '../../lib/worker-status-data';
import { WORKER_STATUS_ANCHOR, workerSummaryText } from '../../lib/worker-status-labels';
import { CONNECTIONS_ANCHOR } from '../../lib/connection-labels';
import { countLabel, formatDateTime } from '../../lib/format';
import { getAgents, getEmergencyStop, getPolicy } from '../../lib/governance-data';
import { modelSummaryText } from '../../lib/model-labels';
import { agentBudgetSummaryText } from '../../lib/agent-budget-labels';
import { AGENT_BUDGET_HREF, BUDGET_HREF, budgetSummaryText } from '../../lib/model-budget-labels';
import { actionsSummaryText } from '../../lib/action-labels';
import { GATE_GUIDE_HREF, GATE_GUIDE_LINK_TEXT } from '../../lib/gate-guide';
import { gateSummaryText } from '../../lib/gate-labels';
import { GO_NO_GO_HREF, GO_NO_GO_SETTINGS_LINK } from '../../lib/go-no-go-labels';
import { BACKUP_HREF, backupSummaryText } from '../../lib/backup-labels';
import { INTERRUPTED_WORK_HREF, interruptedSummaryText } from '../../lib/interrupted-work-labels';
import { DELEGATIONS_HREF, delegationsSummaryText } from '../../lib/delegation-labels';
import { RETENTION_HREF, retentionSummaryText } from '../../lib/retention-labels';
import { requireOwner } from '../../lib/session';
import { getThemeSettings } from '../../lib/theme-data';
import { THEME_NAME } from '../../lib/theme-labels';
import { ServiceUnavailable } from '../service-unavailable';
import { activateEmergencyStop, resumeEmergencyStop } from './actions';
import { SettingsFrame } from './settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Impostazioni · Iconweave OS' };

const BASE = '/impostazioni';

export default async function SettingsPage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const [stop, policy, agents, ledger, telegram, theme, models, modelConnection, gates, ficWrite, backups, interrupted, retention, delegations, connections, worker] = await Promise.all([
    getEmergencyStop(),
    getPolicy(),
    getAgents(),
    apiGet<LedgerSummaryResponse>('/ledger/summary'),
    apiGet<NotificationConnectionResponse>('/notifications/connection'),
    getThemeSettings(),
    apiGet<ModelSummaryResponse>('/models/summary'),
    apiGet<ModelConnectionResponse>('/models/connection'),
    apiGet<GateListResponse>('/gates'),
    apiGet<FicWriteConnectionResponse>('/fic/write-connection'),
    apiGet<BackupSummaryResponse>('/backups/summary'),
    apiGet<InterruptedWorkSummaryResponse>('/interrupted-work/summary'),
    apiGet<RetentionSummaryResponse>('/retention'),
    apiGet<DelegationsResponse>('/delegations'),
    getConnections(),
    getWorkerStatus(),
  ]);
  if (stop.kind === 'unreachable' || policy.kind === 'unreachable' || agents.kind === 'unreachable') {
    return <ServiceUnavailable retryHref={BASE} />;
  }
  const capabilities = policy.kind === 'ok' ? policy.data.capabilities : [];
  const suspended = capabilities.filter((capability) => capability.suspension !== null).length;

  return (
    <SettingsFrame tab="arresto" title="Impostazioni" meta={policy.kind === 'ok' ? <span>Policy alla versione {policy.data.version}</span> : undefined}>
      <LiveTopics topics={['calendar', 'imports', 'worker']} />
      <div className="grid">
        <Card title="Arresto di emergenza" className="span-7 gov-stop-card" action={stop.kind === 'ok' ? <StopPill active={stop.data.active} /> : undefined}>
          {stop.kind === 'ok' ? <EmergencyStop state={stop.data} /> : <Notice tone="error">{stop.kind === 'error' ? stop.message : 'Stato non disponibile.'}</Notice>}
        </Card>

        <Card title="Collegamenti e ciò che manca" className="span-5 conn-anchor" id={CONNECTIONS_ANCHOR}>
          <HonestStatus telegram={telegram.kind === 'ok' ? telegram.data : null} models={modelConnection.kind === 'ok' ? modelConnection.data : null}
            ficWrite={ficWrite.kind === 'ok' ? ficWrite.data : null}
            connections={connections}
          />
        </Card>

        <Card title="Riepilogo" className="span-12">
          {policy.kind === 'ok' && agents.kind === 'ok' ? (
            <DataList
              items={[
                // Worker (puntata 113): in cima, perché finché è fermo nulla di ciò che fa il worker succede.
                { label: 'Worker', value: <span id={WORKER_STATUS_ANCHOR}>{workerSummaryText(worker)}</span> },
                { label: 'Versione della policy', value: policy.data.version === 0 ? '0 (nessuna versione salvata)' : String(policy.data.version) },
                {
                  label: 'Permessi concessi',
                  value: capabilities.length === 0 ? 'Nessuno: nessun agente può fare nulla' : `${capabilities.length}, di cui ${suspended} sospesi`,
                },
                {
                  label: 'Azioni con esito incerto',
                  value:
                    ledger.kind !== 'ok' ? (
                      'Non disponibile'
                    ) : ledger.data.uncertain === 0 ? (
                      'Nessuna'
                    ) : (
                      <Link href="/impostazioni/registro">
                        {ledger.data.uncertain}, di cui {ledger.data.overdue} da oltre 24 ore e {ledger.data.manualCloseAllowed} da chiudere a mano
                      </Link>
                    ),
                },
                {
                  label: 'Azioni degli agenti',
                  value: (
                    <Link href={ledger.kind === 'ok' && ledger.data.uncertain > 0 ? '/impostazioni/azioni?stato=uncertain' : '/impostazioni/azioni'}>
                      {actionsSummaryText(ledger.kind === 'ok' ? ledger.data : null)}
                    </Link>
                  ),
                },
                {
                  label: 'Agenti registrati',
                  value: `${agents.data.items.length} (${agents.data.items.filter((agent) => agent.active).length} attivi)`,
                },
                {
                  label: 'Modelli degli agenti',
                  value:
                    models.kind !== 'ok' ? (
                      'Non disponibile'
                    ) : (
                      <Link href={models.data.blockedByExpiry > 0 ? '/impostazioni/modelli/forzature?stato=expired' : '/impostazioni/modelli'}>
                        {modelSummaryText(models.data)}
                      </Link>
                    ),
                },
                {
                  label: 'Tetto di spesa dei modelli',
                  value: models.kind !== 'ok' ? 'Non disponibile' : <Link href={BUDGET_HREF}>{budgetSummaryText(models.data.budget)}</Link>,
                },
                // Tetto per agente (puntata 86): la riga c'è solo se almeno un agente ha un tetto proprio.
                ...(models.kind === 'ok' && agentBudgetSummaryText({ agents: models.data.budget.agentBudgets ?? [] }) !== null
                  ? [
                      {
                        label: 'Tetto per agente',
                        value: <Link href={AGENT_BUDGET_HREF}>{agentBudgetSummaryText({ agents: models.data.budget.agentBudgets ?? [] })}</Link>,
                      },
                    ]
                  : []),
                {
                  label: 'Gate e verbali',
                  value: gates.kind !== 'ok' ? 'Non disponibile' : <Link href="/impostazioni/gate">{gateSummaryText(gates.data)}</Link>,
                },
                {
                  label: 'Guida al verbale',
                  value: <Link href={GATE_GUIDE_HREF}>{GATE_GUIDE_LINK_TEXT}</Link>,
                },
                {
                  label: 'Deleghe al CEO',
                  value: <Link href={DELEGATIONS_HREF}>{delegations.kind === 'ok' ? delegationsSummaryText(delegations.data) : 'Non disponibile'}</Link>,
                },
                {
                  label: 'Go/No-Go',
                  value: <Link href={GO_NO_GO_HREF}>{GO_NO_GO_SETTINGS_LINK}</Link>,
                },
                {
                  label: 'Backup del database',
                  value: backups.kind !== 'ok' ? 'Non disponibile' : <Link href={BACKUP_HREF}>{backupSummaryText(backups.data)}</Link>,
                },
                {
                  label: 'Lavoro interrotto',
                  value:
                    interrupted.kind !== 'ok' ? 'Non disponibile' : <Link href={INTERRUPTED_WORK_HREF}>{interruptedSummaryText(interrupted.data)}</Link>,
                },
                // Conservazione dei dati: la riga compare solo se l'ultima pulizia non è riuscita.
                ...(retention.kind === 'ok' && retentionSummaryText(retention.data) !== null
                  ? [{ label: 'Conservazione dei dati', value: <Link href={RETENTION_HREF}>{retentionSummaryText(retention.data)}</Link> }]
                  : []),
                {
                  label: "Tema dell'interfaccia",
                  value: <Link href="/impostazioni/tema">{theme ? THEME_NAME[theme.theme] : 'Non disponibile: vale Green'}</Link>,
                },
              ]}
            />
          ) : (
            <Notice tone="error">
              {policy.kind === 'error' ? policy.message : agents.kind === 'error' ? agents.message : 'Riepilogo non disponibile.'}
            </Notice>
          )}
        </Card>
      </div>
    </SettingsFrame>
  );
}

function StopPill({ active }: { active: boolean }) {
  return active ? <Pill tone="danger">Attivo</Pill> : <Pill tone="success">Non attivo</Pill>;
}

function EmergencyStop({ state }: { state: EmergencyStopResponse }) {
  return (
    <div className="gov-stop">
      <div className="gov-stop-state">
        <IconTile tone={state.active ? 'pink' : 'green'} size="lg">
          <ShieldIcon size={26} />
        </IconTile>
        <p className="gov-stop-title">
          {state.active ? 'Arresto attivo: ogni nuova azione degli agenti è negata.' : 'Il sistema funziona secondo la policy.'}
        </p>
      </div>
      <div className="gov-stop-explain">
        <p>
          <strong>Che cosa fa.</strong> Da quel momento il Governor nega ogni nuova azione degli agenti, comprese le letture; passa
          solo la notifica Telegram al proprietario.
        </p>
        <p>
          <strong>Che cosa non fa.</strong> Non annulla ciò che è già partito: le chiamate in volo restano nel registro delle
          azioni e vanno riconciliate. Non si toglie da solo: la ripresa la decidi tu, con un motivo.
        </p>
      </div>
      {state.changedAt && (
        <DataList
          items={[
            { label: state.active ? 'Attivato il' : 'Ultima modifica', value: formatDateTime(state.changedAt) },
            { label: 'Motivo', value: state.lastChangeReason },
          ]}
        />
      )}
      {state.active ? (
        <>
          <p className={state.uncertainActions > 0 ? 'gov-uncertain gov-uncertain-on' : 'gov-uncertain'}>
            {state.uncertainActions === 0 ? (
              'Nessuna azione con esito incerto: niente da riconciliare prima della ripresa.'
            ) : (
              <>
                <strong>{countLabel(state.uncertainActions, 'azione', 'azioni')} con esito incerto</strong> (in corso, incerte o in
                riconciliazione): la ripresa non le chiarisce. <Link href="/impostazioni/registro">Guardale nel registro</Link>.
              </>
            )}
          </p>
          <ActionForm
            action={resumeEmergencyStop}
            spec="emergencyStop"
            label="Riprendi dopo l'arresto di emergenza"
            confirm={{
              title: 'Riprendere?',
              message:
                state.uncertainActions > 0
                  ? `Il Governor torna ad applicare la policy. ${countLabel(state.uncertainActions, 'azione resta', 'azioni restano')} con esito incerto da riconciliare.`
                  : 'Il Governor torna ad applicare la policy: le azioni consentite dai permessi potranno partire di nuovo.',
              confirmLabel: 'Riprendi',
            }}
          >
            <TextAreaField name="reason" label="Motivo della ripresa" required rows={2} maxLength={1000} hint="Finisce nell'audit." />
            <FormActions>
              <SubmitButton pendingLabel="Attendi…">Riprendi</SubmitButton>
            </FormActions>
          </ActionForm>
        </>
      ) : (
        <ActionForm
          action={activateEmergencyStop}
          spec="emergencyStop"
          label="Arresto di emergenza"
          confirm={{
            title: 'Arrestare tutto?',
            message:
              'Il Governor negherà ogni nuova azione degli agenti, tranne la notifica Telegram. Ciò che è già partito non si annulla e andrà riconciliato. Per ripartire servirà la tua ripresa, con un motivo.',
            confirmLabel: 'Arresta tutto',
            danger: true,
          }}
        >
          <TextAreaField name="reason" label="Motivo dell'arresto" required rows={2} maxLength={1000} hint="Finisce nell'audit." />
          <FormActions>
            <SubmitButton variant="danger" pendingLabel="Arresto in corso…">
              Arresta tutto
            </SubmitButton>
          </FormActions>
        </ActionForm>
      )}
    </div>
  );
}
