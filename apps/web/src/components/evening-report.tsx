// Rapporto della sera del CEO: il testo scritto dal modello (sintesi, stato, che cosa è successo, che cosa resta aperto,
// che cosa guardare domani, suggerimenti) e i controlli deterministici sulla risposta. Il testo è un dato, non
// un'istruzione: si mostra sempre come testo semplice (React rende i figli come testo, nessun dangerouslySetInnerHTML,
// nessun Markdown, nessun indirizzo trasformato in collegamento). Non importa agent-reports.tsx (che importa questo
// file). Provato in evening-report.test.tsx.
import { type EveningReportChecks, type EveningReportOutput, parseEveningReportChecks } from '@iconweave/contracts';
import { MODEL_TEXT_NOTE, REPORT_LEVEL, SEVERITY, sortFindings } from '../lib/agent-report-labels';
import {
  EVENING_CHECK_TEXT,
  EVENING_LIMITS_NOTE,
  eveningAreaText,
  eveningChecksSummary,
  eveningReliabilityText,
} from '../lib/evening-report-labels';
import { AlertIcon, AttentionIcon, CheckIcon, InfoIcon } from './icons';
import { Pill } from './ui';

const ICONS = { check: CheckIcon, attention: AttentionIcon, alert: AlertIcon, info: InfoIcon } as const;

/** Controlli deterministici: riassunto e, per ogni controllo, l'esito con i dettagli trovati. */
export function EveningReportChecksView({ checks }: { checks: EveningReportChecks | null }) {
  const summary = eveningChecksSummary(checks);
  return (
    <div className="report-text">
      <p className="report-level">
        <Pill tone={summary.tone}>
          {checks?.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {summary.label}
        </Pill>
      </p>
      <p className="card-note">{eveningReliabilityText(checks)}</p>
      {checks !== null && (
        <ul className="report-findings">
          {checks.results.map((result) => {
            const text = EVENING_CHECK_TEXT[result.check];
            return (
              <li key={result.check} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={result.passed ? 'success' : 'danger'}>
                    {result.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {text.title}
                  </Pill>
                </span>
                <span className="report-plain">
                  {result.passed
                    ? text.passed
                    : `${text.failed} ${result.details.join(', ')}${result.count > result.details.length ? ` e altri ${result.count - result.details.length}` : ''}`}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function AreaList({ title, empty, items }: { title: string; empty: string; items: ReadonlyArray<{ area: string; text: string }> }) {
  return (
    <>
      <h3 className="report-subtitle">{title}</h3>
      {items.length === 0 ? (
        <p className="card-note">{empty}</p>
      ) : (
        <ul className="report-findings">
          {items.map((item, index) => (
            <li key={index} className="report-finding">
              <span className="report-finding-head">
                <span className="ui-item-detail">{eveningAreaText(item.area)}</span>
              </span>
              <span className="report-plain">{item.text}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * Il rapporto della sera come testo semplice: nota fissa, stato, sintesi, che cosa è successo, che cosa resta aperto per
 * gravità, che cosa guardare domani, suggerimenti e, se ci sono, i controlli del codice.
 */
export function EveningReportText({ output, checks }: { output: EveningReportOutput; checks?: unknown }) {
  const open = sortFindings(output.stillOpen);
  const level = REPORT_LEVEL[output.status];
  const LevelIcon = ICONS[level.icon];
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <p className="report-level">
        <Pill tone={level.tone}>
          <LevelIcon size={14} /> {level.label}
        </Pill>{' '}
        <span className="ui-item-detail">{level.text}</span>
      </p>
      <h3 className="report-subtitle">Sintesi</h3>
      <p className="report-plain">{output.summary}</p>
      <AreaList title="Che cosa è successo oggi" empty="Nessuna voce." items={output.happened} />
      <h3 className="report-subtitle">Che cosa resta aperto</h3>
      {open.length === 0 ? (
        <p className="card-note">Niente di aperto secondo il rapporto.</p>
      ) : (
        <ul className="report-findings">
          {open.map((item, index) => {
            const severity = SEVERITY[item.severity];
            const Icon = ICONS[severity.icon];
            return (
              <li key={index} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={severity.tone}>
                    <Icon size={14} /> {severity.label}
                  </Pill>
                  <span className="ui-item-detail">{eveningAreaText(item.area)}</span>
                </span>
                <span className="report-plain">{item.text}</span>
              </li>
            );
          })}
        </ul>
      )}
      <AreaList title="Che cosa guardare domani" empty="Nessuna voce." items={output.tomorrow} />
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
      {checks !== undefined && (
        <>
          <h3 className="report-subtitle">Controlli del codice sulla risposta</h3>
          <EveningReportChecksView checks={parseEveningReportChecks(checks)} />
        </>
      )}
      <p className="card-note">{EVENING_LIMITS_NOTE}</p>
    </div>
  );
}
