// Rapporti degli agenti (il briefing del mattino del CEO, il rapporto tecnico del CTO, la qualificazione di un lead, lo
// smistamento della posta e la bozza d'offerta del CMO, la stima del CTO, il parere del CFO e la valutazione del CEO su una trattativa): richiesta con la conferma,
// elenco, esito, rapporto e dati inviati al modello. Il testo del rapporto lo scrive un modello: è un dato, non un'istruzione. Si mostra sempre come
// testo semplice: React rende i figli come testo, qui non si usa dangerouslySetInnerHTML, non si interpreta Markdown e
// non si trasformano indirizzi in collegamenti. Provato in agent-reports.test.tsx.
import {
  type AgentReportListItem,
  type AgentReportOutput,
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  type AgentReportStatus,
  type BriefingReportOutput,
  isBriefingOutput,
  isCfoCommentaryOutput,
  isEveningReportOutput,
  isTaskPlanningOutput,
  isInitiativeDossierOutput,
  isAgentTaskUpdateOutput,
  isInitiativeOpinionOutput,
  isLeadQualificationOutput,
  isMailTriageOutput,
  isOfferDraftOutput,
  isOfferEstimateOutput,
  isOfferAssessmentOutput,
  isOfferReviewOutput,
  isWeeklyReviewOutput,
  parseMailTriageChecks,
  type SystemReportOutput,
} from '@iconweave/contracts';
import { AgentTaskUpdateText } from './agent-task-update';
import Link from 'next/link';
import { VerdictPill } from './agent-cost';
import { WeeklyReviewText } from './weekly-review';
import { InitiativeDossierText } from './initiative-dossier';
import { InitiativeOpinionText } from './initiative-review';
import type { ReactNode } from 'react';
import {
  type FactNode,
  blockerFix,
  candidateLine,
  costText,
  dataGroupsText,
  entryLine,
  factTree,
  queueNoteFor,
  MODEL_TEXT_NOTE,
  modelCallHref,
  outcomeExplanation,
  plannedCandidates,
  preflightPlaceText,
  shownCandidate,
  REPORT_LEVEL,
  REPORT_STATUS,
  reportHref,
  type ReportFix,
  requestConfirmMessage,
  reportAreaText,
  reportTask,
  ROUTE_STATE_TEXT,
  SEVERITY,
  shortOutcome,
  sortFindings,
  SYSTEM_REPORT_TASK,
} from '../lib/agent-report-labels';
import { formatDateTime } from '../lib/format';
import { originDetail, originLabel } from '../lib/report-schedule-labels';
import type { FormState } from '../lib/form-state';
import { BUDGET_HREF, preflightBudgetLines } from '../lib/model-budget-labels';
import { preflightTimingText } from '../lib/interrupted-work-labels';
import { regionPlace, ROUTE_TEXT } from '../lib/model-labels';
import { HashView } from './approvals';
import { ActionForm, SubmitButton } from './form';
import { AlertIcon, AttentionIcon, CheckIcon, InfoIcon, ReportIcon } from './icons';
import { CfoCommentaryText } from './cfo-commentary';
import { EveningReportText } from './evening-report';
import { TaskPlanningText } from './task-planning';
import { LeadQualificationText } from './lead-qualification';
import { MailTriageText } from './mail-triage';
import { OfferDraftText } from './offer-draft';
import { OfferEstimateText } from './offer-estimate';
import { OfferAssessmentText } from './offer-assessment';
import { OfferReviewText } from './offer-review';
import { type Column, DataList, DataTable, EmptyState, Pill } from './ui';

const ICONS = { check: CheckIcon, attention: AttentionIcon, alert: AlertIcon, info: InfoIcon } as const;

