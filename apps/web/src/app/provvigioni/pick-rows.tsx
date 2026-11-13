'use client';

// Righe da scegliere in un modulo (storni di un esame, righe coperte da un pagamento): casella e importo di ciascuna,
// più la somma delle righe scelte. La somma è un aiuto alla compilazione in centesimi interi; il controllo vero
// (residui, somme, righe ammesse) lo fa l'API.
import { useState } from 'react';
import { FieldMessage, TextField } from '../../components/form';
import { amountInputOf, centsDecimal, sumInputs } from '../../lib/commission-forms';
import { formatAmount } from '../../lib/format';

export interface PickRow {
  id: string;
  title: string;
  detail: string;
  /** Massimo proposto (residuo da pagare o ancora stornabile), come lo dà l'API. */
  max: string;
  /** Etichetta del massimo («residuo», «stornabile»). */
  maxLabel: string;
  currency: string;
}

export interface PickState {
  checked: ReadonlySet<string>;
  amounts: Readonly<Record<string, string>>;
}

export function usePick(): [PickState, { toggle: (row: PickRow, on: boolean) => void; amount: (id: string, value: string) => void }] {
  const [state, setState] = useState<PickState>({ checked: new Set(), amounts: {} });
  return [
    state,
    {
      toggle: (row, on) =>
        setState((current) => {
          const checked = new Set(current.checked);
          if (on) checked.add(row.id);
          else checked.delete(row.id);
          // scelta la riga, l'importo proposto è il massimo: si può abbassare
          const amounts = on && !current.amounts[row.id] ? { ...current.amounts, [row.id]: amountInputOf(row.max) } : current.amounts;
          return { checked, amounts };
        }),
      amount: (id, value) => setState((current) => ({ ...current, amounts: { ...current.amounts, [id]: value } })),
    },
  ];
}

/** Somma degli importi delle righe scelte, in centesimi. */
export function pickedSum(state: PickState): { cents: bigint; invalid: number; count: number } {
  const values = [...state.checked].map((id) => state.amounts[id] ?? '');
  return { ...sumInputs(values), count: values.length };
}

export function PickRows({
  rows,
  checkbox,
  listName,
  label,
  amountLabel,
  currency,
  state,
  actions,
}: {
  rows: readonly PickRow[];
  /** Nome delle caselle (il valore è l'identificativo della riga). */
  checkbox: string;
  /** Campo dell'elenco per gli errori che riguardano tutte le righe. */
  listName: string;
  label: string;
  amountLabel: string;
  currency: string;
  state: PickState;
  actions: ReturnType<typeof usePick>[1];
}) {
  const sum = pickedSum(state);
  return (
    <fieldset className="ui-fieldset">
      <legend className="ui-legend">{label}</legend>
      <FieldMessage name={listName} />
      <ul className="cm-pick">
        {rows.map((row) => {
          const on = state.checked.has(row.id);
          return (
            <li key={row.id} className="cm-pick-row" data-checked={on}>
              <input
                type="checkbox"
                name={checkbox}
                value={row.id}
                checked={on}
                onChange={(event) => actions.toggle(row, event.currentTarget.checked)}
                aria-label={`Scegli: ${row.title}`}
              />
              <span className="cm-pick-text">
                <span className="cm-pick-title">{row.title}</span>
                <span className="cm-pick-detail">
                  {row.detail} · {row.maxLabel} {formatAmount(row.max, row.currency)}
                </span>
              </span>
              <TextField
                name={`item.${row.id}`}
                label={amountLabel}
                inputMode="decimal"
                disabled={!on}
                value={state.amounts[row.id] ?? ''}
                onValueChange={(value) => actions.amount(row.id, value)}
              />
            </li>
          );
        })}
      </ul>
      <p className="cm-sum" aria-live="polite">
        <span>
          {sum.count === 0 ? 'Nessuna riga scelta' : sum.count === 1 ? '1 riga scelta' : `${sum.count} righe scelte`} · somma{' '}
          <strong>{formatAmount(centsDecimal(sum.cents), currency)}</strong>
        </span>
        {sum.invalid > 0 && <span className="cm-sum-diff">{sum.invalid === 1 ? 'un importo da correggere' : `${sum.invalid} importi da correggere`}</span>}
      </p>
    </fieldset>
  );
}
