// Dossier dell'iniziativa: il testo scritto dal modello (sintesi, problema, fatti con le fonti, inferenze, ipotesi con il
// modo di provarle, limiti, alternative con «non procedere» in evidenza, evidenze da raccogliere, domande) e i controlli
// deterministici sulla risposta. Il testo è un dato, non un'istruzione: si mostra sempre come testo semplice (React rende i
// figli come testo, nessun dangerouslySetInnerHTML, nessun Markdown, nessun indirizzo trasformato in collegamento). Le fonti
// citate portano all'evidenza o alla voce del diario prese dai dati inviati, mai dal modello. Non importa agent-reports.tsx
// (che importa questo file). Provato in initiative-dossier.test.tsx.
import type { InitiativeDossierChecks, InitiativeDossierOutput } from '@iconweave/contracts';
import { parseInitiativeDossierChecks } from '@iconweave/contracts';
import Link from 'next/link';
import { MODEL_TEXT_NOTE } from '../lib/agent-report-labels';
import {
  DOSSIER_ALTERNATIVE_KIND,
  DOSSIER_CHECK_TEXT,
  DOSSIER_JOURNAL_PAGE_NOTE,
  DOSSIER_LIMITS_NOTE,
  dossierChecksSummary,
  dossierReliabilityText,
  dossierSource,
  type DossierSourceLink,
  dossierSourceLinks,
  MARKET_DEMAND_NOTE,
  sortDossierAlternatives,
} from '../lib/initiative-dossier-labels';
import { AlertIcon, CheckIcon } from './icons';
import { Pill } from './ui';

/** Controlli deterministici: riassunto e, per ogni controllo, l'esito con i dettagli trovati (gli avvisi in giallo). */
export function InitiativeDossierChecksView({ checks }: { checks: InitiativeDossierChecks | null }) {
  const summary = dossierChecksSummary(checks);
  return (
    <div className="report-text">
      <p className="report-level">
        <Pill tone={summary.tone}>
          {summary.tone === 'success' ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {summary.label}
        </Pill>
      </p>
      <p className="card-note">{dossierReliabilityText(checks)}</p>
      {checks !== null && (
        <ul className="report-findings">
          {checks.results.map((result) => {
            const text = DOSSIER_CHECK_TEXT[result.check];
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

function Points({ title, items }: { title: string; items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <>
      <span className="ui-item-detail">{title}</span>
      <ul className="report-suggestions">
        {items.map((item, index) => (
          <li key={index} className="report-plain">
            {item}
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Il dossier come testo semplice. Con `input` (i dati inviati) le fonti diventano rimandi; `onInitiativePage` dice se si
 * è nella scheda dell'iniziativa (rimando con la sola ancora) o altrove (con l'indirizzo della scheda).
 */
export function InitiativeDossierText({
  output,
  checks = null,
  input = null,
  onInitiativePage = false,
}: {
  output: InitiativeDossierOutput;
  checks?: unknown;
  input?: unknown;
  onInitiativePage?: boolean;
}) {
  const links = dossierSourceLinks(input, onInitiativePage);
  const parsedChecks = parseInitiativeDossierChecks(checks);
  const alternatives = sortDossierAlternatives(output.alternatives);
  const citesJournal = [...links.values()].some((link) => link.kind === 'journal');
  return (
    <div className="report-text">
      <p className="card-note">{MODEL_TEXT_NOTE}</p>
      <p className="card-note">
        <strong>{MARKET_DEMAND_NOTE}</strong>
      </p>
      <p className="card-note">{DOSSIER_LIMITS_NOTE}</p>

      <h4 className="report-subtitle">Sintesi</h4>
      <p className="report-plain">{output.summary}</p>
      <h4 className="report-subtitle">Problema</h4>
      <p className="report-plain">{output.problem}</p>

      <h4 className="report-subtitle">Fatti, con le fonti</h4>
      {output.facts.length === 0 ? (
        <p className="card-note">Nessun fatto sostenuto dalle fonti ricevute, secondo il dossier.</p>
      ) : (
        <ul className="report-findings">
          {output.facts.map((fact, index) => (
            <li key={index} className="report-finding">
              <span className="report-plain">{fact.text}</span>
              <Sources refs={fact.sources} links={links} />
            </li>
          ))}
        </ul>
      )}
      {citesJournal && <p className="card-note">{DOSSIER_JOURNAL_PAGE_NOTE}</p>}

      <h4 className="report-subtitle">Inferenze</h4>
      {output.inferences.length === 0 ? (
        <p className="card-note">Nessuna inferenza.</p>
      ) : (
        <ul className="report-findings">
          {output.inferences.map((inference, index) => (
            <li key={index} className="report-finding">
              <span className="report-plain">{inference.text}</span>
              <Sources refs={inference.basedOn} links={links} />
            </li>
          ))}
        </ul>
      )}

      <h4 className="report-subtitle">Ipotesi da verificare</h4>
      {output.hypotheses.length === 0 ? (
        <p className="card-note">Nessuna ipotesi.</p>
      ) : (
        <ul className="report-findings">
          {output.hypotheses.map((hypothesis, index) => (
            <li key={index} className="report-finding">
              <span className="report-plain">{hypothesis.text}</span>
              <span className="report-plain">
                <span className="ui-item-detail">Come provarla: </span>
                {hypothesis.howToTest}
              </span>
            </li>
          ))}
        </ul>
      )}

      <TextList title="Limiti" empty="Nessun limite indicato." items={output.limits} />

      <h4 className="report-subtitle">Alternative</h4>
      <ul className="report-findings">
        {alternatives.map((alternative, index) => {
          const kind = DOSSIER_ALTERNATIVE_KIND[alternative.kind];
          return (
            <li key={index} className={`report-finding${alternative.kind === 'non_procedere' ? ' dossier-stop' : ''}`}>
              <span className="report-finding-head">
                <Pill tone={kind.tone}>{kind.label}</Pill>
                <span className="report-plain">{alternative.title}</span>
              </span>
              <Points title="Vantaggi" items={alternative.pros} />
              <Points title="Svantaggi" items={alternative.cons} />
              <Points title="Rischi" items={alternative.risks} />
            </li>
          );
        })}
      </ul>

      <TextList title="Evidenze da raccogliere" empty="Nessuna evidenza da raccogliere indicata." items={output.evidenceToGather} />
      <TextList title="Domande per te" empty="Nessuna domanda." items={output.questions} />

      <h4 className="report-subtitle">Controlli</h4>
      <InitiativeDossierChecksView checks={parsedChecks} />
    </div>
  );
}
