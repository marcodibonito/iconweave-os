// Il compito che aspetta il proprietario, con dati dimostrativi (puntata 98, anteprima dello stile, solo in sviluppo):
// domande aperte col battito che aspetta, errore su una risposta col compito già cambiato, scadenza passata, segni
// nell'elenco e righe della Home.
import { AgentTaskHeartbeatView, AgentTaskTable } from '../../components/agent-tasks';
import { AgentTaskOverdueNotice, AgentTaskQuestionsView } from '../../components/agent-task-questions';
import { Card } from '../../components/ui';
import { homeOverdueText, homeQuestionsText } from '../../lib/agent-task-questions-labels';
import { previewSubmit } from './actions';
import { DEMO_ANSWERS_ERROR, DEMO_OPEN_QUESTIONS, DEMO_QUESTIONS_TASK } from './questions-preview-data';

export function QuestionsPreview() {
  return (
    <>
      <Card title="Domande dell’agente per te (demo)" className="span-6">
        <AgentTaskQuestionsView questions={DEMO_OPEN_QUESTIONS} heartbeat={DEMO_QUESTIONS_TASK.heartbeat} action={previewSubmit} />
      </Card>
      <Card title="Domande con una risposta da accorciare, compito cambiato (demo)" className="span-6">
        <AgentTaskQuestionsView questions={DEMO_OPEN_QUESTIONS} heartbeat={{ active: true, waitsForAnswers: false }} action={previewSubmit} initialState={DEMO_ANSWERS_ERROR} />
      </Card>
      <Card title="Scadenza passata e battito che aspetta (demo)" className="span-6">
        <AgentTaskOverdueNotice task={DEMO_QUESTIONS_TASK} />
        <AgentTaskHeartbeatView task={DEMO_QUESTIONS_TASK} />
      </Card>
      <Card title="Righe «Da guardare» della Home (demo)" className="span-6">
        <p className="card-note">{homeQuestionsText(1)}</p>
        <p className="card-note">{homeOverdueText(2)}</p>
      </Card>
      <Card title="Domande senza risposta e scadenza passata nell’elenco dei compiti (demo)" className="span-12">
        <AgentTaskTable items={[DEMO_QUESTIONS_TASK]} />
      </Card>
    </>
  );
}
