// Sezione «Pareri» nella scheda di un'iniziativa (baseline sezione 19, UC 03): una scheda comprimibile per agente (CMO:
// problema e interesse; CTO: fattibilità; CFO: investimento e sostenibilità; CEO: raccomandazione), chiusa all'apertura
// con il nome e lo stato in breve nella riga, aperta da sola mentre un parere è in coda o in preparazione. Dentro: che
// cosa partirebbe e chi lo scriverebbe (verifica preventiva dell'API), la richiesta con la conferma (modello, regione,
// dati in parole, costo massimo) o spenta con il motivo e i rimandi (modello dell'agente, spesa, forzature), l'ultimo
// parere come testo semplice con l'avvertenza, i giudizi in parole e i controlli, l'avviso se è superato, l'aggiornamento
// automatico e il rimando al rapporto completo. Nessun agente cambia l'iniziativa né decide nulla.
import {
  type AgentReportListItem,
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  type InitiativeJournalListResponse,
  type InitiativeOpinionTaskKey,
  isInitiativeOpinionOutput,
  type ListResponse,
  parseInitiativeReviewChecks,
} from '@iconweave/contracts';
import Link from 'next/link';
import { requestInitiativeOpinion } from '../app/iniziative/review-actions';
import { isActiveReport, reportHref, reportTask, shortOutcome } from '../lib/agent-report-labels';
import { apiGet } from '../lib/api-data';
import { formatDateTime } from '../lib/format';
import {
  OPINION_CLOSED_TEXT,
  OPINION_TASKS,
  OPINION_TITLE,
  opinionAnchor,
  opinionCardOpen,
  opinionCardStatus,
  opinionJudgments,
  opinionModelHref,
  opinionStaleness,
  OVERRIDES_HREF,
} from '../lib/initiative-review-labels';
import { BUDGET_HREF } from '../lib/model-budget-labels';
import { ReportFacts, ReportOutcome, ReportPreflight, ReportRequestButton, ReportStatusPill } from './agent-reports';
import { AutoRefresh } from './auto-refresh';
import { CollapsibleCard } from './collapsible-card';
import { InitiativeOpinionText } from './initiative-review';
import { Notice, Pill } from './ui';

/** Quanti pareri per compito si mostrano nella scheda dell'iniziativa. */
export const INITIATIVE_OPINION_HISTORY = 5;

interface JournalState {
  journalTotal: number | null;
  lastEntryAt: string | null;
}

export async function InitiativeReviewSection({ initiativeId, version, open }: { initiativeId: string; version: number; open: boolean }) {
  const journal = await apiGet<InitiativeJournalListResponse>(`/initiatives/${encodeURIComponent(initiativeId)}/journal?limit=1`);
  const journalState: JournalState = {
    journalTotal: journal.kind === 'ok' ? journal.data.total : null,
    lastEntryAt: journal.kind === 'ok' ? (journal.data.items[0]?.createdAt ?? null) : null,
  };
  return (
    <div className="initiative-opinions">
      {OPINION_TASKS.map((taskKey) => (
        <OpinionCard key={taskKey} taskKey={taskKey} initiativeId={initiativeId} version={version} open={open} journal={journalState} />
      ))}
    </div>
  );
}

