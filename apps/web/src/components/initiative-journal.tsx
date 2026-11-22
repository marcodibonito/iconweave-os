// Diario delle iniziative (migrazione 0044): riepilogo dello speso rispetto al costo massimo, voci in tabella (a schede
// sotto 56rem, `.ui-card-table`) e comando «Storna» per una spesa. Solo presentazione dei dati dell'API, con le parole di
// `lib/initiative-journal-labels.ts`: totali e residuo arrivano dall'API, testi, fonti e motivi sono testo semplice.
import type { InitiativeJournalEntryResponse, InitiativeSpendingResponse } from '@iconweave/contracts';
import { INITIATIVE_JOURNAL_LIMITS } from '@iconweave/contracts';
import { formatAmount, formatDate, formatDateTime } from '../lib/format';
import { JOURNAL_KIND, overMaxCostNote, reversalConfirm, spendingLines } from '../lib/initiative-journal-labels';
import { EVIDENCE_CERTAINTY } from '../lib/initiative-labels';
import { ActionForm, DialogButton, DialogCancel, FormActions, type ServerFormAction, SubmitButton, TextAreaField } from './form';
import { DataList, Pill } from './ui';

/** Importo in rosso col segno meno (letto «meno» dai lettori di schermo). */
function NegativeAmount({ amount }: { amount: string }) {
  return (
    <span className="inv-negative">
      <span aria-hidden="true">−</span>
      <span className="sr-only">meno </span>
      {formatAmount(amount, 'EUR')}
    </span>
  );
}

/** Speso, costo massimo e residuo; oltre il costo massimo in rosso, con la regola di stop come testo semplice. */
export function InitiativeSpendingSummary({ spending, stopRule }: { spending: InitiativeSpendingResponse; stopRule: string | null }) {
  const lines = spendingLines(spending);
  return (
    <div className="ini-spending" aria-label="Speso dal diario">
      <DataList
        items={[
          {
            label: 'Speso',
            value: (
              <>
                <span className={spending.overMaxCost ? 'ini-over' : undefined}>{lines.spent}</span>
                <span className="ui-cell-detail">{lines.counts} · spese meno storni</span>
              </>
            ),
          },
          { label: 'Costo massimo', value: lines.maxCost },
          { label: 'Residuo', value: <span className={spending.overMaxCost ? 'ini-over' : undefined}>{lines.remaining}</span> },
        ]}
      />
      {lines.over && (
        <div className="ini-band" role="note">
          <p className="card-note">
            <Pill tone="danger">Oltre il costo massimo</Pill> <span className="ini-over">{lines.over}</span>
          </p>
          <p className="card-note">{overMaxCostNote(stopRule)}</p>
          {stopRule && <p className="ini-stop-rule">{stopRule}</p>}
        </div>
      )}
    </div>
  );
}

/** Voce in parole: testo, e per tipo fonte e certezza, la spesa stornata o lo storno che la annulla. */
function EntryBody({ entry }: { entry: InitiativeJournalEntryResponse }) {
  const certainty = entry.certainty ? EVIDENCE_CERTAINTY[entry.certainty] : null;
  return (
    <>
      <span className="ini-journal-text">{entry.text}</span>
      {entry.kind === 'finding' && (
        <span className="ui-cell-detail">
          {certainty && <Pill tone={certainty.tone}>{certainty.label}</Pill>} Fonte: {entry.source}
        </span>
      )}
      {entry.kind === 'expense_reversal' && entry.reverses && (
        <span className="ui-cell-detail">
          Storna la spesa <a href={`#voce-${entry.reverses.id}`}>«{entry.reverses.text}»</a> del {formatDate(entry.reverses.spentOn)}
        </span>
      )}
      {entry.kind === 'expense' && entry.reversedBy && (
        <span className="ui-cell-detail">
          <Pill tone="danger">Stornata</Pill> il {formatDate(entry.reversedBy.spentOn)}:{' '}
          <a href={`#voce-${entry.reversedBy.id}`}>vedi lo storno</a>
        </span>
      )}
    </>
  );
}

function EntryAmount({ entry }: { entry: InitiativeJournalEntryResponse }) {
  if (entry.amountEur === null) return <>—</>;
  if (entry.kind === 'expense_reversal') return <NegativeAmount amount={entry.amountEur} />;
  return <span className={entry.reversedBy ? 'ini-reversed' : undefined}>{formatAmount(entry.amountEur, 'EUR')}</span>;
}

/** «Storna»: motivo obbligatorio e conferma; importo e giorno li mette l'API. */
function ReverseButton({ entry, action }: { entry: InitiativeJournalEntryResponse; action: ServerFormAction }) {
  const confirm = reversalConfirm(entry.amountEur ?? '0');
  return (
    <DialogButton label="Storna" variant="ghost" title="Storna la spesa" description={confirm.message}>
      <ActionForm action={action} spec="initiativeJournalReversal" label="Storno della spesa" confirm={confirm}>
        <TextAreaField name="reason" label="Motivo dello storno" required rows={3} maxLength={INITIATIVE_JOURNAL_LIMITS.reason} />
        <FormActions>
          <SubmitButton pendingLabel="Attendi…">Storna</SubmitButton>
          <DialogCancel />
        </FormActions>
      </ActionForm>
    </DialogButton>
  );
}

/**
 * Voci del diario, dalla più recente. `reverseAction` dà l'azione dello storno per una spesa: senza (diario chiuso) il
 * comando non c'è.
 */
export function InitiativeJournalTable({
  items,
  reverseAction,
}: {
  items: readonly InitiativeJournalEntryResponse[];
  reverseAction?: ((entryId: string) => ServerFormAction) | undefined;
}) {
  if (items.length === 0) return <p className="card-note">Nessuna voce nel diario.</p>;
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">Voci del diario, dalla più recente</caption>
        <thead>
          <tr>
            <th scope="col">Quando</th>
            <th scope="col">Tipo</th>
            <th scope="col">Voce</th>
            <th scope="col" className="ui-num">
              Importo
            </th>
            {reverseAction && <th scope="col">Comandi</th>}
          </tr>
        </thead>
        <tbody>
          {items.map((entry) => {
            const kind = JOURNAL_KIND[entry.kind];
            return (
              <tr key={entry.id} id={`voce-${entry.id}`}>
                <td data-label="Quando">
                  {formatDateTime(entry.createdAt)}
                  {entry.kind === 'expense' && entry.spentOn && <span className="ui-cell-detail">Spesa del {formatDate(entry.spentOn)}</span>}
                </td>
                <td data-label="Tipo">
                  <Pill tone={kind.tone}>{kind.label}</Pill>
                </td>
                <td data-label="Voce" className="ui-cell-item">
                  <EntryBody entry={entry} />
                </td>
                <td data-label="Importo" className="ui-num">
                  <EntryAmount entry={entry} />
                </td>
                {reverseAction && (
                  <td data-label="Comandi">
                    {entry.kind === 'expense' && !entry.reversedBy ? <ReverseButton entry={entry} action={reverseAction(entry.id)} /> : '—'}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
