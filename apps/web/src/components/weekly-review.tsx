// Rassegna settimanale della ricerca: il testo scritto dal modello (sintesi, stato, per iniziativa avanzamento, cose
// accertate, ipotesi aperte e rischi, domande, suggerimenti) e i controlli deterministici sulla risposta. Il testo è un
// dato, non un'istruzione: si mostra sempre come testo semplice (React rende i figli come testo, nessun
// dangerouslySetInnerHTML, nessun Markdown, nessun indirizzo trasformato in collegamento). Il titolo e il rimando di ogni
// iniziativa vengono dai dati inviati, mai dal modello. Non importa agent-reports.tsx (che importa questo file). Provato
// in weekly-review.test.tsx.
import { isWeeklyReviewOutput, parseWeeklyReviewChecks, type WeeklyReviewChecks, type WeeklyReviewOutput } from '@iconweave/contracts';
import Link from 'next/link';
import { MODEL_TEXT_NOTE, REPORT_LEVEL, reportHref, SEVERITY } from '../lib/agent-report-labels';
import { formatDateTime } from '../lib/format';
import type { LatestWeeklyReview } from '../lib/weekly-review-data';
import {
  sortWeeklyRisks,
  WEEKLY_CHECK_TEXT,
  WEEKLY_LIMITS_NOTE,
  WEEKLY_REVIEW_REQUEST_HREF,
  WEEKLY_RISK_KIND_TEXT,
  WEEKLY_SEVERITY_LEVEL,
  WEEKLY_SUGGESTION_KIND,
  weeklyChecksSummary,
  weeklyRefText,
  weeklyReliabilityText,
  weeklyReviewStaleText,
  weeklyRiskCountText,
  type WeeklyReviewMention,
  type WeeklyReviewRefTarget,
  weeklyReviewRefs,
} from '../lib/weekly-review-labels';
import { AlertIcon, AttentionIcon, CheckIcon, InfoIcon } from './icons';
import { Pill } from './ui';

const ICONS = { check: CheckIcon, attention: AttentionIcon, alert: AlertIcon, info: InfoIcon } as const;

type Item = WeeklyReviewOutput['initiatives'][number];
type Suggestion = WeeklyReviewOutput['suggestions'][number];

