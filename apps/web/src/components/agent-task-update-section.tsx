// Sezione «Aggiornamenti dell'agente» nella scheda di un compito: chi lo scriverebbe e che cosa partirebbe (verifica
// preventiva dell'API per questo compito), «Chiedi un aggiornamento adesso» con la conferma (modello, regione, dati in
// parole, costo massimo) o spento con il motivo e i rimandi, l'ultimo aggiornamento come testo semplice con l'avvertenza,
// lo stato suggerito (mai applicato) e i controlli, l'avviso se il compito è cambiato o ha note nuove dopo, l'aggiornamento
// automatico mentre è in coda o in preparazione e una breve storia. L'agente non cambia il compito.
import {
  type AgentReportListItem,
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  type AgentTaskDetailResponse,
  isAgentTaskUpdateOutput,
  type ListResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { requestAgentTaskUpdate } from '../app/compiti/actions';
import { isActiveReport, reportHref, shortOutcome } from '../lib/agent-report-labels';
import { actionProposalSituation } from '../lib/agent-task-action-labels';
import { AGENT_TASK_UPDATE_HISTORY, updateStaleness } from '../lib/agent-task-labels';
import { apiGet } from '../lib/api-data';
import { formatDateTime } from '../lib/format';
import type { FormState } from '../lib/form-state';
import { BUDGET_HREF } from '../lib/model-budget-labels';
import { originLabel } from '../lib/report-schedule-labels';
import { ReportFacts, ReportOutcome, ReportPreflight, ReportRequestButton, ReportStatusPill } from './agent-reports';
import { AgentTaskUpdateText } from './agent-task-update';
import { LiveTopics } from './live-updates';
import { Notice } from './ui';

export async function AgentTaskUpdateSection({ task }: { task: AgentTaskDetailResponse }) {
  const id = encodeURIComponent(task.id);
  const taskKey = task.updateTaskKey;
  const [preflight, history] = await Promise.all([
    task.updateAllowed ? apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${taskKey}&agentTaskId=${id}`) : Promise.resolve(null),
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?agentTaskId=${id}&limit=${AGENT_TASK_UPDATE_HISTORY}`),
  ]);
  const items = history.kind === 'ok' ? history.data.items : [];
  const latestItem = items[0] ?? null;
  const latest = latestItem ? await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(latestItem.id)}`) : null;
  const refreshing = (preflight?.kind === 'ok' && preflight.data.pending !== null) || (latestItem !== null && isActiveReport(latestItem.status));
  const stale = latest?.kind === 'ok' && latest.data.status === 'completed' ? updateStaleness(latest.data.input, { version: task.version, noteCount: task.noteCount }) : [];

  return (
    <AgentTaskUpdateView
      task={task}
      preflight={preflight === null ? null : preflight.kind === 'ok' ? preflight.data : 'error'}
      items={items}
      latest={latest === null ? null : latest.kind === 'ok' ? latest.data : 'error'}
      stale={stale}
      refreshing={refreshing}
      action={requestAgentTaskUpdate.bind(null, task.id, taskKey)}
    />
  );
}

/** Contenuto della sezione, puro: lo usa anche la pagina di anteprima dello stile con dati dimostrativi. */
export function AgentTaskUpdateView({
  task,
  preflight,
  items,
  latest,
  stale,
  refreshing,
  action,
}: {
  task: Pick<AgentTaskDetailResponse, 'updateAllowed' | 'updateTaskKey'>;
  preflight: AgentReportPreflightResponse | 'error' | null;
  items: readonly AgentReportListItem[];
  latest: AgentReportResponse | 'error' | null;
  stale: readonly string[];
  refreshing: boolean;
  action: (form: FormData) => Promise<FormState | undefined>;
}) {
  return (
    <div className="report-text">
      <LiveTopics topics={['reports', 'tasks']} />

      <h3 className="report-subtitle">Chiedi un aggiornamento</h3>
      {!task.updateAllowed || preflight === null ? (
        <p className="card-note">Gli aggiornamenti si chiedono solo su un compito aperto, in corso o bloccato.</p>
      ) : preflight === 'error' ? (
        <Notice tone="error">Non riesco a sapere ora chi scriverebbe l’aggiornamento: riprova più tardi.</Notice>
      ) : (
        <>
          <ReportPreflight preflight={preflight} />
          {preflight.facts !== null && (
            <details className="approval-raw">
              <summary>Dati che partirebbero adesso, campo per campo</summary>
              <ReportFacts input={preflight.facts} inputHash={null} taskKey={task.updateTaskKey} />
            </details>
          )}
          <div className="report-request">
            <ReportRequestButton preflight={preflight} action={action} />
          </div>
          <p className="card-note">
            Serve un modello per l’agente che tratti dati riservati in Europa o sui nostri server e un tetto di spesa (
            <Link href={BUDGET_HREF}>Spesa dei modelli</Link>).
          </p>
        </>
      )}

      <h3 className="report-subtitle">Ultimo aggiornamento</h3>
      {latest === null ? (
        <p className="card-note">Nessun aggiornamento finora per questo compito.</p>
      ) : latest === 'error' ? (
        <Notice tone="error">Non riesco a leggere ora l’ultimo aggiornamento: riprova più tardi.</Notice>
      ) : (
        <>
          <p className="report-level">
            <ReportStatusPill status={latest.status} /> <span className="ui-item-detail">{originLabel(latest.origin).label}, chiesto il {formatDateTime(latest.requestedAt)}</span>{' '}
            <Link href={reportHref(latest.id)} className="ui-row-link">
              Apri il rapporto completo
            </Link>
          </p>
          {stale.length > 0 && <Notice tone="info">L’aggiornamento è stato scritto su dati diversi da quelli di adesso: {stale.join(' ')} Puoi chiederne uno nuovo.</Notice>}
          {latest.output && isAgentTaskUpdateOutput(latest.output) ? (
            <AgentTaskUpdateText output={latest.output} checks={latest.checks} actionProposal={latest.actionProposal} input={latest.input} />
          ) : (
            <ReportOutcome report={latest} />
          )}
        </>
      )}

      {items.length > 1 && (
        <>
          <h3 className="report-subtitle">Aggiornamenti precedenti</h3>
          <ul className="report-suggestions">
            {items.slice(1).map((item) => (
              <li key={item.id}>
                <Link href={reportHref(item.id)} className="ui-row-link">
                  {formatDateTime(item.requestedAt)}
                </Link>{' '}
                · <ReportStatusPill status={item.status} /> <span className="ui-item-detail">{originLabel(item.origin).label} · {shortOutcome(item)}</span>
                {item.actionProposal && (
                  <>
                    {' '}
                    · <span className="ui-item-detail">Email proposta: {actionProposalSituation(item.actionProposal).label.toLowerCase()}</span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
