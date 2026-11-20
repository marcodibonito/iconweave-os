// Stima del CTO su una trattativa: il testo scritto dal modello (soluzione, fasi con le giornate minime e massime,
// dipendenze, rischi, ipotesi, confidenza) e i controlli deterministici sulla risposta. Il testo è un dato, non
// un'istruzione: si mostra sempre come testo semplice (React rende i figli come testo, nessun dangerouslySetInnerHTML,
// nessun Markdown, nessun indirizzo trasformato in collegamento). Nessun importo: costo e margine li mostra la sezione
// della trattativa dall'API. Non importa agent-reports.tsx (che importa questo file). Provato in offer-estimate.test.tsx.
import { type OfferEstimateChecks, type OfferEstimateReportOutput, parseOfferEstimateChecks } from '@iconweave/contracts';
import { MODEL_TEXT_NOTE } from '../lib/agent-report-labels';
import {
  CONFIDENCE_TEXT,
  daysText,
  ESTIMATE_CHECK_TEXT,
  ESTIMATE_LIMITS_NOTE,
  estimateChecksSummary,
  estimateUseText,
  NO_PHASES_TEXT,
  phasesTotal,
  RISK_IMPACT_TEXT,
} from '../lib/offer-estimate-labels';
import { AlertIcon, CheckIcon, InfoIcon } from './icons';
import { Pill } from './ui';

/** Controlli deterministici: riassunto e, per ogni controllo, l'esito con i dettagli trovati (avvisi in giallo). */
export function OfferEstimateChecksView({ checks }: { checks: OfferEstimateChecks | null }) {
  const summary = estimateChecksSummary(checks);
  return (
    <div className="report-text">
      <p className="report-level">
        <Pill tone={summary.tone}>
          {checks?.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {summary.label}
        </Pill>
      </p>
      <p className="card-note">{estimateUseText(checks)}</p>
      {checks !== null && (
        <ul className="report-findings">
          {checks.results.map((result) => {
            const text = ESTIMATE_CHECK_TEXT[result.check];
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

/** La stima come testo semplice, con la tabella delle fasi e, con i controlli, il loro esito. */
export function OfferEstimateText({ output, checks }: { output: OfferEstimateReportOutput; checks?: unknown }) {
  const total = phasesTotal(output.phases);
  const confidence = CONFIDENCE_TEXT[output.confidence];
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <p className="report-level">
        <Pill tone={confidence.tone}>{confidence.label}</Pill>
      </p>
      <h3 className="report-subtitle">Soluzione proposta</h3>
      <p className="approval-text">{output.solution}</p>
      <h3 className="report-subtitle">Fasi e giornate</h3>
      {output.phases.length === 0 ? (
        <p className="card-note">{NO_PHASES_TEXT}.</p>
      ) : (
      <table className="ui-table offer-estimate-phases">
        <caption className="sr-only">Fasi del lavoro stimate dal CTO, con le giornate minime e massime di una persona</caption>
        <thead>
          <tr>
            <th scope="col">Fase</th>
            <th scope="col" className="ui-num">
              Minimo
            </th>
            <th scope="col" className="ui-num">
              Massimo
            </th>
            <th scope="col">Note</th>
          </tr>
        </thead>
        <tbody>
          {output.phases.map((phase, index) => (
            <tr key={index}>
              <td className="report-plain">{phase.name}</td>
              <td className="ui-num">{daysText(phase.daysMin)}</td>
              <td className="ui-num">{daysText(phase.daysMax)}</td>
              <td className="report-plain">{phase.notes ?? '—'}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Somma delle fasi</th>
            <td className="ui-num">{daysText(total.min)}</td>
            <td className="ui-num">{daysText(total.max)}</td>
            <td>giornate di una persona</td>
          </tr>
        </tfoot>
      </table>
      )}
      <EstimateList title="Dipendenze" empty="Nessuna dipendenza dichiarata." items={output.dependencies} />
      <h3 className="report-subtitle">Rischi</h3>
      {output.risks.length === 0 ? (
        <p className="card-note">Nessun rischio dichiarato.</p>
      ) : (
        <ul className="report-findings">
          {output.risks.map((risk, index) => {
            const impact = RISK_IMPACT_TEXT[risk.impact];
            return (
              <li key={index} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={impact.tone}>{impact.label}</Pill>
                </span>
                <span className="report-plain">{risk.text}</span>
              </li>
            );
          })}
        </ul>
      )}
      <EstimateList title="Ipotesi fatte" empty="Nessuna ipotesi dichiarata." items={output.assumptions} />
      {checks !== undefined && (
        <>
          <h3 className="report-subtitle">Controlli del codice sulla risposta</h3>
          <OfferEstimateChecksView checks={parseOfferEstimateChecks(checks)} />
        </>
      )}
      <p className="card-note">{ESTIMATE_LIMITS_NOTE}</p>
    </div>
  );
}

function EstimateList({ title, empty, items }: { title: string; empty: string; items: readonly string[] }) {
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
