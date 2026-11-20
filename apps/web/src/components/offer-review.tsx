// Parere del CFO sull'offerta: il testo scritto dal modello (sintesi, valutazione, rilievi per argomento e gravità,
// domande, suggerimenti) e i controlli deterministici sulla risposta. Il testo è un dato, non un'istruzione: si mostra
// sempre come testo semplice (React rende i figli come testo, nessun dangerouslySetInnerHTML, nessun Markdown, nessun
// indirizzo trasformato in collegamento). I numeri veri sono quelli del margine calcolato dal sistema, mostrati dalla
// sezione della trattativa. Non importa agent-reports.tsx (che importa questo file). Provato in offer-review.test.tsx.
import { type OfferReviewChecks, type OfferReviewReportOutput, parseOfferReviewChecks } from '@iconweave/contracts';
import { MODEL_TEXT_NOTE } from '../lib/agent-report-labels';
import {
  ASSESSMENT_TEXT,
  REVIEW_CHECK_TEXT,
  REVIEW_LIMITS_NOTE,
  REVIEW_SEVERITY_TEXT,
  reviewChecksSummary,
  reviewReliabilityText,
  sortReviewFindings,
  TOPIC_TEXT,
} from '../lib/offer-review-labels';
import { AlertIcon, CheckIcon, InfoIcon } from './icons';
import { Pill } from './ui';

const ICONS = { check: CheckIcon, attention: AlertIcon, alert: AlertIcon, info: InfoIcon } as const;

/** Controlli deterministici: riassunto e, per ogni controllo, l'esito con i dettagli trovati (avvisi in giallo). */
export function OfferReviewChecksView({ checks }: { checks: OfferReviewChecks | null }) {
  const summary = reviewChecksSummary(checks);
  return (
    <div className="report-text">
      <p className="report-level">
        <Pill tone={summary.tone}>
          {checks?.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {summary.label}
        </Pill>
      </p>
      <p className="card-note">{reviewReliabilityText(checks)}</p>
      {checks !== null && (
        <ul className="report-findings">
          {checks.results.map((result) => {
            const text = REVIEW_CHECK_TEXT[result.check];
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

/** Il parere come testo semplice: nota fissa, valutazione, sintesi, rilievi per gravità, domande, suggerimenti, controlli. */
export function OfferReviewText({ output, checks }: { output: OfferReviewReportOutput; checks?: unknown }) {
  const assessment = ASSESSMENT_TEXT[output.assessment];
  const AssessmentIcon = ICONS[assessment.icon];
  const findings = sortReviewFindings(output.findings);
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <p className="report-level">
        <Pill tone={assessment.tone}>
          <AssessmentIcon size={14} /> {assessment.label}
        </Pill>{' '}
        <span className="ui-item-detail">{assessment.text}</span>
      </p>
      <h3 className="report-subtitle">Sintesi</h3>
      <p className="approval-text">{output.summary}</p>
      <h3 className="report-subtitle">Rilievi</h3>
      {findings.length === 0 ? (
        <p className="card-note">Nessun rilievo.</p>
      ) : (
        <ul className="report-findings">
          {findings.map((finding, index) => {
            const severity = REVIEW_SEVERITY_TEXT[finding.severity];
            const Icon = ICONS[severity.icon];
            return (
              <li key={index} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={severity.tone}>
                    <Icon size={14} /> {severity.label}
                  </Pill>{' '}
                  <span className="ui-item-detail">{TOPIC_TEXT[finding.topic]}</span>
                </span>
                <span className="report-plain">{finding.text}</span>
              </li>
            );
          })}
        </ul>
      )}
      <ReviewList title="Domande da chiarire" empty="Nessuna domanda." items={output.questions} />
      <ReviewList title="Suggerimenti" empty="Nessun suggerimento." items={output.suggestions} />
      {checks !== undefined && (
        <>
          <h3 className="report-subtitle">Controlli del codice sulla risposta</h3>
          <OfferReviewChecksView checks={parseOfferReviewChecks(checks)} />
        </>
      )}
      <p className="card-note">{REVIEW_LIMITS_NOTE}</p>
    </div>
  );
}

function ReviewList({ title, empty, items }: { title: string; empty: string; items: readonly string[] }) {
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
