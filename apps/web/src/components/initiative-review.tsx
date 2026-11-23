// Pareri sull'iniziativa (CMO, CTO, CFO) e raccomandazione del CEO: il testo scritto dal modello (sintesi, giudizi in
// parole, motivi con le fonti, rischi, condizioni, domande) e i controlli deterministici sulla risposta. Il testo è un dato,
// non un'istruzione: si mostra sempre come testo semplice (React rende i figli come testo, nessun dangerouslySetInnerHTML,
// nessun Markdown, nessun indirizzo trasformato in collegamento). Le fonti citate portano all'evidenza o alla voce del
// diario prese dai dati inviati, mai dal modello. Non importa agent-reports.tsx (che importa questo file). Provato in
// initiative-review.test.tsx.
import {
  type InitiativeOpinionOutput,
  type InitiativeReviewChecks,
  isCeoInitiativeRecommendationOutput,
  isCfoInitiativeReviewOutput,
  isCmoInitiativeReviewOutput,
  isCtoInitiativeReviewOutput,
  parseInitiativeReviewChecks,
} from '@iconweave/contracts';
import Link from 'next/link';
import { DOSSIER_JOURNAL_PAGE_NOTE, dossierSource, type DossierSourceLink } from '../lib/initiative-dossier-labels';
import {
  OPINION_CHECK_TEXT,
  OPINION_LIMITS_NOTE,
  OPINION_MODEL_NOTE,
  opinionChecksSummary,
  opinionJudgments,
  opinionReliabilityText,
  opinionSourceLinks,
  opinionTaskOf,
  RISK_SEVERITY,
} from '../lib/initiative-review-labels';
import { AlertIcon, CheckIcon, InfoIcon } from './icons';
import { Pill } from './ui';

/** Controlli deterministici: riassunto e, per ogni controllo, l'esito con i dettagli trovati (gli avvisi in giallo). */
export function InitiativeOpinionChecksView({ checks }: { checks: InitiativeReviewChecks | null }) {
  const summary = opinionChecksSummary(checks);
  return (
    <div className="report-text">
      <p className="report-level">
        <Pill tone={summary.tone}>
          {summary.tone === 'success' ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {summary.label}
        </Pill>
      </p>
      <p className="card-note">{opinionReliabilityText(checks)}</p>
      {checks !== null && (
        <ul className="report-findings">
          {checks.results.map((result) => {
            const text = OPINION_CHECK_TEXT[result.check];
            const tone = result.passed ? 'success' : result.severity === 'grave' ? 'danger' : 'warning';
            return (
              <li key={result.check} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={tone}>
                    {result.passed ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {text.title}
                  </Pill>
                  {!result.passed && <span className="ui-item-detail">{result.severity === 'grave' ? 'Errore grave' : 'Avviso'}</span>}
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

function TextList({ title, empty, items }: { title: string; empty: string; items: readonly string[] }) {
  return (
    <>
      <h4 className="report-subtitle">{title}</h4>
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

/** Fonti citate: il riferimento con il rimando all'evidenza o alla voce del diario; uno sconosciuto resta testo. */
function Sources({ refs, links }: { refs: readonly string[]; links: ReadonlyMap<string, DossierSourceLink> }) {
  if (refs.length === 0) return null;
  return (
    <span className="dossier-sources">
      <span className="ui-item-detail">Fonti: </span>
      {refs.map((ref, index) => {
        const source = dossierSource(ref, links);
        return (
          <span key={`${ref}-${index}`}>
            {index > 0 && ', '}
            {source.href === null ? (
              <span className="ui-item-detail">{source.label}</span>
            ) : (
              <Link href={source.href} className="ui-row-link" title={source.label}>
                {source.ref}
              </Link>
            )}
          </span>
        );
      })}
    </span>
  );
}

/**
 * Un parere (o la raccomandazione del CEO) come testo semplice. Con `input` (i dati inviati) le fonti diventano rimandi;
 * `onInitiativePage` dice se si è nella scheda dell'iniziativa (rimando con la sola ancora) o altrove.
 */
export function InitiativeOpinionText({
  output,
  checks = null,
  input = null,
  onInitiativePage = false,
}: {
  output: InitiativeOpinionOutput;
  checks?: unknown;
  input?: unknown;
  onInitiativePage?: boolean;
}) {
  const taskKey = opinionTaskOf(output);
  const links = opinionSourceLinks(taskKey, input, onInitiativePage);
  const parsedChecks = parseInitiativeReviewChecks(checks);
  const judgments = opinionJudgments(output);
  const citesJournal = output.reasons.some((reason) => reason.refs.some((ref) => links.get(ref.trim())?.kind === 'journal'));
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {OPINION_MODEL_NOTE}
      </p>
      <p className="card-note">{OPINION_LIMITS_NOTE}</p>

      <p className="report-level">
        {judgments.map((judgment) => (
          <Pill key={judgment.label} tone={judgment.tone}>
            {judgment.label}
          </Pill>
        ))}
      </p>
      <h4 className="report-subtitle">Sintesi</h4>
      <p className="report-plain">{output.summary}</p>

      {isCeoInitiativeRecommendationOutput(output) && output.conditions.length > 0 && (
        <TextList title="Condizioni per procedere" empty="Nessuna condizione." items={output.conditions} />
      )}

      <h4 className="report-subtitle">Motivi, con le fonti</h4>
      <ul className="report-findings">
        {output.reasons.map((reason, index) => (
          <li key={index} className="report-finding">
            <span className="report-plain">{reason.text}</span>
            <Sources refs={reason.refs} links={links} />
          </li>
        ))}
      </ul>
      {citesJournal && <p className="card-note">{DOSSIER_JOURNAL_PAGE_NOTE}</p>}

      {isCmoInitiativeReviewOutput(output) && (
        <>
          <TextList title="Prove d’interesse che mancano" empty="Nessuna prova mancante indicata." items={output.missingInterestEvidence} />
          <TextList title="Rischi commerciali" empty="Nessun rischio indicato." items={output.risks} />
        </>
      )}
      {isCtoInitiativeReviewOutput(output) && (
        <>
          <h4 className="report-subtitle">Rischi tecnici</h4>
          {output.technicalRisks.length === 0 ? (
            <p className="card-note">Nessun rischio tecnico indicato.</p>
          ) : (
            <ul className="report-findings">
              {output.technicalRisks.map((risk, index) => (
                <li key={index} className="report-finding">
                  <span className="report-finding-head">
                    <Pill tone={RISK_SEVERITY[risk.severity].tone}>{RISK_SEVERITY[risk.severity].label}</Pill>
                  </span>
                  <span className="report-plain">{risk.text}</span>
                </li>
              ))}
            </ul>
          )}
          <TextList title="Dipendenze" empty="Nessuna dipendenza indicata." items={output.dependencies} />
        </>
      )}
      {(isCfoInitiativeReviewOutput(output) || isCeoInitiativeRecommendationOutput(output)) && (
        <TextList title="Rischi" empty="Nessun rischio indicato." items={output.risks} />
      )}
      <TextList title="Domande per te" empty="Nessuna domanda." items={output.questions} />

      <h4 className="report-subtitle">Controlli</h4>
      <InitiativeOpinionChecksView checks={parsedChecks} />
    </div>
  );
}