export function ReportStatusPill({ status }: { status: AgentReportStatus }) {
  const label = REPORT_STATUS[status];
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

/** Stato scritto nel rapporto, con l'icona e la parola (mai solo il colore). */
export function ReportLevel({ level }: { level: SystemReportOutput['status'] }) {
  const text = REPORT_LEVEL[level];
  const Icon = ICONS[text.icon];
  return (
    <Pill tone={text.tone}>
      <Icon size={14} /> {text.label}
    </Pill>
  );
}

/** Che cosa fare: testo, e il rimando o il comando che lo risolve. */
export function FixLine({ fix }: { fix: ReportFix }) {
  return (
    <span className="report-fix">
      {fix.text}
      {fix.command !== undefined && (
        <>
          {' '}
          <code className="gov-code">{fix.command}</code>
        </>
      )}
      {fix.href !== undefined && (
        <>
          {' '}
          <Link href={fix.href} className="ui-row-link">
            {fix.linkLabel ?? 'Apri'}
          </Link>
        </>
      )}
    </span>
  );
}

// ——— Richiesta ———

/** Prima di partire: chi lo scriverebbe, dove, che cosa parte, quanto costa; oppure perché non partirebbe. */
export function ReportPreflight({ preflight }: { preflight: AgentReportPreflightResponse }) {
  const { first, then } = plannedCandidates(preflight);
  const shown = shownCandidate(preflight);
  const task = reportTask(preflight.taskKey);
  const groups = dataGroupsText(preflight.taskKey, preflight.dataGroups);
  const budgetLines = preflightBudgetLines(preflight.budget);
  return (
    <div className="report-preflight">
      <DataList
        items={[
          {
            label: 'Modello',
            value: first?.entry ? entryLine(first.entry) : preflight.candidates.length > 0 ? preflight.candidates.map(candidateLine).join('; ') : `Nessuno assegnato al ${task.agent.name}`,
          },
          { label: 'Dove tratta i dati', value: preflightPlaceText(preflight) },
          {
            label: 'Strada nel worker',
            value: shown ? <Pill tone={ROUTE_STATE_TEXT[shown.routeState].tone}>{ROUTE_STATE_TEXT[shown.routeState].label}</Pill> : '—',
          },
          { label: 'Riserva', value: then?.entry ? `${entryLine(then.entry)}, ${regionPlace(then.region)}` : 'Nessuna' },
          { label: 'Che cosa parte', value: `${groups}: ${task.scopeNote}.` },
          { label: 'Costo', value: first?.entry ? costText(first.entry) : '—' },
          { label: 'Costo massimo', value: budgetLines.maxCost },
          { label: 'Resta sul tetto', value: <Link href={BUDGET_HREF}>{budgetLines.remaining}</Link> },
          { label: 'Tempi', value: preflightTimingText(preflight) },
        ]}
      />
      {preflight.blockers.length > 0 && (
        <div className="report-blockers" id={blockersId(preflight.taskKey)} role="status">
          <p className="report-blockers-title">
            <AttentionIcon size={16} /> Il rapporto non partirebbe adesso:
          </p>
          <ul className="report-blockers-list">
            {preflight.blockers.map((blocker) => (
              <li key={blocker}>
                <FixLine fix={blockerFix(blocker, preflight)} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Identificativo del riquadro degli ostacoli di un compito (una scheda per compito nella stessa pagina). */
const blockersId = (taskKey: string): string => `report-blockers-${taskKey.replace(/[^a-z0-9_-]/gi, '-')}`;

/**
 * Pulsante della richiesta del compito («Chiedi il briefing», «Chiedi un rapporto tecnico»): spento, con il motivo sopra,
 * se non partirebbe; altrimenti con la sua conferma.
 */
export function ReportRequestButton({
  preflight,
  action,
}: {
  preflight: AgentReportPreflightResponse;
  action: (form: FormData) => Promise<FormState | undefined>;
}) {
  const task = reportTask(preflight.taskKey);
  if (!preflight.canStart) {
    return (
      <button type="button" className="ui-button ui-button-primary" disabled aria-describedby={blockersId(preflight.taskKey)}>
        {task.requestLabel}
      </button>
    );
  }
  return (
    <ActionForm
      action={action}
      label={task.requestLabel.includes(task.agent.name) ? task.requestLabel : `${task.requestLabel} al ${task.agent.name}`}
      confirm={{ title: task.confirmTitle, message: requestConfirmMessage(preflight), confirmLabel: task.confirmLabel }}
    >
      <SubmitButton pendingLabel="Accodamento…">{task.requestLabel}</SubmitButton>
    </ActionForm>
  );
}

// ——— Elenco ———

export function ReportsTable({ reports }: { reports: readonly AgentReportListItem[] }) {
  const columns: ReadonlyArray<Column<AgentReportListItem>> = [
    {
      header: 'Quando',
      primary: true,
      cell: (report) => (
        <Link href={reportHref(report.id)} className="ui-row-link">
          {formatDateTime(report.requestedAt)}
        </Link>
      ),
    },
    { header: 'Rapporto', cell: (report) => reportTask(report.taskKey).title },
    {
      header: 'Origine',
      cell: (report) => {
        const origin = originLabel(report.origin);
        return <Pill tone={origin.tone}>{origin.label}</Pill>;
      },
    },
    { header: 'Stato', cell: (report) => <ReportStatusPill status={report.status} /> },
    {
      header: 'Esito',
      cell: (report) =>
        report.status === 'completed' && report.reportStatus ? (
          <span className="ui-cell-stack">
            <ReportLevel level={report.reportStatus} />
            <span className="ui-item-detail">{shortOutcome(report)}</span>
          </span>
        ) : (
          shortOutcome(report)
        ),
    },
    { header: 'Modello', cell: (report) => (report.model ? report.model.label : '—') },
    {
      header: 'Giudizio',
      cell: (report) => (report.status === 'completed' ? <VerdictPill verdict={report.verdict} /> : '—'),
    },
  ];
  return <DataTable rows={reports} columns={columns} rowKey={(report) => report.id} caption="Rapporti degli agenti" />;
}

// ——— Scheda ———

/** Esito di un rapporto non completato: in parole, con che cosa fare. */
export function ReportOutcome({ report }: { report: Pick<AgentReportResponse, 'taskKey' | 'status' | 'outcomeCode' | 'model'> }) {
  if (report.status === 'queued' || report.status === 'running') {
    return <p className="card-note" role="status">{REPORT_STATUS[report.status].text} La pagina si aggiorna da sola.</p>;
  }
  if (report.status === 'completed') return <p className="card-note">{REPORT_STATUS.completed.text}</p>;
  const explanation = outcomeExplanation(report.outcomeCode, report.model?.route ?? null, report.taskKey);
  return (
    <div className="report-outcome">
      <p className="report-outcome-title">
        <AlertIcon size={16} /> {explanation?.title ?? REPORT_STATUS[report.status].label}
        {report.outcomeCode !== null && (
          <>
            {' '}
            <code className="gov-code">{report.outcomeCode}</code>
          </>
        )}
      </p>
      <p className="card-note">{explanation?.text ?? REPORT_STATUS[report.status].text}</p>
      {explanation && (
        <p className="card-note">
          <FixLine fix={explanation.fix} />
        </p>
      )}
    </div>
  );
}

/**
 * Il rapporto del suo compito: il briefing con priorità e punti da guardare, il rapporto della sera con che cosa è
 * successo, che cosa resta aperto e che cosa guardare domani (con `report`, anche i controlli), il rapporto tecnico con le osservazioni, la
 * qualificazione di un lead con i controlli e la bozza (con `report`, anche «Usa la bozza»), la bozza d'offerta con le voci
 * e i controlli (con `report`, anche «Crea la versione dalla bozza»), la rassegna della ricerca per iniziativa con i
 * rimandi alle schede dai dati inviati (con `report`, anche i controlli).
 */
export function ReportText({
  output,
  taskKey = SYSTEM_REPORT_TASK,
  report,
}: {
  output: AgentReportOutput;
  taskKey?: string;
  report?: Pick<AgentReportResponse, 'id' | 'taskKey' | 'leadId' | 'opportunityId' | 'status' | 'output' | 'checks'> &
    Partial<Pick<AgentReportResponse, 'input' | 'taskProposals' | 'actionProposal'>>;
}) {
  if (isTaskPlanningOutput(output)) return report ? <TaskPlanningText output={output} checks={report.checks} proposals={report.taskProposals ?? []} input={report.input} /> : <TaskPlanningText output={output} />;
  if (isAgentTaskUpdateOutput(output))
    return report ? (
      <AgentTaskUpdateText output={output} checks={report.checks} actionProposal={report.actionProposal} input={report.input} subtaskProposals={report.taskProposals ?? []} />
    ) : (
      <AgentTaskUpdateText output={output} />
    );
  if (isInitiativeOpinionOutput(output)) return <InitiativeOpinionText output={output} checks={report?.checks ?? null} input={report?.input ?? null} />;
  if (isInitiativeDossierOutput(output)) return <InitiativeDossierText output={output} checks={report?.checks ?? null} input={report?.input ?? null} />;
  if (isWeeklyReviewOutput(output)) return report ? <WeeklyReviewText output={output} checks={report.checks} input={report.input ?? null} /> : <WeeklyReviewText output={output} />;
  if (isOfferEstimateOutput(output)) return <OfferEstimateText output={output} checks={report?.checks ?? null} />;
  if (isOfferReviewOutput(output)) return <OfferReviewText output={output} checks={report?.checks ?? null} />;
  if (isOfferAssessmentOutput(output)) return <OfferAssessmentText output={output} checks={report?.checks ?? null} />;
  if (isOfferDraftOutput(output)) return report ? <OfferDraftText output={output} report={report} /> : <OfferDraftText output={output} />;
  if (isLeadQualificationOutput(output)) return report ? <LeadQualificationText output={output} report={report} /> : <LeadQualificationText output={output} />;
  if (isMailTriageOutput(output)) return <MailTriageText output={output} checks={parseMailTriageChecks(report?.checks ?? null)} />;
  if (isCfoCommentaryOutput(output)) return <CfoCommentaryText output={output} checks={report?.checks ?? null} />;
  if (isEveningReportOutput(output)) return report ? <EveningReportText output={output} checks={report.checks} /> : <EveningReportText output={output} />;
  return isBriefingOutput(output) ? <BriefingText output={output} /> : <SystemReportText output={output} taskKey={taskKey} />;
}

/** Il rapporto tecnico, come testo semplice: nota fissa, stato, riassunto, osservazioni per gravità, suggerimenti. */
function SystemReportText({ output, taskKey }: { output: SystemReportOutput; taskKey: string }) {
  const findings = sortFindings(output.findings);
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <p className="report-level">
        <ReportLevel level={output.status} /> <span className="ui-item-detail">{REPORT_LEVEL[output.status].text}</span>
      </p>
      <h3 className="report-subtitle">Riassunto</h3>
      <p className="report-plain">{output.summary}</p>
      <h3 className="report-subtitle">Osservazioni</h3>
      {findings.length === 0 ? (
        <p className="card-note">Nessuna osservazione.</p>
      ) : (
        <ul className="report-findings">
          {findings.map((finding, index) => {
            const severity = SEVERITY[finding.severity];
            const Icon = ICONS[severity.icon];
            return (
              <li key={index} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={severity.tone}>
                    <Icon size={14} /> {severity.label}
                  </Pill>
                  <span className="ui-item-detail">{reportAreaText(taskKey, finding.area)}</span>
                </span>
                <span className="report-plain">{finding.text}</span>
              </li>
            );
          })}
        </ul>
      )}
      <Suggestions suggestions={output.suggestions} />
    </div>
  );
}

function Suggestions({ suggestions }: { suggestions: readonly string[] }) {
  return (
    <>
      <h3 className="report-subtitle">Suggerimenti</h3>
      {suggestions.length === 0 ? (
        <p className="card-note">Nessun suggerimento.</p>
      ) : (
        <ul className="report-suggestions">
          {suggestions.map((suggestion, index) => (
            <li key={index} className="report-plain">
              {suggestion}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * Il briefing del mattino, come testo semplice: nota fissa, stato, sintesi, priorità nell'ordine del briefing, punti da
 * guardare per gravità, suggerimenti. Nessun testo diventa markup o collegamento.
 */
export function BriefingText({ output }: { output: BriefingReportOutput }) {
  const watch = sortFindings(output.watchItems);
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <p className="report-level">
        <ReportLevel level={output.status} /> <span className="ui-item-detail">{REPORT_LEVEL[output.status].text}</span>
      </p>
      <h3 className="report-subtitle">Sintesi</h3>
      <p className="report-plain">{output.summary}</p>
      <h3 className="report-subtitle">Priorità del giorno</h3>
      {output.priorities.length === 0 ? (
        <p className="card-note">Nessuna priorità.</p>
      ) : (
        <ol className="report-findings">
          {output.priorities.map((priority, index) => (
            <li key={index} className="report-finding">
              <span className="report-finding-head">
                <span className="ui-item-detail">{reportAreaText('ceo.briefing', priority.area)}</span>
              </span>
              <span className="report-plain">{priority.text}</span>
            </li>
          ))}
        </ol>
      )}
      <h3 className="report-subtitle">Punti da guardare</h3>
      {watch.length === 0 ? (
        <p className="card-note">Nessun punto da guardare.</p>
      ) : (
        <ul className="report-findings">
          {watch.map((item, index) => {
            const severity = SEVERITY[item.severity];
            const Icon = ICONS[severity.icon];
            return (
              <li key={index} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={severity.tone}>
                    <Icon size={14} /> {severity.label}
                  </Pill>
                  <span className="ui-item-detail">{reportAreaText('ceo.briefing', item.area)}</span>
                </span>
                <span className="report-plain">{item.text}</span>
              </li>
            );
          })}
        </ul>
      )}
      <Suggestions suggestions={output.suggestions} />
    </div>
  );
}

/** Modello, strada, regione, forzatura, costo stimato e chiamate. */
export function ReportModel({ report }: { report: AgentReportResponse }) {
  return (
    <DataList
      items={[
        { label: 'Voce', value: report.model ? `${report.model.label} (${report.model.key})` : 'Nessuna chiamata partita verso un modello' },
        { label: 'Strada', value: report.model ? ROUTE_TEXT[report.model.route] : '—' },
        { label: 'Identificativo del modello', value: report.model ? <code className="gov-code">{report.model.modelId}</code> : '—' },
        { label: 'Dove ha trattato i dati', value: report.region ? regionPlace(report.region) : '—' },
        ...(report.forced ? [{ label: 'Forzato', value: 'Sì: la classe dei dati non ammetteva la voce, l’ha ammessa una tua forzatura' }] : []),
        {
          label: 'Costo stimato',
          value:
            report.estimatedCost !== null && report.currency !== null
              ? `${report.estimatedCost.replace('.', ',')} ${report.currency} (stima dai prezzi della voce, non la fattura del fornitore)`
              : '—',
        },
        {
          label: 'Chiamate al modello',
          value:
            report.modelCallIds.length === 0 ? (
              'Nessuna'
            ) : (
              <ul className="gov-values">
                {report.modelCallIds.map((id, index) => (
                  <li key={id}>
                    <Link href={modelCallHref(id)} className="ui-row-link">
                      Chiamata {index + 1}
                    </Link>
                  </li>
                ))}
              </ul>
            ),
        },
        { label: 'Origine', value: originDetail(report) },
        { label: report.origin === 'scheduled' ? 'Creato il' : 'Chiesto il', value: formatDateTime(report.requestedAt) },
        { label: 'Preso in carico il', value: formatDateTime(report.startedAt) },
        { label: 'Finito il', value: formatDateTime(report.finishedAt) },
      ]}
    />
  );
}

function FactValue({ node }: { node: FactNode }): ReactNode {
  if (node.kind === 'value') return <span className="approval-scalar">{node.text}</span>;
  if (node.kind === 'group') return <FactFields nodes={node.children} />;
  if (node.items.length === 0) return <span className="approval-empty">nessuno</span>;
  return (
    <ol className="approval-list">
      {node.items.map((fields, index) => (
        <li key={index}>
          <FactFields nodes={fields} />
        </li>
      ))}
    </ol>
  );
}

function FactFields({ nodes }: { nodes: readonly FactNode[] }) {
  return (
    <dl className="approval-fields">
      {nodes.map((node) => (
        <div key={node.path} className="approval-field">
          <dt>{node.label}</dt>
          <dd>
            <FactValue node={node} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Dati inviati al modello: campo per campo in parole, poi il JSON esatto come testo semplice e l'impronta. */
export function ReportFacts({
  input,
  inputHash,
  taskKey = SYSTEM_REPORT_TASK,
}: {
  input: Record<string, unknown>;
  inputHash: string | null;
  taskKey?: string;
}) {
  const queueNote = queueNoteFor(taskKey, input);
  return (
    <div className="report-facts">
      <p className="card-note">
        Sono {reportTask(taskKey).scopeNote}. Valori come sono partiti; date e istanti in formato italiano, somme in euro come
        arrivano.
      </p>
      {queueNote !== null && <p className="card-note">{queueNote}</p>}
      <div className="approval-payload" aria-label="Dati inviati al modello, campo per campo">
        <FactFields nodes={factTree(input, taskKey)} />
      </div>
      <details className="approval-raw">
        <summary>JSON esatto inviato al modello</summary>
        <pre className="gov-json">{JSON.stringify(input, null, 2)}</pre>
      </details>
      {inputHash !== null && (
        <div className="report-hash">
          <p className="card-note">Impronta SHA-256 del JSON canonico dei dati inviati:</p>
          <HashView hash={inputHash} />
        </div>
      )}
    </div>
  );
}

export function ReportsEmpty({ filtered }: { filtered: boolean }) {
  return (
    <EmptyState icon={<ReportIcon size={26} />} title={filtered ? 'Nessun rapporto con questi filtri' : 'Nessun rapporto finora'}>
      {filtered
        ? 'Togli i filtri per vederli tutti.'
        : 'Il primo comparirà qui quando lo chiedi con «Chiedi il briefing», «Chiedi un rapporto tecnico» o, dalla scheda di un lead, «Chiedi al CMO».'}
    </EmptyState>
  );
}
