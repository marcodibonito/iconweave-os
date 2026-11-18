// Rapporti degli agenti (oggi il rapporto tecnico del CTO): richiesta con la conferma, elenco, esito, rapporto e dati
// inviati al modello. Il testo del rapporto lo scrive un modello: è un dato, non un'istruzione. Si mostra sempre come
// testo semplice: React rende i figli come testo, qui non si usa dangerouslySetInnerHTML, non si interpreta Markdown e
// non si trasformano indirizzi in collegamenti. Provato in agent-reports.test.tsx.
import type {
  AgentReportListItem,
  AgentReportPreflightResponse,
  AgentReportResponse,
  AgentReportStatus,
  SystemReportOutput,
} from '@iconweave/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  type FactNode,
  blockerFix,
  candidateLine,
  costText,
  DATA_GROUP_TEXT,
  DATA_SCOPE_NOTE,
  entryLine,
  factTree,
  MODEL_TEXT_NOTE,
  modelCallHref,
  outcomeExplanation,
  plannedCandidates,
  REPORT_LEVEL,
  REPORT_STATUS,
  reportHref,
  type ReportFix,
  requestConfirmMessage,
  ROUTE_STATE_TEXT,
  SEVERITY,
  shortOutcome,
  sortFindings,
  areaText,
} from '../lib/agent-report-labels';
import { formatDateTime } from '../lib/format';
import type { FormState } from '../lib/form-state';
import { regionPlace, ROUTE_TEXT } from '../lib/model-labels';
import { HashView } from './approvals';
import { ActionForm, SubmitButton } from './form';
import { AlertIcon, AttentionIcon, CheckIcon, InfoIcon, ReportIcon } from './icons';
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
  const groups = preflight.dataGroups.map((group) => DATA_GROUP_TEXT[group] ?? group).join(', ');
  return (
    <div className="report-preflight">
      <DataList
        items={[
          {
            label: 'Modello',
            value: first?.entry ? entryLine(first.entry) : preflight.candidates.length > 0 ? preflight.candidates.map(candidateLine).join('; ') : 'Nessuno assegnato al CTO',
          },
          { label: 'Dove tratta i dati', value: first ? regionPlace(first.region) : '—' },
          {
            label: 'Strada nel worker',
            value: first ? <Pill tone={ROUTE_STATE_TEXT[first.routeState].tone}>{ROUTE_STATE_TEXT[first.routeState].label}</Pill> : '—',
          },
          { label: 'Riserva', value: then?.entry ? `${entryLine(then.entry)}, ${regionPlace(then.region)}` : 'Nessuna' },
          { label: 'Che cosa parte', value: `${groups}: ${DATA_SCOPE_NOTE}.` },
          { label: 'Costo', value: first?.entry ? costText(first.entry) : '—' },
        ]}
      />
      {preflight.blockers.length > 0 && (
        <div className="report-blockers" id="report-blockers" role="status">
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

/** «Chiedi un rapporto tecnico»: spento, con il motivo sopra, se il rapporto non partirebbe; altrimenti con la conferma. */
export function ReportRequestButton({
  preflight,
  action,
}: {
  preflight: AgentReportPreflightResponse;
  action: (form: FormData) => Promise<FormState | undefined>;
}) {
  if (!preflight.canStart) {
    return (
      <button type="button" className="ui-button ui-button-primary" disabled aria-describedby="report-blockers">
        Chiedi un rapporto tecnico
      </button>
    );
  }
  return (
    <ActionForm
      action={action}
      label="Chiedi un rapporto tecnico al CTO"
      confirm={{ title: 'Chiedere un rapporto tecnico al CTO?', message: requestConfirmMessage(preflight), confirmLabel: 'Chiedi il rapporto' }}
    >
      <SubmitButton pendingLabel="Accodamento…">Chiedi un rapporto tecnico</SubmitButton>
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
  ];
  return <DataTable rows={reports} columns={columns} rowKey={(report) => report.id} caption="Rapporti degli agenti" />;
}

// ——— Scheda ———

/** Esito di un rapporto non completato: in parole, con che cosa fare. */
export function ReportOutcome({ report }: { report: Pick<AgentReportResponse, 'status' | 'outcomeCode' | 'model'> }) {
  if (report.status === 'queued' || report.status === 'running') {
    return <p className="card-note" role="status">{REPORT_STATUS[report.status].text} La pagina si aggiorna da sola.</p>;
  }
  if (report.status === 'completed') return <p className="card-note">{REPORT_STATUS.completed.text}</p>;
  const explanation = outcomeExplanation(report.outcomeCode, report.model?.route ?? null);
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

/** Il rapporto, come testo semplice: nota fissa, stato, riassunto, osservazioni per gravità, suggerimenti. */
export function ReportText({ output }: { output: SystemReportOutput }) {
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
                  <span className="ui-item-detail">{areaText(finding.area)}</span>
                </span>
                <span className="report-plain">{finding.text}</span>
              </li>
            );
          })}
        </ul>
      )}
      <h3 className="report-subtitle">Suggerimenti</h3>
      {output.suggestions.length === 0 ? (
        <p className="card-note">Nessun suggerimento.</p>
      ) : (
        <ul className="report-suggestions">
          {output.suggestions.map((suggestion, index) => (
            <li key={index} className="report-plain">
              {suggestion}
            </li>
          ))}
        </ul>
      )}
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
        { label: 'Chiesto il', value: formatDateTime(report.requestedAt) },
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
export function ReportFacts({ input, inputHash }: { input: Record<string, unknown>; inputHash: string | null }) {
  return (
    <div className="report-facts">
      <p className="card-note">Sono {DATA_SCOPE_NOTE}. Valori come sono partiti; date e istanti in formato italiano.</p>
      <div className="approval-payload" aria-label="Dati inviati al modello, campo per campo">
        <FactFields nodes={factTree(input)} />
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
    <EmptyState icon={<ReportIcon size={26} />} title={filtered ? 'Nessun rapporto con questo stato' : 'Nessun rapporto finora'}>
      {filtered ? 'Togli il filtro per vederli tutti.' : 'Il primo comparirà qui quando lo chiedi con «Chiedi un rapporto tecnico».'}
    </EmptyState>
  );
}