async function OpinionCard({
  taskKey,
  initiativeId,
  version,
  open,
  journal,
}: {
  taskKey: InitiativeOpinionTaskKey;
  initiativeId: string;
  version: number;
  open: boolean;
  journal: JournalState;
}) {
  const initiative = encodeURIComponent(initiativeId);
  const task = reportTask(taskKey);
  const [preflight, history] = await Promise.all([
    open ? apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${taskKey}&initiativeId=${initiative}`) : Promise.resolve(null),
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${taskKey}&initiativeId=${initiative}&limit=${INITIATIVE_OPINION_HISTORY}`),
  ]);
  const items = history.kind === 'ok' ? history.data.items : [];
  const latestItem = items[0] ?? null;
  const latest = latestItem ? await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(latestItem.id)}`) : null;
  const latestReport = latest?.kind === 'ok' ? latest.data : null;
  const output = latestReport?.status === 'completed' && latestReport.output && isInitiativeOpinionOutput(latestReport.output) ? latestReport.output : null;
  const stale =
    output !== null && latestReport !== null
      ? opinionStaleness(taskKey, latestReport.input, preflight?.kind === 'ok' ? preflight.data.facts : null, { version, ...journal })
      : [];
  const checks = output !== null ? parseInitiativeReviewChecks(latestReport?.checks ?? null) : null;
  const preflightFacts = preflight === null ? null : preflight.kind === 'ok' ? ({ kind: 'ok', data: preflight.data } as const) : ({ kind: 'failed' } as const);
  const cardFacts = { preflight: preflightFacts, latest: latestItem };
  const status = opinionCardStatus({
    ...cardFacts,
    judgments: output === null ? [] : opinionJudgments(output),
    stale: stale.length > 0,
    checksPassed: checks === null ? null : checks.passed,
  });
  const refreshing = (preflight?.kind === 'ok' && preflight.data.pending !== null) || (latestItem !== null && isActiveReport(latestItem.status));
  const action = requestInitiativeOpinion.bind(null, taskKey, initiativeId);

  return (
    <CollapsibleCard
      title={<span id={opinionAnchor(taskKey)}>{OPINION_TITLE[taskKey]}</span>}
      defaultOpen={opinionCardOpen(cardFacts)}
      className="initiative-opinion"
      status={status.map((item) => (
        <Pill key={item.label} tone={item.tone}>
          {item.label}
        </Pill>
      ))}
    >
      <AutoRefresh active={refreshing} />
      <p className="card-note">{task.intro}</p>

      <h3 className="report-subtitle">Chiedi {taskKey === 'ceo.initiative_recommendation' ? 'la raccomandazione' : 'il parere'}</h3>
      {preflight === null ? (
        <p className="card-note">{OPINION_CLOSED_TEXT}</p>
      ) : preflight.kind === 'ok' ? (
        <>
          <ReportPreflight preflight={preflight.data} />
          {preflight.data.facts !== null && (
            <details className="approval-raw">
              <summary>Dati che partirebbero adesso, campo per campo</summary>
              <ReportFacts input={preflight.data.facts} inputHash={null} taskKey={taskKey} />
            </details>
          )}
          <div className="report-request">
            <ReportRequestButton preflight={preflight.data} action={action} />
          </div>
          <p className="card-note">
            Serve un modello per il {task.agent.name} che tratti dati riservati in Europa o sui nostri server (
            <Link href={opinionModelHref(taskKey)}>Modello del {task.agent.name}</Link>, o una forzatura in{' '}
            <Link href={OVERRIDES_HREF}>Forzature</Link>) e un tetto di spesa (<Link href={BUDGET_HREF}>Spesa dei modelli</Link>).
          </p>
        </>
      ) : (
        <Notice tone="error">Non riesco a sapere ora chi scriverebbe {task.the}: riprova più tardi.</Notice>
      )}

      <h3 className="report-subtitle">{taskKey === 'ceo.initiative_recommendation' ? 'Ultima raccomandazione' : 'Ultimo parere'}</h3>
      {latestItem === null ? (
        <p className="card-note">Nessuna richiesta finora per questa iniziativa.</p>
      ) : latestReport !== null ? (
        <>
          <p className="report-level">
            <ReportStatusPill status={latestReport.status} />{' '}
            <span className="ui-item-detail">chiesto il {formatDateTime(latestReport.requestedAt)}</span>{' '}
            <Link href={reportHref(latestReport.id)} className="ui-row-link">
              Apri il rapporto completo
            </Link>
          </p>
          {stale.length > 0 && (
            <Notice tone="info">
              {taskKey === 'ceo.initiative_recommendation' ? 'La raccomandazione è stata scritta' : 'Il parere è stato scritto'} su dati diversi da quelli
              di adesso: {stale.join(' ')} Puoi chiederne {taskKey === 'ceo.initiative_recommendation' ? 'una nuova' : 'uno nuovo'}.
            </Notice>
          )}
          {output !== null ? (
            <InitiativeOpinionText output={output} checks={latestReport.checks} input={latestReport.input} onInitiativePage />
          ) : (
            <ReportOutcome report={latestReport} />
          )}
        </>
      ) : (
        <Notice tone="error">Non riesco a leggere ora l’ultima richiesta: riprova più tardi.</Notice>
      )}

      {items.length > 1 && (
        <>
          <h3 className="report-subtitle">Precedenti</h3>
          <ul className="report-suggestions">
            {items.slice(1).map((item) => (
              <li key={item.id}>
                <Link href={reportHref(item.id)} className="ui-row-link">
                  {formatDateTime(item.requestedAt)}
                </Link>{' '}
                · <ReportStatusPill status={item.status} /> <span className="ui-item-detail">{shortOutcome(item)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </CollapsibleCard>
  );
}
