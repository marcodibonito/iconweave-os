// Chiusura proposta dall'agente con dati dimostrativi (puntata 91, anteprima dello stile, solo in sviluppo): in attesa su
// un compito principale con un sotto-compito aperto (avvisi e conferma che lo elenca), in attesa su un compito bloccato,
// rimandata, accettata con la storia, non più valida; segno nell'elenco, messaggio «non ancora», riga della Home.
import { AgentTaskClosureView } from '../../components/agent-task-closure';
import { AgentTaskMessageView } from '../../components/agent-task-conversation';
import { AgentTaskHistory, AgentTaskTable } from '../../components/agent-tasks';
import { Card } from '../../components/ui';
import { homeClosuresText } from '../../lib/agent-task-closure-labels';
import { previewSubmit } from './actions';
import {
  DEMO_CLOSURE_ACCEPTED,
  DEMO_CLOSURE_BLOCKED,
  DEMO_CLOSURE_DECLINED,
  DEMO_CLOSURE_HISTORY,
  DEMO_CLOSURE_MESSAGE,
  DEMO_CLOSURE_PENDING,
  DEMO_CLOSURE_SUPERSEDED,
  DEMO_CLOSURE_TASK,
  DEMO_CLOSURE_TASK_PARENT,
  DEMO_CLOSURE_WARNINGS,
} from './closure-preview-data';

export function ClosurePreview() {
  const actions = { accept: previewSubmit, decline: previewSubmit };
  return (
    <>
      <Card title="Chiusura proposta: aspetta la tua decisione (demo)" className="span-6">
        <AgentTaskClosureView task={DEMO_CLOSURE_TASK} closure={DEMO_CLOSURE_PENDING} {...actions} />
      </Card>
      <Card title="Chiusura proposta con avvisi e un sotto-compito aperto (demo)" className="span-6">
        <AgentTaskClosureView task={DEMO_CLOSURE_TASK_PARENT} closure={DEMO_CLOSURE_WARNINGS} {...actions} />
      </Card>
      <Card title="Chiusura proposta su un compito bloccato (demo)" className="span-6">
        <AgentTaskClosureView task={DEMO_CLOSURE_TASK} closure={DEMO_CLOSURE_BLOCKED} {...actions} />
      </Card>
      <Card title="Chiusura rimandata (demo)" className="span-6">
        <AgentTaskClosureView task={DEMO_CLOSURE_TASK} closure={DEMO_CLOSURE_DECLINED} {...actions} />
        <h3 className="report-subtitle">Nella conversazione</h3>
        <AgentTaskMessageView message={DEMO_CLOSURE_MESSAGE} />
      </Card>
      <Card title="Chiusura accettata, con la storia (demo)" className="span-6">
        <AgentTaskClosureView task={DEMO_CLOSURE_TASK} closure={DEMO_CLOSURE_ACCEPTED} {...actions} />
        <h3 className="report-subtitle">Storia</h3>
        <AgentTaskHistory transitions={DEMO_CLOSURE_HISTORY} />
      </Card>
      <Card title="Chiusura che non vale più; riga della Home (demo)" className="span-6">
        <AgentTaskClosureView task={DEMO_CLOSURE_TASK} closure={DEMO_CLOSURE_SUPERSEDED} {...actions} />
        <h3 className="report-subtitle">Riga «Da guardare» della Home</h3>
        <p className="card-note">{homeClosuresText(2)}</p>
      </Card>
      <Card title="Segno della chiusura proposta nell’elenco dei compiti (demo)" className="span-12">
        <AgentTaskTable items={[DEMO_CLOSURE_TASK]} />
      </Card>
    </>
  );
}
