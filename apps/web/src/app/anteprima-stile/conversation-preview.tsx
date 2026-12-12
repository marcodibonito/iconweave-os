// Conversazione nel compito con dati dimostrativi (puntata 87, anteprima dello stile, solo in sviluppo): cronologia di un
// compito in corso con un messaggio in attesa, un aggiornamento con le risposte e «Rispondi», un messaggio risposto;
// cronologia di un compito annullato con un messaggio chiuso senza risposta; aggiornamento con l'avviso
// `QUESTION_UNANSWERED`; riga «Da guardare» della Home; modulo del nuovo messaggio. Nessuna chiamata all'API.
import { AgentTaskMessageForm, AgentTaskTimeline } from '../../components/agent-task-conversation';
import { AgentTaskUpdateText } from '../../components/agent-task-update';
import { Card } from '../../components/ui';
import { homeMessagesText, TIMELINE_NOTE } from '../../lib/agent-task-conversation-labels';
import { previewSubmit } from './actions';
import {
  DEMO_MESSAGE_SUMMARY,
  DEMO_REPLY_CHECKS,
  DEMO_REPLY_INPUT,
  DEMO_REPLY_OUTPUT,
  DEMO_TIMELINE,
  DEMO_TIMELINE_CLOSED,
} from './conversation-preview-data';

export function ConversationPreview() {
  return (
    <>
      <Card title="Conversazione nel compito: in attesa, risposto e «Rispondi» (demo)" className="span-7">
        <AgentTaskMessageForm action={previewSubmit} />
        <p className="card-note">{TIMELINE_NOTE}</p>
        <AgentTaskTimeline items={DEMO_TIMELINE} agentLabel="CFO" replyAction={previewSubmit} />
      </Card>
      <Card title="Compito annullato: messaggio chiuso senza risposta (demo)" className="span-5">
        <p className="card-note">Il compito è chiuso: i messaggi non si scrivono più.</p>
        <AgentTaskTimeline items={DEMO_TIMELINE_CLOSED} agentLabel="CFO" replyAction={null} />
        <h3 className="report-subtitle">Riga «Da guardare» della Home</h3>
        <p className="card-note">{homeMessagesText(DEMO_MESSAGE_SUMMARY)}</p>
      </Card>
      <Card title="Aggiornamento con un messaggio rimasto senza risposta: avviso (demo)" className="span-12">
        <AgentTaskUpdateText output={DEMO_REPLY_OUTPUT} checks={DEMO_REPLY_CHECKS} input={DEMO_REPLY_INPUT} />
      </Card>
    </>
  );
}
