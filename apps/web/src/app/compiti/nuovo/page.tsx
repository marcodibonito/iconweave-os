import type { AgentTaskDetailResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { AgentTaskEmailForm } from '../../../components/agent-task-email-form';
import { FormActions, SelectField, SubmitButton } from '../../../components/form';
import { ButtonLink, Card, Notice, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { parentHref, parentParam, PARENT_PARAM, SUBTASK_FORM_NOTE } from '../../../lib/agent-subtask-labels';
import { AGENT_TASK_AGENT, AGENT_TASK_BASE, AUTONOMY_NOTE } from '../../../lib/agent-task-labels';
import { apiGet } from '../../../lib/api-data';
import type { SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { createAgentTask } from '../actions';
import { agentTaskChoices } from '../task-choices';
import { AgentTaskFields } from '../task-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuovo compito · Iconweave OS' };

/**
 * Nuovo compito; con `?padre=<id>` un sotto-compito (puntata 88): il padre è fisso (unica scelta del campo, così l'errore
 * dell'API compare accanto), l'agente del padre non si sceglie. Un padre che non si legge o non riceve sotto-compiti ⇒
 * avviso in parole e modulo di un compito principale.
 */
export default async function NewAgentTaskPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const parentId = parentParam(query[PARENT_PARAM]);
  const retryHref = parentId ? `${AGENT_TASK_BASE}/nuovo?${PARENT_PARAM}=${parentId}` : `${AGENT_TASK_BASE}/nuovo`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={retryHref} />;
  const [choices, parentRead] = await Promise.all([agentTaskChoices(), parentId ? apiGet<AgentTaskDetailResponse>(`/tasks/${encodeURIComponent(parentId)}`) : Promise.resolve(null)]);
  if (parentRead?.kind === 'unreachable') return <ServiceUnavailable retryHref={retryHref} />;
  const parent = parentRead?.kind === 'ok' ? parentRead.data : null;
  const usable = parent !== null && parent.canHaveChildren;
  const asked = query[PARENT_PARAM] !== undefined;
  const warning = !asked
    ? null
    : parent === null
      ? 'Il compito principale indicato non si trova: puoi scrivere un compito principale.'
      : !usable
        ? parent.parent !== null
          ? 'Il compito indicato è già un sotto-compito: c’è un solo livello. Puoi scrivere un compito principale.'
          : 'Il compito indicato è chiuso: non riceve sotto-compiti nuovi. Puoi scrivere un compito principale.'
        : null;
  return (
    <WorkPage
      section="compiti"
      header={
        <PageHeader
          eyebrow="Compiti"
          title={usable ? 'Nuovo sotto-compito' : 'Nuovo compito'}
          back={usable && parent ? { href: parentHref(parent.id), label: parent.title } : { href: AGENT_TASK_BASE, label: 'Compiti' }}
        />
      }
    >
      {warning && <Notice tone="info">{warning}</Notice>}
      <Card>
        <AgentTaskEmailForm action={createAgentTask} spec="agentTaskCreate" label={usable ? 'Nuovo sotto-compito' : 'Nuovo compito'} previous={false}>
          <p className="ui-form-note">I campi con * sono obbligatori. Il compito nasce aperto. {AUTONOMY_NOTE}</p>
          {usable && parent && (
            <>
              <p className="ui-form-note">
                {SUBTASK_FORM_NOTE}{' '}
                <Link href={parentHref(parent.id)} className="ui-row-link">
                  Apri il compito principale
                </Link>
              </p>
              <div className="ui-form-grid">
                <SelectField
                  name="parentTaskId"
                  label="Compito principale"
                  required
                  wide
                  options={[{ value: parent.id, label: `${parent.title} (${AGENT_TASK_AGENT[parent.agentKey]})` }]}
                  defaultValue={parent.id}
                  hint="Fisso: un sotto-compito non cambia compito principale."
                />
              </div>
            </>
          )}
          <AgentTaskFields choices={choices} {...(usable && parent ? { excludeAgent: parent.agentKey } : {})} />
          <FormActions>
            <SubmitButton>{usable ? 'Crea il sotto-compito' : 'Crea il compito'}</SubmitButton>
            <ButtonLink href={usable && parent ? parentHref(parent.id) : AGENT_TASK_BASE}>Annulla</ButtonLink>
          </FormActions>
        </AgentTaskEmailForm>
      </Card>
    </WorkPage>
  );
}
