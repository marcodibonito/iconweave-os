// Qualificazione di un lead del CMO: il testo scritto dal modello (adeguatezza, bisogno, contesto, che cosa manca,
// prossimo passo, rischi, bozza) e i controlli deterministici sulla risposta. Il testo è un dato, non un'istruzione: si
// mostra sempre come testo semplice (React rende i figli come testo, nessun dangerouslySetInnerHTML, nessun Markdown,
// nessun indirizzo trasformato in collegamento). «Usa la bozza» c'è solo se `draftUse` lo ammette; altrimenti è spento
// con il motivo. Provato in lead-qualification.test.tsx.
import { type AgentReportResponse, type LeadQualificationChecks, type LeadQualificationReportOutput, parseLeadQualificationChecks } from '@iconweave/contracts';
import { MODEL_TEXT_NOTE } from '../lib/agent-report-labels';
import {
  CHECK_TEXT,
  checksSummary,
  draftComposeHref,
  draftUse,
  fitText,
  LEAD_QUALIFICATION_LIMITS_NOTE,
  nextStepText,
} from '../lib/lead-qualification-labels';
import { AlertIcon, CheckIcon, InfoIcon } from './icons';
import { ButtonLink, Pill } from './ui';

/** Controlli deterministici: riassunto e, per ogni controllo, l'esito con i dettagli trovati. */
export function LeadQualificationChecksView({ checks }: { checks: LeadQualificationChecks | null }) {
  const summary = checksSummary(checks);
  return (
    <div className="report-text">
      <p className="report-level">
        <Pill tone={summary.tone}>
          {checks?.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {summary.label}
        </Pill>
      </p>
      {checks !== null && (
        <ul className="report-findings">
          {checks.results.map((result) => {
            const text = CHECK_TEXT[result.check];
            return (
              <li key={result.check} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={result.passed ? 'success' : 'danger'}>
                    {result.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {text.title}
                  </Pill>
                </span>
                <span className="report-plain">
                  {result.passed ? text.passed : `${text.failed} ${result.details.join(', ')}${result.count > result.details.length ? ` e altri ${result.count - result.details.length}` : ''}`}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * La qualificazione come testo semplice. Con `report` (scheda del rapporto o del lead) sotto la bozza c'è «Usa la
 * bozza», acceso solo se la bozza si può usare.
 */
export function LeadQualificationText({
  output,
  report,
}: {
  output: LeadQualificationReportOutput;
  report?: Pick<AgentReportResponse, 'id' | 'taskKey' | 'leadId' | 'status' | 'output' | 'checks'>;
}) {
  const fit = fitText(output.fit);
  const use = report && report.leadId ? draftUse(report, report.leadId) : null;
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <p className="report-level">
        <Pill tone={fit.tone}>{fit.label}</Pill> <span className="ui-item-detail">{fit.text}</span>
      </p>
      <h3 className="report-subtitle">Bisogno</h3>
      <p className="report-plain">{output.need}</p>
      <h3 className="report-subtitle">Contesto</h3>
      <p className="report-plain">{output.context}</p>
      <h3 className="report-subtitle">Prossimo passo proposto</h3>
      <p className="report-plain">{nextStepText(output.nextStep)}</p>
      <h3 className="report-subtitle">Che cosa manca</h3>
      {output.missingInfo.length === 0 ? (
        <p className="card-note">Niente da chiedere, secondo il CMO.</p>
      ) : (
        <ul className="report-suggestions">
          {output.missingInfo.map((question, index) => (
            <li key={index} className="report-plain">
              {question}
            </li>
          ))}
        </ul>
      )}
      <h3 className="report-subtitle">Rischi</h3>
      {output.risks.length === 0 ? (
        <p className="card-note">Nessun rischio segnalato.</p>
      ) : (
        <ul className="report-suggestions">
          {output.risks.map((risk, index) => (
            <li key={index} className="report-plain">
              {risk}
            </li>
          ))}
        </ul>
      )}
      <h3 className="report-subtitle">Bozza di email</h3>
      {output.draft === null ? (
        <p className="card-note">Nessuna bozza: il prossimo passo proposto non la prevede.</p>
      ) : (
        <div className="report-finding">
          <span className="ui-item-detail">Oggetto</span>
          <span className="report-plain">{output.draft.subject}</span>
          <span className="ui-item-detail">Testo</span>
          <span className="approval-text">{output.draft.body}</span>
        </div>
      )}
      {use !== null && output.draft !== null && report?.leadId && (
        <div className="report-request">
          {use.usable ? (
            <ButtonLink href={draftComposeHref(report.leadId, report.id)} variant="primary">
              Usa la bozza
            </ButtonLink>
          ) : (
            <>
              <button type="button" className="ui-button ui-button-primary" disabled aria-describedby={`draft-blocked-${report.id}`}>
                Usa la bozza
              </button>
              <p className="card-note" id={`draft-blocked-${report.id}`}>
                {use.reason}
              </p>
            </>
          )}
        </div>
      )}
      <h3 className="report-subtitle">Controlli del codice sulla risposta</h3>
      <LeadQualificationChecksView checks={parseLeadQualificationChecks(report?.checks ?? null)} />
      <p className="card-note">{LEAD_QUALIFICATION_LIMITS_NOTE}</p>
    </div>
  );
}
