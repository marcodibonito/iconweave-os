// Sotto-compiti con dati dimostrativi (puntata 88, anteprima dello stile, solo in sviluppo): un compito del CEO con tre
// sotto-compiti in stati diversi e la spesa della famiglia, un sotto-compito con il rimando al padre, un aggiornamento del
// CEO con le proposte create, aperte da una delega e scartate col motivo, la conferma di chiusura di un padre con due
// sotto-compiti aperti. Nessuna chiamata all'API.
import { AgentSubtasksView, OpenChildrenNotice } from '../../components/agent-subtasks';
import { AgentTaskTimelineUpdateView } from '../../components/agent-task-conversation';
import { Card } from '../../components/ui';
import { DEMO_SUBTASK_CHILD, DEMO_SUBTASK_PARENT, DEMO_SUBTASK_UPDATE } from './subtasks-preview-data';

export function SubtasksPreview() {
  return (
    <>
      <Card title="Sotto-compiti di un compito del CEO (demo)" className="span-7" id="sotto-compiti-demo">
        <AgentSubtasksView task={DEMO_SUBTASK_PARENT} />
      </Card>
      <Card title="Compito principale, dalla scheda di un sotto-compito (demo)" className="span-5">
        <AgentSubtasksView task={DEMO_SUBTASK_CHILD} />
        <h3 className="report-subtitle">Conferma di «Segna come fatto» sul compito principale</h3>
        <OpenChildrenNotice task={DEMO_SUBTASK_PARENT} to="done" />
      </Card>
      <Card title="Aggiornamento del CEO con le proposte di sotto-compiti (demo)" className="span-12">
        <AgentTaskTimelineUpdateView update={DEMO_SUBTASK_UPDATE} agentLabel="CEO" replyAction={null} />
      </Card>
    </>
  );
}