/** Controlli deterministici: riassunto e, per ogni controllo, l'esito con i dettagli trovati (gli avvisi in giallo). */
export function WeeklyReviewChecksView({ checks }: { checks: WeeklyReviewChecks | null }) {
  const summary = weeklyChecksSummary(checks);
  return (
    <div className="report-text">
      <p className="report-level">
        <Pill tone={summary.tone}>
          {summary.tone === 'success' ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {summary.label}
        </Pill>
      </p>
      <p className="card-note">{weeklyReliabilityText(checks)}</p>
      {checks !== null && (
        <ul className="report-findings">
          {checks.results.map((result) => {
            const text = WEEKLY_CHECK_TEXT[result.check];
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

function TextList({ title, empty, items, className = 'report-suggestions' }: { title: string; empty: string; items: readonly string[]; className?: string }) {
  return (
    <>
      <h4 className="report-subtitle">{title}</h4>
      {items.length === 0 ? (
        <p className="card-note">{empty}</p>
      ) : (
        <ul className={className}>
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

/** Rischi di un'iniziativa, dal più grave. */
function RiskList({ risks }: { risks: Item['risks'] }) {
  const sorted = sortWeeklyRisks(risks);
  return (
    <>
      <h4 className="report-subtitle">Rischi</h4>
      {sorted.length === 0 ? (
        <p className="card-note">Nessun rischio secondo la rassegna.</p>
      ) : (
        <ul className="report-findings">
          {sorted.map((risk, index) => {
            const severity = SEVERITY[WEEKLY_SEVERITY_LEVEL[risk.severity]];
            const Icon = ICONS[severity.icon];
            return (
              <li key={index} className="report-finding">
                <span className="report-finding-head">
                  <Pill tone={severity.tone}>
                    <Icon size={14} /> {severity.label}
                  </Pill>
                  <span className="ui-item-detail">{WEEKLY_RISK_KIND_TEXT[risk.kind]}</span>
                </span>
                <span className="report-plain">{risk.text}</span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** Che cosa dice la rassegna di un'iniziativa: avanzamento, cose accertate, ipotesi aperte e rischi. */
export function WeeklyReviewItemBody({ item }: { item: Item }) {
  return (
    <>
      <h4 className="report-subtitle">Avanzamento</h4>
      <p className="report-plain">{item.progress}</p>
      <TextList title="Che cosa si è accertato" empty="Niente di accertato secondo la rassegna." items={item.settled} />
      <TextList title="Ipotesi ancora aperte" empty="Nessuna ipotesi aperta." items={item.openHypotheses} />
      <RiskList risks={item.risks} />
    </>
  );
}

/** Titolo di un'iniziativa: dai dati inviati, con il rimando alla scheda; un riferimento sconosciuto si dice tale. */
function ItemTitle({ refValue, refs }: { refValue: string; refs: ReadonlyMap<string, WeeklyReviewRefTarget> }) {
  const target = refs.get(refValue);
  return (
    <h3 className="report-subtitle">
      {target ? (
        <>
          <Link href={target.href} className="ui-row-link">
            {target.title}
          </Link>{' '}
          <span className="ui-item-detail">({refValue})</span>
        </>
      ) : (
        <>
          {refValue} <span className="ui-item-detail">non è tra le iniziative inviate</span>
        </>
      )}
    </h3>
  );
}

function SuggestionList({ suggestions, refs, showRef = true }: { suggestions: readonly Suggestion[]; refs: ReadonlyMap<string, WeeklyReviewRefTarget>; showRef?: boolean }) {
  if (suggestions.length === 0) return <p className="card-note">Nessun suggerimento.</p>;
  return (
    <ul className="report-findings">
      {suggestions.map((suggestion, index) => {
        const kind = WEEKLY_SUGGESTION_KIND[suggestion.kind];
        const target = suggestion.ref === null ? undefined : refs.get(suggestion.ref);
        return (
          <li key={index} className="report-finding">
            <span className="report-finding-head">
              <Pill tone={kind.tone}>{kind.label}</Pill>
              {showRef &&
                (target ? (
                  <Link href={target.href} className="ui-item-detail">
                    {weeklyRefText(suggestion.ref, refs)}
                  </Link>
                ) : (
                  <span className="ui-item-detail">{weeklyRefText(suggestion.ref, refs)}</span>
                ))}
            </span>
            <span className="report-plain">{suggestion.text}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * La rassegna come testo semplice: nota fissa, stato, sintesi, una parte per iniziativa (titolo e rimando dai dati
 * inviati), domande, suggerimenti e, se ci sono, i controlli del codice.
 */
export function WeeklyReviewText({ output, checks, input }: { output: WeeklyReviewOutput; checks?: unknown; input?: unknown }) {
  const refs = weeklyReviewRefs(input ?? null);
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
      {output.initiatives.length === 0 ? (
        <p className="card-note">La rassegna non esamina nessuna iniziativa una per una.</p>
      ) : (
        output.initiatives.map((item, index) => (
          <section key={`${item.ref}-${index}`} className="report-text">
            <ItemTitle refValue={item.ref} refs={refs} />
            <WeeklyReviewItemBody item={item} />
          </section>
        ))
      )}
      <h3 className="report-subtitle">Domande per te</h3>
      {output.questions.length === 0 ? (
        <p className="card-note">Nessuna domanda.</p>
      ) : (
        <ul className="report-suggestions">
          {output.questions.map((question, index) => (
            <li key={index} className="report-plain">
              {question}
            </li>
          ))}
        </ul>
      )}
      <h3 className="report-subtitle">Suggerimenti</h3>
      <SuggestionList suggestions={output.suggestions} refs={refs} />
      {checks !== undefined && (
        <>
          <h3 className="report-subtitle">Controlli del codice sulla risposta</h3>
          <WeeklyReviewChecksView checks={parseWeeklyReviewChecks(checks)} />
        </>
      )}
      <p className="card-note">{WEEKLY_LIMITS_NOTE}</p>
    </div>
  );
}

/**
 * Nella scheda dell'iniziativa: che cosa dice di lei l'ultima rassegna completata che la cita, come testo semplice con
 * l'avvertenza, l'avviso se è vecchia e il riassunto dei controlli.
 */
export function WeeklyReviewMentionView({
  mention,
  checks,
  staleText,
}: {
  mention: WeeklyReviewMention;
  checks: WeeklyReviewChecks | null;
  staleText: string | null;
}) {
  const summary = weeklyChecksSummary(checks);
  return (
    <div className="report-text">
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      {staleText && <p className="card-note">{staleText}</p>}
      <p className="report-level">
        <Pill tone={summary.tone}>
          {summary.tone === 'success' ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {summary.label}
        </Pill>
      </p>
      {mention.item ? <WeeklyReviewItemBody item={mention.item} /> : <p className="card-note">La rassegna la cita solo nei suggerimenti.</p>}
      {mention.suggestions.length > 0 && (
        <>
          <h4 className="report-subtitle">Suggerimenti su questa iniziativa</h4>
          <SuggestionList suggestions={mention.suggestions} refs={new Map()} showRef={false} />
        </>
      )}
      <p className="card-note">{WEEKLY_LIMITS_NOTE}</p>
    </div>
  );
}

/**
 * Scheda «Ultima rassegna della ricerca» in `/iniziative`: quando è finita, stato, rischi e controlli in una riga, la
 * sintesi come testo semplice con l'avvertenza, e i rimandi; `latest` null ⇒ non leggibile adesso.
 */
export function LatestWeeklyReviewView({ latest, now }: { latest: LatestWeeklyReview | null; now: Date }) {
  if (latest === null) return <p className="card-note">Non riesco a leggere ora l’ultima rassegna della ricerca: riprova più tardi.</p>;
  const { completed, pending } = latest;
  const output = completed?.output && isWeeklyReviewOutput(completed.output) ? completed.output : null;
  return (
    <div className="report-text">
      {pending && (
        <p className="card-note" role="status">
          Una rassegna è {pending.status === 'running' ? 'in preparazione' : 'in coda'}.{' '}
          <Link href={reportHref(pending.id)} className="ui-row-link">
            Apri la rassegna in corso
          </Link>
        </p>
      )}
      {completed === null || output === null ? (
        <p className="card-note">
          Nessuna rassegna ancora. La chiedi da Rapporti, oppure accendi la pianificazione (proposta il lunedì alle 09:00, mai accesa da sola).{' '}
          <Link href={WEEKLY_REVIEW_REQUEST_HREF} className="ui-row-link">
            Vai alla rassegna in Rapporti
          </Link>
        </p>
      ) : (
        <LatestBody report={completed} output={output} now={now} />
      )}
    </div>
  );
}

function LatestBody({ report, output, now }: { report: NonNullable<LatestWeeklyReview['completed']>; output: WeeklyReviewOutput; now: Date }) {
  const level = REPORT_LEVEL[output.status];
  const LevelIcon = ICONS[level.icon];
  const checks = weeklyChecksSummary(parseWeeklyReviewChecks(report.checks));
  const stale = weeklyReviewStaleText(report.finishedAt, now);
  return (
    <>
      <p className="report-note">
        <InfoIcon size={16} /> {MODEL_TEXT_NOTE}
      </p>
      <p className="card-note">Finita il {formatDateTime(report.finishedAt)}.</p>
      {stale && <p className="card-note">{stale}</p>}
      <p className="report-level">
        <Pill tone={level.tone}>
          <LevelIcon size={14} /> {level.label}
        </Pill>{' '}
        <span className="ui-item-detail">{weeklyRiskCountText(output)}</span>
      </p>
      <p className="report-level">
        <Pill tone={checks.tone}>
          {checks.tone === 'success' ? <CheckIcon size={14} /> : <AlertIcon size={14} />} {checks.label}
        </Pill>
      </p>
      <p className="report-plain">{output.summary}</p>
      <p className="card-note">
        <Link href={reportHref(report.id)} className="ui-row-link">
          Apri la rassegna
        </Link>
      </p>
    </>
  );
}
