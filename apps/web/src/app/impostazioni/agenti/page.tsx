import type { AgentResponse, CapabilityResponse, PolicyAccessResponse } from '@iconweave/contracts';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField } from '../../../components/form';
import { CapabilityView } from '../../../components/governance';
import { Card, EmptyState, Notice, Pill } from '../../../components/ui';
import { ShieldIcon } from '../../../components/icons';
import { accessSummaryText, capabilityAccessMarks } from '../../../lib/access-boundary-labels';
import { countLabel } from '../../../lib/format';
import { getAgents, getPolicy } from '../../../lib/governance-data';
import { isRegisteredOperationType, operationLabel, RESERVED_OPERATIONS } from '../../../lib/governance-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { changePolicy } from '../actions';
import { SettingsFrame } from '../settings-frame';
import { GrantFields } from './grant-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Agenti e permessi · Iconweave OS' };

const BASE = '/impostazioni/agenti';

export default async function AgentsPage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const [policy, agents] = await Promise.all([getPolicy(), getAgents()]);
  if (policy.kind !== 'ok' || agents.kind !== 'ok') {
    if (policy.kind === 'error' || agents.kind === 'error') {
      const message = policy.kind === 'error' ? policy.message : agents.kind === 'error' ? agents.message : '';
      return (
        <SettingsFrame tab="agenti" title="Agenti e permessi">
          <Notice tone="error">{message}</Notice>
        </SettingsFrame>
      );
    }
    return <ServiceUnavailable retryHref={BASE} />;
  }
  const { version, capabilities, access } = policy.data;
  const accessSummary = access ? accessSummaryText(access) : null;
  const now = new Date();
  const keys = new Set(agents.data.items.map((agent) => agent.key));
  const orphans = capabilities.filter((capability) => !keys.has(capability.agentKey));

  return (
    <SettingsFrame
      tab="agenti"
      title="Agenti e permessi"
      meta={
        <>
          <span>Policy alla versione {version}</span>
          <span>{countLabel(capabilities.length, 'permesso concesso', 'permessi concessi')}</span>
        </>
      }
    >
      <Notice tone="info">
        Un agente non ha alcun permesso finché non lo concedi tu: senza permesso ogni sua azione è negata, anche una lettura.
        {capabilities.length === 0 && ' Oggi nessun agente ha permessi.'} Concedere e riattivare allentano la policy e chiedono
        motivazione ed evidenze; sospendere e revocare la restringono e chiedono un motivo. Ogni modifica crea una nuova versione.
      </Notice>
      {accessSummary && (
        <div id="confini">
          <Notice tone={accessSummary.tone}>{accessSummary.text}</Notice>
        </div>
      )}
      {agents.data.items.length === 0 ? (
        <Card>
          <EmptyState icon={<ShieldIcon size={26} />} title="Nessun agente registrato">
            Gli attori di sistema nascono con il seed dell&apos;azienda.
          </EmptyState>
        </Card>
      ) : (
        agents.data.items.map((agent) => (
          <AgentCard
            key={agent.id}
            agent={agent}
            version={version}
            now={now}
            access={access}
            capabilities={capabilities.filter((capability) => capability.agentKey === agent.key)}
          />
        ))
      )}
      {orphans.length > 0 && (
        <Card title="Permessi di agenti non registrati">
          <Notice tone="error">Questi permessi sono nella policy ma l&apos;agente non è registrato: il Governor li ignora.</Notice>
          {orphans.map((capability) => (
            <CapabilityView
              key={`${capability.agentKey} ${capability.operationType}`}
              capability={capability}
              now={now}
              access={capabilityAccessMarks(access, capability.agentKey, capability.operationType)}
              {...(access ? { unusedDays: access.unusedDays } : {})}
            />
          ))}
        </Card>
      )}
      <Card title="Riservate al proprietario">
        <p className="card-note">
          Queste operazioni sono di livello L3: le esegui solo tu, fuori dagli agenti. Non compaiono tra quelle concedibili e il
          Governor le nega sempre.
        </p>
        <ul className="gov-values">
          {RESERVED_OPERATIONS.map((operation) => (
            <li key={operation.type}>
              {operation.label} <code className="gov-code">{operation.type}</code>
            </li>
          ))}
        </ul>
      </Card>
    </SettingsFrame>
  );
}

