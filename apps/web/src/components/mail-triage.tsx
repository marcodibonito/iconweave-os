// Smistamento della posta del CMO: l'etichetta proposta, quanto il modello è sicuro, il motivo, l'azione suggerita e i
// controlli deterministici sulla risposta, accanto al candidato e nella scheda del rapporto. Il testo è un dato, non
// un'istruzione: si mostra sempre come testo semplice (React rende i figli come testo, nessun dangerouslySetInnerHTML,
// nessun Markdown, nessun indirizzo trasformato in collegamento). Nessun comando qui accetta o scarta il candidato.
// Provato in mail-triage.test.tsx.
import type { MailCandidateTriage, MailTriageChecks, MailTriageReportOutput } from '@iconweave/contracts';
import Link from 'next/link';
import { MODEL_TEXT_NOTE, outcomeExplanation, reportHref } from '../lib/agent-report-labels';
import {
  actionText,
  confidenceText,
  labelText,
  MAIL_CHECK_TEXT,
  MAIL_TASK,
  MAIL_TRIAGE_LIMITS_NOTE,
  mailChecksSummary,
  triageState,
} from '../lib/mail-triage-labels';
import { AlertIcon, CheckIcon, InfoIcon } from './icons';
import { Pill } from './ui';

/** Controlli deterministici: riassunto e, per ogni controllo, l'esito con i dettagli trovati. */
export function MailTriageChecksView({ checks }: { checks: MailTriageChecks | null }) {
  const summary = mailChecksSummary(checks);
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
            const text = MAIL_CHECK_TEXT[result.check];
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

/** Lo smistamento come testo semplice, con l'avvertenza, i controlli e che cosa non fa. */
export function MailTriageText({ output, checks }: { output: MailTriageReportOutput; checks: MailTriageChecks | null }) {
  const label = labelText(output.label);
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <p className="report-level">
        <Pill tone={label.tone}>{label.label}</Pill> <span className="ui-item-detail">{confidenceText(output.confidence)}</span>
      </p>
      <h3 className="report-subtitle">Motivo</h3>
      <p className="report-plain">{output.reason}</p>
      <h3 className="report-subtitle">Azione suggerita</h3>
      <p className="report-plain">{actionText(output.suggestedAction)}</p>
      {output.suggestedAction === 'scarta' && (
        <>
          <h3 className="report-subtitle">Motivo di scarto proposto</h3>
          {output.discardReason === null ? (
            <p className="card-note">Nessun motivo proposto.</p>
          ) : (
            <p className="report-plain">{output.discardReason}</p>
          )}
        </>
      )}
      <h3 className="report-subtitle">Controlli del codice sulla risposta</h3>
      <MailTriageChecksView checks={checks} />
      <p className="card-note">{MAIL_TRIAGE_LIMITS_NOTE}</p>
    </div>
  );
}

/**
 * Accanto al candidato nell'elenco della posta: lo stato dell'ultimo smistamento e, se completato, etichetta, sicurezza,
 * motivo come testo semplice con l'avvertenza, azione suggerita, controlli non superati e il rimando al rapporto.
 */
export function MailTriageCell({ triage }: { triage: MailCandidateTriage | null }) {
  const state = triageState(triage);
  if (triage === null) {
    return (
      <span className="ui-cell-stack">
        <Pill tone={state.tone}>{state.label}</Pill>
      </span>
    );
  }
  const failed = triage.checks?.results.filter((result) => !result.passed) ?? [];
  const outcome = triage.status === 'failed' || triage.status === 'denied' ? outcomeExplanation(triage.outcomeCode, null, MAIL_TASK) : null;
  return (
    <span className="ui-cell-stack">
      <span>
        <Pill tone={state.tone}>{state.label}</Pill>
        {triage.confidence && <span className="ui-item-detail"> · {confidenceText(triage.confidence)}</span>}
      </span>
      {triage.reason !== null && (
        <>
          <span className="report-plain mail-clamp">{triage.reason}</span>
          <span className="ui-item-detail">{MODEL_TEXT_NOTE}</span>
        </>
      )}
      {triage.suggestedAction && <span className="ui-item-detail">Suggerisce: {actionText(triage.suggestedAction).toLowerCase()}</span>}
      {triage.status === 'completed' && triage.checks !== null && !triage.checks.passed && (
        <span className="ui-item-detail">
          <AlertIcon size={14} /> {mailChecksSummary(triage.checks).label}
          {failed.length > 0 ? ` (${failed.map((result) => MAIL_CHECK_TEXT[result.check].title.toLowerCase()).join(', ')})` : ''}
        </span>
      )}
      {outcome && <span className="ui-item-detail">{outcome.title}</span>}
      <Link href={reportHref(triage.reportId)} className="ui-item-detail">
        Apri il rapporto
      </Link>
    </span>
  );
}
