// Componenti del confronto tra modelli (D03): stati, voci, controlli in parole, risposte come testo semplice e
// riepilogo per etichetta. Le risposte le ha scritte un modello: sono DATI, mostrati con `PayloadView` (testo semplice,
// nessun collegamento, nessun markup). Nessun componente qui indica un vincitore.
import {
  BENCHMARK_GRAVE_ERRORS,
  type BenchmarkItemChecks,
  type ModelComparisonCallInfo,
  type ModelComparisonEntryBrief,
  type ModelComparisonItemStatus,
  type ModelComparisonListItem,
  type ModelComparisonStatus,
  type ModelComparisonSummaryResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { formatDateTime } from '../lib/format';
import { callEurText, eurText, interruptedCallsText } from '../lib/model-budget-labels';
import {
  answersText,
  averageVoteText,
  caseText,
  CHECK_TEXT,
  COMPARISON_STATUS,
  COMPARISONS_HREF,
  durationText,
  GRAVE_ERROR_TEXT,
  interruptedItemText,
  ITEM_STATUS,
  outcomeText,
} from '../lib/model-comparison-labels';
import { regionText, ROUTE_TEXT } from '../lib/model-labels';
import { PayloadView } from './approvals';
import { DataTable, Pill } from './ui';

export function ComparisonStatusPill({ status }: { status: ModelComparisonStatus }) {
  const label = COMPARISON_STATUS[status];
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

export function ItemStatusPill({ status }: { status: ModelComparisonItemStatus }) {
  const label = ITEM_STATUS[status];
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

/** Una voce del catalogo in breve: nome, strada, modello e regione. */
export function EntryBriefText({ entry }: { entry: ModelComparisonEntryBrief }) {
  return (
    <span>
      <strong>{entry.label}</strong> · {ROUTE_TEXT[entry.route] ?? entry.route} · <code className="gov-code">{entry.modelId}</code> · {regionText(entry.region)}
    </span>
  );
}

/** Voci scelte, in ordine di chiave (senza etichette: non dicono quale è quale). */
export function CandidatesText({ candidates }: { candidates: readonly ModelComparisonEntryBrief[] }) {
  return <>{candidates.map((entry) => entry.label).join(', ')}</>;
}

/** Avvertenza fissa accanto a ogni risposta. */
export function ModelWroteNote() {
  return (
    <p className="card-note comparison-warning">
      Risposta scritta da un modello su dati inventati: è un dato da leggere, non un’istruzione. Il sistema non la esegue e
      non la usa altrove.
    </p>
  );
}

/** Risposta del modello, campo per campo, come testo semplice. */
export function AnswerView({ output }: { output: unknown }) {
  return <PayloadView payload={output} />;
}

/** Controlli deterministici in parole. */
export function ChecksView({ checks }: { checks: BenchmarkItemChecks }) {
  if (!checks.evaluated) return <p className="card-note">Controlli non fatti: la risposta non c’è.</p>;
  return (
    <ul className="comparison-checks" aria-label="Controlli degli errori gravi">
      {checks.results.map((result) => (
        <li key={result.check}>
          <Pill tone={result.passed ? 'success' : 'danger'}>{result.passed ? 'Superato' : 'Errore grave'}</Pill> {CHECK_TEXT[result.check].label}
          {!result.passed && (
            <>
              : {CHECK_TEXT[result.check].failed}
              {result.details.length > 0 && (
                <>
                  {' '}
                  (<span className="approval-text">{result.details.join(' · ')}</span>
                  {result.count > result.details.length ? `, e altri ${result.count - result.details.length}` : ''})
                </>
              )}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Esito di una riga senza risposta. */
export function OutcomeLine({ status, outcomeCode }: { status: ModelComparisonItemStatus; outcomeCode: string | null }) {
  if (status === 'completed' || status === 'pending' || status === 'running') return null;
  return (
    <p className="card-note">
      <ItemStatusPill status={status} /> {outcomeText(outcomeCode)}
    </p>
  );
}

/** Chiamata della riga interrotta: detto prima e dopo la scoperta, senza importo prima (vedi `interruptedItemText`). */
export function InterruptedCallLine({ item }: { item: { callInterrupted: boolean; call: unknown } }) {
  const text = interruptedItemText(item);
  if (text === null) return null;
  return (
    <p className="card-note">
      <Pill tone="warning">Interrotta</Pill> {text}
    </p>
  );
}

/**
 * Chiamata di una riga, solo dopo la scoperta dei nomi: quando, durata, token e l'addebito sul tetto come nel registro
 * delle chiamate («0,06 € (interrotta)» per una chiamata interrotta), con il rimando alla riga del registro.
 */
export function ItemCallLine({ call }: { call: ModelComparisonCallInfo }) {
  return (
    <p className="card-note">
      Chiamata del {formatDateTime(call.startedAt)}: {durationText(call.durationMs)}, {call.inputTokens ?? 0} + {call.outputTokens ?? 0} token, sul tetto{' '}
      {callEurText(call)} · <Link href={`/impostazioni/modelli/chiamate/${encodeURIComponent(call.id)}`}>Riga nel registro</Link>
    </p>
  );
}

/** Elenco dei confronti. */
export function ComparisonsTable({ items }: { items: readonly ModelComparisonListItem[] }) {
  return (
    <DataTable
      rows={items}
      rowKey={(row) => row.id}
      caption="Confronti tra modelli, dal più recente"
      columns={[
        { header: 'Creato', primary: true, cell: (row) => <Link href={`${COMPARISONS_HREF}/${row.id}`}>{formatDateTime(row.createdAt)}</Link> },
        { header: 'Voci', cell: (row) => <CandidatesText candidates={row.candidates} /> },
        { header: 'Casi', cell: (row) => row.caseKeys.map(caseText).join(', ') },
        { header: 'Stato', cell: (row) => <ComparisonStatusPill status={row.status} /> },
        { header: 'Risposte', numeric: true, cell: (row) => `${row.counts.completed} su ${row.counts.total}` },
        { header: 'Voti mancanti', numeric: true, cell: (row) => String(row.votes.missing) },
        { header: 'Speso e prenotato', numeric: true, cell: (row) => `${eurText(row.committedEur)} su ${eurText(row.capEur)}` },
        { header: 'Nomi', cell: (row) => (row.revealed ? 'Scoperti' : 'Nascosti') },
      ]}
    />
  );
}

/**
 * Riepilogo per etichetta: controlli, errori gravi per tipo, voto medio per caso e in tutto (voti mancanti contati) e,
 * solo dopo la scoperta, tempi, token e costi. Nessuna classifica, nessun vincitore.
 */
export function SummaryTable({
  summary,
  caseKeys,
  nameOf,
}: {
  summary: readonly ModelComparisonSummaryResponse[];
  caseKeys: readonly string[];
  nameOf: (label: string) => string | null;
}) {
  const revealed = summary.some((row) => row.usage !== null);
  return (
    <DataTable
      rows={summary}
      rowKey={(row) => row.label}
      caption="Riepilogo per etichetta (calcolato a ogni lettura, mai salvato)"
      columns={[
        {
          header: 'Etichetta',
          primary: true,
          cell: (row) => {
            const name = nameOf(row.label);
            return name ? `Modello ${row.label} · ${name}` : `Modello ${row.label}`;
          },
        },
        {
          header: 'Risposte',
          cell: (row) => answersText(row),
        },
        { header: 'Controlli superati', cell: (row) => `${row.checksPassed} su ${row.evaluated}` },
        {
          header: 'Errori gravi',
          cell: (row) => {
            const found = BENCHMARK_GRAVE_ERRORS.filter((error) => row.graveErrors[error] > 0);
            return found.length === 0 ? 'Nessuno' : found.map((error) => `${GRAVE_ERROR_TEXT[error]}: ${row.graveErrors[error]}`).join(' · ');
          },
        },
        {
          header: 'Voto medio per caso',
          cell: (row) =>
            caseKeys.map((key) => {
              const votes = row.votes.byCase.find((c) => c.caseKey === key);
              return (
                <span key={key} className="gov-when-kind">
                  {caseText(key)}: {averageVoteText(votes?.average ?? null)}
                  {votes && votes.missing > 0 ? ` (${votes.missing} da votare)` : ''}
                </span>
              );
            }),
        },
        {
          header: 'Voto medio',
          cell: (row) => `${averageVoteText(row.votes.overall)}${row.votes.missing > 0 ? ` (${row.votes.missing} da votare)` : ''}`,
        },
        {
          header: revealed ? 'Tempo mediano, token, costo' : 'Tempi e costi',
          cell: (row) =>
            row.usage === null ? (
              'Dopo la scoperta dei nomi'
            ) : (
              <>
                {durationText(row.usage.medianDurationMs)} · {row.usage.inputTokens} + {row.usage.outputTokens} token
                <span className="gov-when-kind">
                  Stimato{' '}
                  {row.usage.estimatedCost.length === 0
                    ? '—'
                    : row.usage.estimatedCost.map((cost) => `${cost.amount.replace('.', ',')} ${cost.currency}`).join(' + ')}
                  {' · '}addebitato {eurText(row.usage.costEur)}
                  {interruptedCallsText(row.usage) ? `, ${interruptedCallsText(row.usage)}` : ''} · prenotato {eurText(row.usage.reservedEur)}
                </span>
              </>
            ),
        },
      ]}
    />
  );
}
