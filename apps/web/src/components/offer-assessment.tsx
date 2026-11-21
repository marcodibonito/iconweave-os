// Valutazione del CEO sull'offerta: il testo scritto dal modello (sintesi, priorità, condizioni, sostenibilità,
// suggerimento, motivi, domande) e i controlli deterministici sulla risposta. Il testo è un dato, non un'istruzione: si
// mostra sempre come testo semplice (React rende i figli come testo, nessun dangerouslySetInnerHTML, nessun Markdown,
// nessun indirizzo trasformato in collegamento). «Pronta per il consenso» è un suggerimento, mai un'approvazione. Non
// importa agent-reports.tsx (che importa questo file). Provato in offer-assessment.test.tsx.
import { type OfferAssessmentChecks, type OfferAssessmentReportOutput, parseOfferAssessmentChecks } from '@iconweave/contracts';
import { MODEL_TEXT_NOTE } from '../lib/agent-report-labels';
import {
  ASSESSMENT_CHECK_TEXT,
  ASSESSMENT_LIMITS_NOTE,
  assessmentChecksSummary,
  assessmentReliabilityText,
  PRIORITY_TEXT,
  SUGGESTION_TEXT,
  SUSTAINABILITY_TEXT,
  TERMS_TEXT,
} from '../lib/offer-assessment-labels';
import { AlertIcon, CheckIcon, InfoIcon } from './icons';
import { Pill } from './ui';

const ICONS = { check: CheckIcon, attention: AlertIcon, alert: AlertIcon, info: InfoIcon } as const;

/** Controlli deterministici: riassunto e, per ogni controllo, l'esito con i dettagli trovati (avvisi in giallo). */
export function OfferAssessmentChecksView({ checks }: { checks: OfferAssessmentChecks | null }) {
  const summary = assessmentChecksSummary(checks);
  return (
    <div className="report-text">
      <p className="report-level">
        <Pill tone={summary.tone}>
          {checks?.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {summary.label}
        </Pill>
      </p>
      <p className="card-note">{assessmentReliabilityText(checks)}</p>
      {checks !== null && (
        <ul className="report-findings">
          {checks.results.map((result) => {
            const text = ASSESSMENT_CHECK_TEXT[result.check];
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

function Judgement({ title, judgement, reason }: { title: string; judgement: (typeof PRIORITY_TEXT)[keyof typeof PRIORITY_TEXT]; reason: string }) {
  const Icon = ICONS[judgement.icon];
  return (
    <li className="report-finding">
      <span className="report-finding-head">
        <span className="ui-item-detail">{title}</span>{' '}
        <Pill tone={judgement.tone}>
          <Icon size={14} /> {judgement.label}
        </Pill>
      </span>
      <span className="report-plain">{reason}</span>
    </li>
  );
}

/** La valutazione come testo semplice: nota fissa, suggerimento, sintesi, tre giudizi col perché, motivi, domande, controlli. */
export function OfferAssessmentText({ output, checks }: { output: OfferAssessmentReportOutput; checks?: unknown }) {
  const suggestion = SUGGESTION_TEXT[output.suggestion];
  const SuggestionIcon = ICONS[suggestion.icon];
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <p className="report-level">
        <Pill tone={suggestion.tone}>
          <SuggestionIcon size={14} /> {suggestion.label}
        </Pill>{' '}
        <span className="ui-item-detail">{suggestion.text}</span>
      </p>
      <h3 className="report-subtitle">Sintesi</h3>
      <p className="approval-text">{output.summary}</p>
      <h3 className="report-subtitle">Giudizi</h3>
      <ul className="report-findings">
        <Judgement title="Priorità" judgement={PRIORITY_TEXT[output.priority]} reason={output.priorityReason} />
        <Judgement title="Condizioni" judgement={TERMS_TEXT[output.terms]} reason={output.termsReason} />
        <Judgement title="Sostenibilità" judgement={SUSTAINABILITY_TEXT[output.sustainability]} reason={output.sustainabilityReason} />
      </ul>
      <AssessmentList title="Motivi del suggerimento" empty="Nessun motivo." items={output.reasons} />
      <AssessmentList title="Domande da chiarire" empty="Nessuna domanda." items={output.questions} />
      {checks !== undefined && (
        <>
          <h3 className="report-subtitle">Controlli del codice sulla risposta</h3>
          <OfferAssessmentChecksView checks={parseOfferAssessmentChecks(checks)} />
        </>
      )}
      <p className="card-note">{ASSESSMENT_LIMITS_NOTE}</p>
    </div>
  );
}

function AssessmentList({ title, empty, items }: { title: string; empty: string; items: readonly string[] }) {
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
