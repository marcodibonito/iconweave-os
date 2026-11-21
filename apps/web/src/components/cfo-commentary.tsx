// Commento del CFO ai numeri del cruscotto: il testo scritto dal modello (stato, sintesi, osservazioni per blocco e
// gravità, segnali commentati, domande, suggerimenti) e i controlli deterministici sulla risposta. Il testo è un dato, non
// un'istruzione: si mostra sempre come testo semplice (React rende i figli come testo, nessun dangerouslySetInnerHTML,
// nessun Markdown, nessun indirizzo trasformato in collegamento). I numeri veri sono quelli del cruscotto calcolati dal
// sistema. Non importa agent-reports.tsx (che importa questo file). Provato in cfo-commentary.test.tsx.
import { type CfoCommentaryChecks, type CfoCommentaryOutput, parseCfoCommentaryChecks } from '@iconweave/contracts';
import { MODEL_TEXT_NOTE, REPORT_LEVEL } from '../lib/agent-report-labels';
import {
  blockText,
  COMMENTARY_CHECK_TEXT,
  COMMENTARY_LIMITS_NOTE,
  COMMENTARY_SEVERITY_TEXT,
  commentaryChecksSummary,
  commentaryReliabilityText,
  sortCommentaryObservations,
} from '../lib/cfo-commentary-labels';
import { SIGNAL_TITLE } from '../lib/finance-labels';
import { AlertIcon, CheckIcon, InfoIcon } from './icons';
import { Pill } from './ui';

const ICONS = { check: CheckIcon, attention: AlertIcon, alert: AlertIcon, info: InfoIcon } as const;

/** Controlli deterministici: riassunto e, per ogni controllo, l'esito con i dettagli trovati (avvisi in giallo). */
export function CfoCommentaryChecksView({ checks }: { checks: CfoCommentaryChecks | null }) {
  const summary = commentaryChecksSummary(checks);
  return (
    <div className="report-text">
      <p className="report-level">
        <Pill tone={summary.tone}>
          {checks?.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {summary.label}
        </Pill>
      </p>
      <p className="card-note">{commentaryReliabilityText(checks)}</p>
      {checks !== null && (
        <ul className="report-findings">
          {checks.results.map((result) => {
            const text = COMMENTARY_CHECK_TEXT[result.check];
            const tone = result.passed ? 'success' : result.severity === 'warning' ? 'warning' : 'danger';
            return (
              <li key={result.check} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={tone}>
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

/** Il commento come testo semplice: nota fissa, stato, sintesi, osservazioni, segnali, domande, suggerimenti, controlli. */
export function CfoCommentaryText({ output, checks }: { output: CfoCommentaryOutput; checks?: unknown }) {
  const level = REPORT_LEVEL[output.status];
  const LevelIcon = ICONS[level.icon];
  const observations = sortCommentaryObservations(output.observations);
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
      <p className="approval-text">{output.summary}</p>
      <h3 className="report-subtitle">Osservazioni</h3>
      {observations.length === 0 ? (
        <p className="card-note">Nessuna osservazione.</p>
      ) : (
        <ul className="report-findings">
          {observations.map((observation, index) => {
            const severity = COMMENTARY_SEVERITY_TEXT[observation.severity];
            const Icon = ICONS[severity.icon];
            return (
              <li key={index} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={severity.tone}>
                    <Icon size={14} /> {severity.label}
                  </Pill>{' '}
                  <span className="ui-item-detail">{blockText(observation.block)}</span>
                </span>
                <span className="report-plain">{observation.text}</span>
              </li>
            );
          })}
        </ul>
      )}
      <h3 className="report-subtitle">Segnali</h3>
      {output.signals.length === 0 ? (
        <p className="card-note">Nessun segnale commentato.</p>
      ) : (
        <ul className="report-findings">
          {output.signals.map((signal, index) => (
            <li key={index} className="report-finding">
              <span className="report-finding-head">
                <span className="ui-item-detail">{SIGNAL_TITLE[signal.code] ?? signal.code}</span>
              </span>
              <span className="report-plain">{signal.text}</span>
            </li>
          ))}
        </ul>
      )}
      <CommentaryList title="Domande da chiarire" empty="Nessuna domanda." items={output.questions} />
      <CommentaryList title="Suggerimenti" empty="Nessun suggerimento." items={output.suggestions} />
      {checks !== undefined && (
        <>
          <h3 className="report-subtitle">Controlli del codice sulla risposta</h3>
          <CfoCommentaryChecksView checks={parseCfoCommentaryChecks(checks)} />
        </>
      )}
      <p className="card-note">{COMMENTARY_LIMITS_NOTE}</p>
    </div>
  );
}

function CommentaryList({ title, empty, items }: { title: string; empty: string; items: readonly string[] }) {
  return (
    <>
      <h3 className="report-subtitle">{title}</h3>
      {items.length === 0 ? (
        <p className="card-note">{empty}</p>
      ) : (
        <ul className="report-suggestions">
          {items.map((item, index) => (
            <li key={index} className="report-plain">
              {item}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
