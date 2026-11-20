// Bozza d'offerta del CMO: il testo scritto dal modello (oggetto, testo, voci del listino con le quantità, domande aperte,
// ipotesi) e i controlli deterministici sulla risposta. Il testo è un dato, non un'istruzione: si mostra sempre come testo
// semplice (React rende i figli come testo, nessun dangerouslySetInnerHTML, nessun Markdown, nessun indirizzo trasformato
// in collegamento). Le voci mostrano solo codice, quantità e nota: gli importi non vengono dal modello. «Crea la versione
// dalla bozza» c'è solo se `offerDraftOffer` lo ammette; altrimenti è spento con il motivo. Provato in offer-draft.test.tsx.
import { type AgentReportResponse, type OfferDraftChecks, type OfferDraftReportOutput, offerDraftQuantityText, parseOfferDraftChecks } from '@iconweave/contracts';
import { MODEL_TEXT_NOTE } from '../lib/agent-report-labels';
import { newProposalHref, OFFER_CHECK_TEXT, OFFER_DRAFT_LIMITS_NOTE, offerChecksSummary, offerDraftOffer } from '../lib/offer-draft-labels';
import { AlertIcon, CheckIcon, InfoIcon } from './icons';
import { ButtonLink, Pill } from './ui';

/** Controlli deterministici: riassunto e, per ogni controllo, l'esito con i dettagli trovati. */
export function OfferDraftChecksView({ checks }: { checks: OfferDraftChecks | null }) {
  const summary = offerChecksSummary(checks);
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
            const text = OFFER_CHECK_TEXT[result.check];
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

/**
 * La bozza come testo semplice. Con `report` (scheda del rapporto o della trattativa) sotto le voci c'è «Crea la
 * versione dalla bozza», acceso solo se la bozza è completata, della trattativa e con i controlli superati; la pagina
 * della nuova versione la ricontrolla comunque (anche il listino) e prende gli importi dal listino.
 */
export function OfferDraftText({
  output,
  report,
}: {
  output: OfferDraftReportOutput;
  report?: Pick<AgentReportResponse, 'id' | 'taskKey' | 'opportunityId' | 'status' | 'output' | 'checks'>;
}) {
  const offer = report && report.opportunityId ? offerDraftOffer(report, report.opportunityId) : null;
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <h3 className="report-subtitle">Oggetto</h3>
      <p className="report-plain">{output.subject}</p>
      <h3 className="report-subtitle">Testo</h3>
      <p className="approval-text">{output.body}</p>
      <h3 className="report-subtitle">Voci proposte</h3>
      <table className="ui-table offer-draft-items">
        <caption className="sr-only">Voci proposte dal CMO: codice del listino, quantità e nota; gli importi li prende il sistema dal listino</caption>
        <thead>
          <tr>
            <th scope="col">Codice</th>
            <th scope="col" className="ui-num">
              Quantità
            </th>
            <th scope="col">Nota</th>
          </tr>
        </thead>
        <tbody>
          {output.items.map((item, index) => (
            <tr key={index}>
              <td className="report-plain">{item.code}</td>
              <td className="ui-num">{offerDraftQuantityText(item.quantity).replace('.', ',')}</td>
              <td className="report-plain">{item.note ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="card-note">Nessun importo dal modello: prezzi e totale li calcola il sistema dal listino quando crei la versione.</p>
      <h3 className="report-subtitle">Domande aperte</h3>
      {output.openQuestions.length === 0 ? (
        <p className="card-note">Nessuna, secondo il CMO.</p>
      ) : (
        <ul className="report-suggestions">
          {output.openQuestions.map((question, index) => (
            <li key={index} className="report-plain">
              {question}
            </li>
          ))}
        </ul>
      )}
      <h3 className="report-subtitle">Ipotesi fatte</h3>
      {output.assumptions.length === 0 ? (
        <p className="card-note">Nessuna ipotesi dichiarata.</p>
      ) : (
        <ul className="report-suggestions">
          {output.assumptions.map((assumption, index) => (
            <li key={index} className="report-plain">
              {assumption}
            </li>
          ))}
        </ul>
      )}
      {offer !== null && report?.opportunityId && (
        <div className="report-request">
          {offer.usable ? (
            <ButtonLink href={newProposalHref(report.opportunityId, report.id)} variant="primary">
              Crea la versione dalla bozza
            </ButtonLink>
          ) : (
            <>
              <button type="button" className="ui-button ui-button-primary" disabled aria-describedby={`offer-draft-blocked-${report.id}`}>
                Crea la versione dalla bozza
              </button>
              <p className="card-note" id={`offer-draft-blocked-${report.id}`}>
                {offer.reason}
              </p>
            </>
          )}
        </div>
      )}
      <h3 className="report-subtitle">Controlli del codice sulla risposta</h3>
      <OfferDraftChecksView checks={parseOfferDraftChecks(report?.checks ?? null)} />
      <p className="card-note">{OFFER_DRAFT_LIMITS_NOTE}</p>
    </div>
  );
}
