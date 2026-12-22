// Compiti degli agenti e battito con dati dimostrativi (anteprima dello stile, solo in sviluppo): elenco a schede sotto
// 56rem, scheda di un compito in corso con collegamento, spesa, battito saltato, note e storia; aggiornamento dal battito
// con un errore grave nei controlli e l'avviso di dati cambiati; richiesta spenta su una proposta del CEO; battito acceso
// con la stima del mese e i compiti saltati, battito mai impostato. Nessuna chiamata all'API.
import {
  AgentTaskContent,
  AgentTaskHeartbeatView,
  AgentTaskHistory,
  AgentTaskNotes,
  AgentTaskTable,
  HeartbeatEstimate,
  HeartbeatSkipped,
  HeartbeatStatus,
  HeartbeatVersions,
} from '../../components/agent-tasks';
import { AgentTaskUpdateText } from '../../components/agent-task-update';
import { AgentTaskUpdateView } from '../../components/agent-task-update-section';
import { HeartbeatForm } from '../../components/heartbeat-form';
import { ProposedTasksGroup, TaskPlanningRequestCard } from '../../components/proposed-tasks';
import { TaskPlanningText } from '../../components/task-planning';
import { ReportFacts } from '../../components/agent-reports';
import { taskProposalCapText, TASK_PROPOSAL_CAP_NOTE } from '../../lib/task-proposal-cap-labels';
import { Card } from '../../components/ui';
import { AUTONOMY_NOTE, updateStaleness } from '../../lib/agent-task-labels';
import { previewSubmit, previewTaskSubmit } from './actions';
import {
  DEMO_EMAIL_CREATED,
  DEMO_EMAIL_DISCARDED_CHECKS,
  DEMO_EMAIL_DISCARDED_PERMISSION,
  DEMO_EMAIL_QUEUED,
  DEMO_EMAIL_TASK_DETAIL,
  DEMO_HEARTBEAT,
  DEMO_HEARTBEAT_OFF,
  DEMO_HEARTBEAT_FAILING_SKIPS,
  DEMO_HEARTBEAT_SPENDING_SKIPS,
  DEMO_HEARTBEAT_VERSIONS,
  DEMO_CLEAN_PLANNING_CHECKS,
  DEMO_CLEAN_PLANNING_OUTPUT,
  DEMO_CLEAN_PLANNING_PROPOSALS,
  DEMO_PLANNING_CHECKS,
  DEMO_PLANNING_FACTS,
  DEMO_PLANNING_FACTS_V1,
  DEMO_PLANNING_GRAVE_CHECKS,
  DEMO_PLANNING_GRAVE_OUTPUT,
  DEMO_PLANNING_GRAVE_PROPOSALS,
  DEMO_PLANNING_INPUT,
  DEMO_PLANNING_OUTPUT,
  DEMO_PLANNING_PREFLIGHT,
  DEMO_PLANNING_PROPOSALS,
  DEMO_PROPOSED_TASK,
  DEMO_PROPOSED_TASKS_WITH_ISSUES,
  DEMO_TASK_PROPOSAL_LIMITS,
  DEMO_TASK_DETAIL,
  DEMO_TASK_FAILING,
  DEMO_TASK_RETRYING,
  DEMO_TASK_NOTES,
  DEMO_TASKS,
  DEMO_UPDATE,
  DEMO_UPDATE_ITEMS,
  DEMO_UPDATE_PREFLIGHT,
  DEMO_UPDATE_PREFLIGHT_PROPOSED,
} from './tasks-preview-data';

