import { AgentTaskEmailForm } from '../../../components/agent-task-email-form';
import { FormActions, SubmitButton } from '../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { AGENT_TASK_BASE, AUTONOMY_NOTE } from '../../../lib/agent-task-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { createAgentTask } from '../actions';
import { agentTaskChoices } from '../task-choices';
import { AgentTaskFields } from '../task-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuovo compito · Iconweave OS' };

export default async function NewAgentTaskPage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${AGENT_TASK_BASE}/nuovo`} />;
  const choices = await agentTaskChoices();
  return (
    <WorkPage section="compiti" header={<PageHeader eyebrow="Compiti" title="Nuovo compito" back={{ href: AGENT_TASK_BASE, label: 'Compiti' }} />}>
      <Card>
        <AgentTaskEmailForm action={createAgentTask} spec="agentTaskCreate" label="Nuovo compito" previous={false}>
          <p className="ui-form-note">I campi con * sono obbligatori. Il compito nasce aperto. {AUTONOMY_NOTE}</p>
          <AgentTaskFields choices={choices} />
          <FormActions>
            <SubmitButton>Crea il compito</SubmitButton>
            <ButtonLink href={AGENT_TASK_BASE}>Annulla</ButtonLink>
          </FormActions>
        </AgentTaskEmailForm>
      </Card>
    </WorkPage>
  );
}
