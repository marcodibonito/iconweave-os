// Scheda «Confronto tra modelli» con dati dimostrativi (anteprima dello stile, solo in sviluppo). Nessuna chiamata
// all'API né a un modello: le azioni rispondono con esiti dimostrativi.
import { benchmarkCriteria } from '@iconweave/contracts';
import { RevealForm, VoteForm } from '../../components/model-comparison-forms';
import { AnswerView, ChecksView, ComparisonsTable, ItemStatusPill, ModelWroteNote, OutcomeLine, SummaryTable } from '../../components/model-comparisons';
import { Card } from '../../components/ui';
import { previewComparisonAction } from './actions';
import { DEMO_COMPARISON, DEMO_COMPARISON_LIST_ITEM } from './comparison-preview-data';

export function ComparisonPreview() {
  const criteria = benchmarkCriteria('mail_triage').map((c) => ({ key: c.key, label: c.label, description: c.description }));
  return (
    <Card title="Confronto tra modelli (demo)" className="span-12">
      <h3 className="model-subtitle">Elenco (demo)</h3>
      <ComparisonsTable items={[DEMO_COMPARISON_LIST_ITEM]} />
      {DEMO_COMPARISON.items.map((item) => (
        <section key={item.id} className="comparison-item" aria-label={`Modello ${item.label}, ingresso ${item.inputKey.toUpperCase()} (demo)`}>
          <h3 className="comparison-item-title">
            Modello {item.label} · ingresso {item.inputKey.toUpperCase()} (demo) <ItemStatusPill status={item.status} />
          </h3>
          <OutcomeLine status={item.status} outcomeCode={item.outcomeCode} />
          {item.status === 'completed' && (
            <>
              <ModelWroteNote />
              <AnswerView output={item.output} />
            </>
          )}
          <ChecksView checks={item.checks} />
          {item.votable && (
            <VoteForm
              action={previewComparisonAction}
              criteria={criteria}
              scores={item.vote?.scores ?? null}
              note={item.vote?.note ?? null}
              version={item.voteVersion}
              label={`Voto del Modello ${item.label} (demo)`}
            />
          )}
        </section>
      ))}
      <h3 className="model-subtitle">Scoperta anticipata, con la conferma (demo: nulla si salva)</h3>
      <RevealForm action={previewComparisonAction} early missingVotes={DEMO_COMPARISON.votes.missing} />
      <h3 className="model-subtitle">Riepilogo alla cieca (demo)</h3>
      <SummaryTable summary={DEMO_COMPARISON.summary} caseKeys={DEMO_COMPARISON.caseKeys} nameOf={() => null} />
    </Card>
  );
}