export function TasksPreview() {
  const stale = updateStaleness(DEMO_UPDATE.input, { version: DEMO_TASK_DETAIL.version, noteCount: DEMO_TASK_DETAIL.noteCount });
  return (
    <>
      <div className="span-12">
        <ProposedTasksGroup
          tasks={[DEMO_PROPOSED_TASK]}
          total={1}
          failed={false}
          accept={previewTaskSubmit}
          reject={previewTaskSubmit}
          limits={DEMO_TASK_PROPOSAL_LIMITS}
        />
      </div>
      <div className="span-12">
        <ProposedTasksGroup
          tasks={DEMO_PROPOSED_TASKS_WITH_ISSUES}
          total={2}
          failed={false}
          accept={previewTaskSubmit}
          reject={previewTaskSubmit}
          limits={null}
        />
      </div>
      <Card title="Proposte del CEO vere: un’azione del proprietario, un dato ripulito, un compito simile (demo)" className="span-12">
        <TaskPlanningText output={DEMO_CLEAN_PLANNING_OUTPUT} checks={DEMO_CLEAN_PLANNING_CHECKS} proposals={DEMO_CLEAN_PLANNING_PROPOSALS} input={DEMO_PLANNING_INPUT} />
      </Card>
      <div className="span-12">
        <TaskPlanningRequestCard preflight={DEMO_PLANNING_PREFLIGHT} action={previewSubmit} />
      </div>
      <Card title="Proposte del CEO: una nata, una oltre il tetto, un doppione (demo)" className="span-7">
        <TaskPlanningText output={DEMO_PLANNING_OUTPUT} checks={DEMO_PLANNING_CHECKS} proposals={DEMO_PLANNING_PROPOSALS} input={DEMO_PLANNING_INPUT} />
      </Card>
      <Card title="Proposte del CEO con un errore grave: nessun compito nato (demo)" className="span-5">
        <TaskPlanningText output={DEMO_PLANNING_GRAVE_OUTPUT} checks={DEMO_PLANNING_GRAVE_CHECKS} proposals={DEMO_PLANNING_GRAVE_PROPOSALS} input={DEMO_PLANNING_INPUT} />
      </Card>
      <Card title="Dati inviati al CEO per le proposte: presentate e in coda (demo)" className="span-6">
        <ReportFacts input={DEMO_PLANNING_FACTS as unknown as Record<string, unknown>} inputHash={null} taskKey="ceo.task_planning" />
      </Card>
      <Card title="Dati inviati di una richiesta di prima: coda non distinta (demo)" className="span-6">
        <ReportFacts input={DEMO_PLANNING_FACTS_V1 as unknown as Record<string, unknown>} inputHash={null} taskKey="ceo.task_planning" />
      </Card>
      <Card title="Tetto dei compiti proposti dal CEO (demo)" className="span-6">
        <p className="card-note">{taskProposalCapText(DEMO_TASK_PROPOSAL_LIMITS)}</p>
        <p className="card-note">{TASK_PROPOSAL_CAP_NOTE}</p>
      </Card>
      <Card title="Compiti degli agenti (demo)" className="span-12">
        <p className="card-note">{AUTONOMY_NOTE}</p>
        <AgentTaskTable items={DEMO_TASKS} />
      </Card>
      <Card title="Compito in corso: contenuto e battito (demo)" className="span-7">
        <AgentTaskContent task={DEMO_TASK_DETAIL} />
        <h3 className="report-subtitle">Battito</h3>
        <AgentTaskHeartbeatView task={DEMO_TASK_DETAIL} />
      </Card>
      <Card title="Note e storia del compito (demo)" className="span-5">
        <AgentTaskNotes notes={DEMO_TASK_NOTES} />
        <h3 className="report-subtitle">Storia</h3>
        <AgentTaskHistory transitions={DEMO_TASK_DETAIL.transitions} />
      </Card>
      <Card title="Aggiornamento del CFO con un errore grave (demo)" className="span-12">
        <AgentTaskUpdateView
          task={DEMO_TASK_DETAIL}
          preflight={DEMO_UPDATE_PREFLIGHT}
          items={DEMO_UPDATE_ITEMS}
          latest={DEMO_UPDATE}
          stale={stale}
          refreshing={false}
          action={previewSubmit}
        />
      </Card>
      <Card title="Aggiornamento su una proposta del CEO: richiesta spenta (demo)" className="span-6">
        <AgentTaskUpdateView
          task={{ updateAllowed: true, updateTaskKey: 'cmo.task_update' }}
          preflight={{ ...DEMO_UPDATE_PREFLIGHT_PROPOSED, taskKey: 'cmo.task_update', agentKey: 'cmo' }}
          items={[]}
          latest={null}
          stale={[]}
          refreshing={false}
          action={previewSubmit}
        />
      </Card>
      <Card title="Compito con il permesso di proporre email (demo)" className="span-12">
        <AgentTaskContent task={DEMO_EMAIL_TASK_DETAIL} />
      </Card>
      {(
        [
          ['Email proposta: in attesa del tuo consenso (demo)', DEMO_EMAIL_CREATED],
          ['Email proposta: richiesta in coda per il tetto (demo)', DEMO_EMAIL_QUEUED],
          ['Email proposta: scartata per i controlli (demo)', DEMO_EMAIL_DISCARDED_CHECKS],
          ['Email proposta: scartata, permesso spento (demo)', DEMO_EMAIL_DISCARDED_PERMISSION],
        ] as const
      ).map(([title, report]) => (
        <Card key={title} title={title} className="span-6">
          {report.output && 'suggestedStatus' in report.output && (
            <AgentTaskUpdateText output={report.output} checks={report.checks} actionProposal={report.actionProposal} input={report.input} />
          )}
        </Card>
      ))}
      <Card title="Battito acceso: stato e cambio (demo)" className="span-6">
        <HeartbeatStatus heartbeat={DEMO_HEARTBEAT} />
        <HeartbeatForm heartbeat={DEMO_HEARTBEAT} action={previewSubmit} />
      </Card>
      <Card title="Battito: stima del mese e compiti saltati (demo)" className="span-12">
        <HeartbeatEstimate heartbeat={DEMO_HEARTBEAT} />
        <h3 className="report-subtitle">Compiti saltati</h3>
        <HeartbeatSkipped skipped={DEMO_HEARTBEAT.skipped} />
        <h3 className="report-subtitle">Versioni</h3>
        <HeartbeatVersions versions={DEMO_HEARTBEAT_VERSIONS} />
      </Card>
      <Card title="Battito fermo per la spesa: che cosa è successo e che cosa fare (demo)" className="span-12">
        <HeartbeatSkipped skipped={DEMO_HEARTBEAT_SPENDING_SKIPS} />
      </Card>
      <Card title="Battito fermo per gli errori: elenco dei saltati (demo)" className="span-12">
        <HeartbeatSkipped skipped={DEMO_HEARTBEAT_FAILING_SKIPS} />
      </Card>
      <Card title="Battito di un compito fermo per gli errori (demo)" className="span-6">
        <AgentTaskHeartbeatView task={DEMO_TASK_FAILING} />
      </Card>
      <Card title="Battito di un compito in attesa dopo due errori (demo)" className="span-6">
        <AgentTaskHeartbeatView task={DEMO_TASK_RETRYING} />
      </Card>
      <Card title="Battito mai impostato (demo)" className="span-6">
        <HeartbeatStatus heartbeat={DEMO_HEARTBEAT_OFF} />
        <HeartbeatEstimate heartbeat={DEMO_HEARTBEAT_OFF} />
        <HeartbeatForm heartbeat={DEMO_HEARTBEAT_OFF} action={previewSubmit} />
      </Card>
    </>
  );
}
