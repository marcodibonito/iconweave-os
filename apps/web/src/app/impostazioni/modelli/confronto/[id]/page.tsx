import { benchmarkCriteria, type ModelComparisonItemResponse, type ModelComparisonResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { HashView } from '../../../../../components/approvals';
import { AutoRefresh } from '../../../../../components/auto-refresh';
import { CancelComparisonForm, RevealForm, VoteForm } from '../../../../../components/model-comparison-forms';
import {
  AnswerView,
  CandidatesText,
  ChecksView,
  ComparisonStatusPill,
  EntryBriefText,
  ItemStatusPill,
  ModelWroteNote,
  OutcomeLine,
  SummaryTable,
} from '../../../../../components/model-comparisons';
import { ModelsNav } from '../../../../../components/models';
import { Card, DataList, Notice, Pill } from '../../../../../components/ui';
import { apiGet } from '../../../../../lib/api-data';
import { formatDateTime } from '../../../../../lib/format';
import type { SearchParams } from '../../../../../lib/list-params';
import { eurText, callEurText } from '../../../../../lib/model-budget-labels';
import { caseText, COMPARISON_STATUS, COMPARISONS_HREF, durationText, isActiveComparison } from '../../../../../lib/model-comparison-labels';
import { COMPARISON_OUTCOMES, readComparisonOutcome } from '../../../../../lib/model-comparison-forms';
import { requireOwner } from '../../../../../lib/session';
import { segment } from '../../../../../lib/submit';
import { ServiceUnavailable } from '../../../../service-unavailable';
import { SettingsFrame } from '../../../settings-frame';
import { cancelComparison, revealComparison, voteComparisonItem } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Confronto tra modelli · Impostazioni · Iconweave OS' };

const BACK = { href: COMPARISONS_HREF, label: 'Confronto tra modelli' };

export default async function ComparisonPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `${COMPARISONS_HREF}/${segment(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const outcome = readComparisonOutcome((await searchParams).esito);
  const result = await apiGet<ModelComparisonResponse>(`/models/comparisons/${segment(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind === 'unreachable') return <ServiceUnavailable retryHref={href} />;
  if (result.kind === 'error') {
    return (
      <SettingsFrame tab="modelli" title="Confronto tra modelli" back={BACK}>
        <Notice tone="error">{result.message}</Notice>
      </SettingsFrame>
    );
  }
  const comparison = result.data;
  const nameOf = (label: string) => comparison.labels.find((l) => l.label === label)?.entry?.label ?? null;

  return (
    <SettingsFrame
      tab="modelli"
      title={`Confronto del ${formatDateTime(comparison.createdAt)}`}
      back={BACK}
      meta={
        <>
          <ComparisonStatusPill status={comparison.status} />
          <Pill tone={comparison.revealed ? 'accent' : 'neutral'}>{comparison.revealed ? 'Nomi scoperti' : 'Alla cieca'}</Pill>
        </>
      }
    >
      <ModelsNav active="confronto" />
      <AutoRefresh active={isActiveComparison(comparison.status)} />
      {outcome && <Notice tone={COMPARISON_OUTCOMES[outcome].tone}>{COMPARISON_OUTCOMES[outcome].text}</Notice>}
      <div className="grid">
        <Card title="Avanzamento" className="span-7">
          <p className="card-note">{COMPARISON_STATUS[comparison.status].text}</p>
          <DataList
            items={[
              { label: 'Voci', value: <CandidatesText candidates={comparison.candidates} /> },
              { label: 'Casi', value: comparison.caseKeys.map(caseText).join(', ') },
              {
                label: 'Chiamate',
                value: `${comparison.counts.completed} risposte su ${comparison.counts.total}; da fare ${comparison.counts.pending}, in corso ${comparison.counts.running}, senza risposta ${comparison.counts.failed + comparison.counts.denied + comparison.counts.refused + comparison.counts.skipped}, annullate ${comparison.counts.cancelled}`,
              },
              { label: 'Speso e prenotato', value: `${eurText(comparison.committedEur)} su un tetto di ${eurText(comparison.capEur)} (costo massimo stimato ${eurText(comparison.maxCostEur)})` },
              { label: 'Voti', value: `${comparison.votes.voted} dati, ${comparison.votes.missing} mancanti` },
              { label: 'Raccolta dei casi', value: <>versione {comparison.suiteVersion}, impronta <HashView hash={comparison.suiteHash} /></> },
              {
                label: 'Nomi',
                value: comparison.revealedAt
                  ? `Scoperti il ${formatDateTime(comparison.revealedAt)}${comparison.revealedEarly ? ', prima dei voti' : ''}`
                  : 'Nascosti: l’etichetta di ogni voce è stata scelta a caso alla creazione.',
              },
            ]}
          />
          {comparison.cancellable && <CancelComparisonForm action={cancelComparison.bind(null, comparison.id)} pending={comparison.counts.pending} />}
        </Card>
        <Card title="Etichette" className="span-5">
          {!comparison.revealed && (
            <p className="card-note">
              Prima della scoperta non si mostrano la voce di ogni etichetta né tempi, token, costi e orari delle singole chiamate:
              direbbero quale modello è quale. Restano visibili risposte, controlli e voti.
            </p>
          )}
          <ul className="comparison-labels">
            {comparison.labels.map((label) => (
              <li key={label.label}>
                <strong>Modello {label.label}</strong>: {label.entry ? <EntryBriefText entry={label.entry} /> : 'nascosto'}
                {label.maxCostEur !== null && ` · costo massimo ${eurText(label.maxCostEur)}`} · {label.counts.completed} risposte su {label.counts.total}
              </li>
            ))}
          </ul>
          {comparison.revealable && (
            <RevealForm action={revealComparison.bind(null, comparison.id)} early={comparison.revealNeedsConfirmation} missingVotes={comparison.votes.missing} />
          )}
        </Card>
      </div>

      {comparison.caseKeys.map((caseKey) => (
        <CaseSection key={caseKey} comparison={comparison} caseKey={caseKey} />
      ))}

      <div className="grid">
        <Card title="Riepilogo" className="span-12">
          <SummaryTable summary={comparison.summary} caseKeys={comparison.caseKeys} nameOf={nameOf} />
          <ul className="comparison-notes">
            {comparison.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </Card>
      </div>
    </SettingsFrame>
  );
}

function CaseSection({ comparison, caseKey }: { comparison: ModelComparisonResponse; caseKey: ModelComparisonItemResponse['caseKey'] }) {
  const criteria = benchmarkCriteria(caseKey).map((c) => ({ key: c.key, label: c.label, description: c.description }));
  const items = comparison.items
    .filter((item) => item.caseKey === caseKey)
    .sort((a, b) => (a.inputKey === b.inputKey ? a.label.localeCompare(b.label) : a.inputKey.localeCompare(b.inputKey)));
  return (
    <div className="grid">
      <Card title={caseText(caseKey)} className="span-12">
        {items.map((item) => (
          <section key={item.id} id={`riga-${item.id}`} className="comparison-item" aria-label={`Modello ${item.label}, ingresso ${item.inputKey.toUpperCase()}`}>
            <h3 className="comparison-item-title">
              Modello {item.label} · ingresso {item.inputKey.toUpperCase()} <ItemStatusPill status={item.status} />
            </h3>
            <OutcomeLine status={item.status} outcomeCode={item.outcomeCode} />
            {item.status === 'completed' && (
              <>
                <ModelWroteNote />
                <AnswerView output={item.output} />
              </>
            )}
            <ChecksView checks={item.checks} />
            {item.call && (
              <p className="card-note">
                Chiamata del {formatDateTime(item.call.startedAt)}: {durationText(item.call.durationMs)}, {item.call.inputTokens ?? 0} + {item.call.outputTokens ?? 0} token,
                sul tetto {callEurText(item.call)} ·{' '}
                <Link href={`/impostazioni/modelli/chiamate/${segment(item.call.id)}`}>Riga nel registro</Link>
              </p>
            )}
            {item.votable && (
              <VoteForm
                action={voteComparisonItem.bind(null, comparison.id, item.id, item.caseKey)}
                criteria={criteria}
                scores={item.vote?.scores ?? null}
                note={item.vote?.note ?? null}
                version={item.voteVersion}
                label={`Voto del Modello ${item.label}, ingresso ${item.inputKey.toUpperCase()}`}
              />
            )}
            {item.vote?.afterReveal && <p className="card-note">Voto dato dopo la scoperta dei nomi.</p>}
          </section>
        ))}
      </Card>
    </div>
  );
}