function AgentCard({
  agent,
  version,
  now,
  access,
  capabilities,
}: {
  agent: AgentResponse;
  version: number;
  now: Date;
  access: PolicyAccessResponse | undefined;
  capabilities: CapabilityResponse[];
}) {
  return (
    <Card
      title={agent.name}
      className="gov-agent"
      action={agent.active ? <Pill tone="success">Attivo</Pill> : <Pill tone="neutral">Non attivo</Pill>}
    >
      <p className="gov-agent-meta">
        Chiave <code className="gov-code">{agent.key}</code> · {countLabel(capabilities.length, 'permesso', 'permessi')}
        {!agent.active && ' · Un agente non attivo è negato dal Governor anche con i permessi.'}
      </p>
      {capabilities.length === 0 ? (
        <p className="gov-empty">Nessun permesso: ogni azione di questo agente è negata.</p>
      ) : (
        <div className="gov-caps">
          {capabilities.map((capability) => (
            <CapabilityView
              key={capability.operationType}
              capability={capability}
              now={now}
              access={capabilityAccessMarks(access, capability.agentKey, capability.operationType)}
              {...(access ? { unusedDays: access.unusedDays } : {})}
              actions={<CapabilityActions capability={capability} version={version} agentName={agent.name} />}
            />
          ))}
        </div>
      )}
      <div className="ui-button-row">
        <DialogButton
          label="Concedi un permesso"
          variant="primary"
          title={`Concedi un permesso a ${agent.name}`}
          description="Concedere allenta la policy: servono motivazione ed evidenze. Se l'agente ha già un permesso per la stessa operazione, i nuovi limiti lo sostituiscono."
        >
          <ActionForm action={changePolicy.bind(null, 'grant')} spec="capabilityGrant" label={`Concedi un permesso a ${agent.name}`}>
            <PolicyRef agentKey={agent.key} version={version} />
            <GrantFields />
            <FormActions>
              <SubmitButton>Concedi</SubmitButton>
              <DialogCancel />
            </FormActions>
          </ActionForm>
        </DialogButton>
      </div>
    </Card>
  );
}

/** Agente, operazione e versione letta: campi nascosti della modifica (la versione la controlla l'API). */
function PolicyRef({ agentKey, version, operationType }: { agentKey: string; version: number; operationType?: string }) {
  return (
    <>
      <input type="hidden" name="agentKey" value={agentKey} />
      <input type="hidden" name="expectedVersion" value={String(version)} />
      {operationType !== undefined && <input type="hidden" name="operationType" value={operationType} />}
    </>
  );
}

function CapabilityActions({ capability, version, agentName }: { capability: CapabilityResponse; version: number; agentName: string }) {
  const name = `${operationLabel(capability.operationType)} (${agentName})`;
  const ref = <PolicyRef agentKey={capability.agentKey} version={version} operationType={capability.operationType} />;
  // Operazione non più nel registro: il Governor la ignora e rifiuta riattivazione e sospensione; resta solo la revoca.
  const registered = isRegisteredOperationType(capability.operationType);
  return (
    <>
      {!registered ? null : capability.suspension ? (
        <DialogButton
          label="Riattiva"
          title="Riattiva il permesso"
          description={`${name}. Riattivare allenta la policy: servono motivazione ed evidenze.`}
        >
          <ActionForm action={changePolicy.bind(null, 'reactivate')} spec="capabilityReactivate" label={`Riattiva ${name}`}>
            {ref}
            <TextAreaField name="reason" label="Motivazione" required rows={2} maxLength={1000} />
            <TextAreaField name="evidence" label="Evidenze" required rows={3} maxLength={4000} hint="Su cosa ti basi: verifica fatta, documento, verbale." />
            <FormActions>
              <SubmitButton>Riattiva</SubmitButton>
              <DialogCancel />
            </FormActions>
          </ActionForm>
        </DialogButton>
      ) : (
        <DialogButton
          label="Sospendi"
          title="Sospendi il permesso"
          description={`${name}. Il permesso resta nella policy ma il Governor nega le azioni finché non lo riattivi.`}
        >
          <ActionForm action={changePolicy.bind(null, 'suspend')} spec="capabilitySuspend" label={`Sospendi ${name}`}>
            {ref}
            <TextAreaField name="reason" label="Motivo della sospensione" required rows={2} maxLength={1000} />
            <FormActions>
              <SubmitButton>Sospendi</SubmitButton>
              <DialogCancel />
            </FormActions>
          </ActionForm>
        </DialogButton>
      )}
      <DialogButton
        label="Revoca"
        variant="ghost"
        title="Revoca il permesso"
        description={`${name}. Il permesso esce dalla policy: per riaverlo andrà concesso di nuovo, con evidenze. Resta nella storia delle versioni.`}
      >
        <ActionForm action={changePolicy.bind(null, 'revoke')} spec="capabilityRevoke" label={`Revoca ${name}`}>
          {ref}
          <TextAreaField name="reason" label="Motivo della revoca" required rows={2} maxLength={1000} />
          <FormActions>
            <SubmitButton>Revoca</SubmitButton>
            <DialogCancel>Indietro</DialogCancel>
          </FormActions>
        </ActionForm>
      </DialogButton>
    </>
  );
}
