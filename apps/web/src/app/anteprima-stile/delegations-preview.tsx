// Deleghe a gradi con dati dimostrativi (anteprima dello stile, solo in sviluppo): nessuna delega con il gate mancante,
// modulo di concessione, delega attiva, quasi ferma, sospesa, ferma per la regola di arresto e scaduta, usi ammessi e
// negati, compito aperto con una delega fermo e preso in carico, proposta non aperta. Nessuna chiamata all'API.
import type { DelegationsResponse } from '@iconweave/contracts';
import { AgentTaskDelegationView, AgentTaskTable } from '../../components/agent-tasks';
import { DelegationCurrent, DelegationGrades, DelegationGrantPanel, DelegationHeldTasks, DelegationNever, DelegationUsesTable } from '../../components/delegations';
import { ProposedTasksGroup } from '../../components/proposed-tasks';
import { Card } from '../../components/ui';
import { previewDelegation, previewTaskSubmit } from './actions';
import {
  DEMO_DELEGATION_USES,
  DEMO_DELEGATIONS_ACTIVE,
  DEMO_DELEGATIONS_ALMOST,
  DEMO_DELEGATIONS_EXPIRED,
  DEMO_DELEGATIONS_NONE,
  DEMO_DELEGATIONS_READY,
  DEMO_DELEGATIONS_STOPPED,
  DEMO_DELEGATIONS_SUSPENDED,
  DEMO_TASK_HELD,
  DEMO_TASK_NOT_OPENED,
  DEMO_TASK_TAKEN,
} from './delegations-preview-data';

const ACTIONS = { update: previewDelegation, suspend: previewDelegation, reactivate: previewDelegation, revoke: previewDelegation };

function Current({ title, overview }: { title: string; overview: DelegationsResponse }) {
  return (
    <Card title={title} className="span-6">
      {overview.delegations.map((delegation) => (
        <DelegationCurrent key={delegation.id} overview={overview} delegation={delegation} actions={ACTIONS} />
      ))}
    </Card>
  );
}

function Grant({ title, overview }: { title: string; overview: DelegationsResponse }) {
  const activity = overview.activities[0];
  return (
    <Card title={title} className="span-6">
      {activity && <DelegationGrantPanel overview={overview} activity={activity} action={previewDelegation} />}
    </Card>
  );
}

export function DelegationsPreview() {
  return (
    <section id="deleghe" aria-label="Deleghe al CEO (demo)">
      <div className="grid">
        <Card title="Che cosa una delega non fa mai (demo)" className="span-6">
          <DelegationNever />
        </Card>
        <Card title="Gradi di autonomia, gate mancante (demo)" className="span-6">
          <DelegationGrades overview={DEMO_DELEGATIONS_NONE} />
        </Card>
        <Grant title="Concedi il grado B, gate mancante (demo)" overview={DEMO_DELEGATIONS_NONE} />
        <Grant title="Concedi il grado B, modulo (demo)" overview={DEMO_DELEGATIONS_READY} />
        <Current title="Delega attiva (demo)" overview={DEMO_DELEGATIONS_ACTIVE} />
        <Current title="Delega quasi ferma (demo)" overview={DEMO_DELEGATIONS_ALMOST} />
        <Current title="Delega sospesa, con un No-Go (demo)" overview={DEMO_DELEGATIONS_SUSPENDED} />
        <Current title="Delega ferma per la regola di arresto (demo)" overview={DEMO_DELEGATIONS_STOPPED} />
        <Current title="Delega scaduta (demo)" overview={DEMO_DELEGATIONS_EXPIRED} />
        <Card title="Compiti fermi da prendere in carico (demo)" className="span-6">
          <DelegationHeldTasks held={DEMO_DELEGATIONS_STOPPED.heldTasks} />
        </Card>
        <Card title="Usi della delega (demo)" className="span-12">
          <DelegationUsesTable items={DEMO_DELEGATION_USES} />
        </Card>
        <Card title="Compiti aperti con una delega (demo)" className="span-12">
          <AgentTaskTable items={[DEMO_TASK_HELD, DEMO_TASK_TAKEN]} />
        </Card>
        <Card title="Compito con delega, fermo (demo)" className="span-6">
          <AgentTaskDelegationView task={DEMO_TASK_HELD} action={previewDelegation} />
        </Card>
        <Card title="Compito con delega, preso in carico (demo)" className="span-6">
          <AgentTaskDelegationView task={DEMO_TASK_TAKEN} action={previewDelegation} />
        </Card>
      </div>
      <ProposedTasksGroup tasks={[DEMO_TASK_NOT_OPENED]} total={1} failed={false} accept={previewTaskSubmit} reject={previewTaskSubmit} limits={null} />
    </section>
  );
}
