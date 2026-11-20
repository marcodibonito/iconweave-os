'use client';

// Righe della nuova versione dell'offerta: aggiungi dal listino (attive, nella valuta della trattativa), riga scritta a
// mano, togli. Le righe dal listino mandano solo la voce e la quantità: codice, descrizione, unità e importo li copia
// l'API dalla voce, quindi l'importo non viene mai da qui (né dalla bozza del CMO). Il totale sotto è solo un aiuto in
// centesimi esatti (`lib/proposal-amounts.ts`): quello vero lo calcola e lo salva l'API. Gli errori dell'API e dello
// schema sui campi `items.N.*` compaiono sotto la riga.
import { useId, useState } from 'react';
import type { CatalogChoice, PrefilledRow } from '../lib/offer-draft-labels';
import { formatAmount } from '../lib/format';
import { helperTotal } from '../lib/proposal-amounts';
import { KIND_OPTIONS, KIND_TEXT, UNIT_OPTIONS, unitLabel } from '../lib/service-catalog-labels';
import { FieldMessage } from './form';
import { Button } from './ui';

/** Righe al massimo in una versione (come `PROPOSAL_CONTENT_LIMITS.items`). */
const MAX_ROWS = 100;

type Row =
  | { key: number; kind: 'catalog'; catalogItemId: string; quantity: string }
  | { key: number; kind: 'free'; quantity: string; code: string; description: string; unit: string; unitAmount: string; itemKind: string };

export interface ProposalItemsEditorProps {
  /** Voci attive del listino nella valuta della trattativa, lette dall'API. */
  catalog: readonly CatalogChoice[];
  currency: string;
  /** Righe iniziali (dalla bozza del CMO già riverificata): solo voce e quantità. */
  initialRows?: readonly PrefilledRow[];
}

export function ProposalItemsEditor({ catalog, currency, initialRows = [] }: ProposalItemsEditorProps) {
  const id = useId();
  const byId = new Map(catalog.map((item) => [item.id, item]));
  const [nextKey, setNextKey] = useState(initialRows.length);
  const [rows, setRows] = useState<Row[]>(() =>
    initialRows.map((row, index) => ({ key: index, kind: 'catalog', catalogItemId: row.catalogItemId, quantity: row.quantity.replace('.', ',') })),
  );
  const [choice, setChoice] = useState(catalog[0]?.id ?? '');

  const add = (row: Omit<Extract<Row, { kind: 'catalog' }>, 'key'> | Omit<Extract<Row, { kind: 'free' }>, 'key'>) => {
    if (rows.length >= MAX_ROWS) return;
    setRows((current) => [...current, { ...row, key: nextKey } as Row]);
    setNextKey((key) => key + 1);
  };
  const update = (key: number, patch: Partial<Record<'quantity' | 'code' | 'description' | 'unit' | 'unitAmount' | 'itemKind', string>>) =>
    setRows((current) => current.map((row) => (row.key === key ? ({ ...row, ...patch } as Row) : row)));
  const remove = (key: number) => setRows((current) => current.filter((row) => row.key !== key));

  const total = helperTotal(
    rows.map((row) => ({ quantity: row.quantity, unitAmount: row.kind === 'catalog' ? (byId.get(row.catalogItemId)?.unitAmount ?? '') : row.unitAmount })),
  );

  return (
    <div className="proposal-items">
      <input type="hidden" name="itemCount" value={rows.length} />
      {rows.length === 0 ? (
        <p className="card-note">Nessuna riga: senza righe scrivi l’importo dell’offerta a mano, qui sotto.</p>
      ) : (
        <ol className="proposal-item-list" aria-label="Righe dell'offerta">
          {rows.map((row, index) => {
            const prefix = `items.${index}.`;
            const item = row.kind === 'catalog' ? byId.get(row.catalogItemId) : undefined;
            const line = total.kind === 'ok' ? total.lines[index] : undefined;
            return (
              <li key={row.key} className="proposal-item">
                <div className="proposal-item-head">
                  <span className="ui-version-number">{index + 1}</span>
                  <strong>{row.kind === 'catalog' ? (item ? `${item.code} · ${item.description}` : 'Voce non più nel listino') : 'Riga scritta a mano'}</strong>
                  <Button variant="ghost" size="sm" onClick={() => remove(row.key)} aria-label={`Togli la riga ${index + 1}`}>
                    Togli
                  </Button>
                </div>
                <div className="ui-form-grid">
                  {row.kind === 'catalog' ? (
                    <>
                      <input type="hidden" name={`${prefix}catalogItemId`} value={row.catalogItemId} />
                      <p className="ui-item-detail">
                        {item ? `${unitLabel(item.unit)} · ${formatAmount(item.unitAmount, item.currency)} (importo dal listino)` : 'La voce non è più attiva nel listino: toglila.'}
                      </p>
                      {item && <p className="ui-item-detail">{catalogKindText(item.kind)}</p>}
                    </>
                  ) : (
                    <>
                      <SmallField id={`${id}-${row.key}-code`} label="Codice (facoltativo)" name={`${prefix}code`} value={row.code} onChange={(value) => update(row.key, { code: value })} maxLength={40} />
                      <SmallField
                        id={`${id}-${row.key}-description`}
                        label="Descrizione"
                        name={`${prefix}description`}
                        value={row.description}
                        onChange={(value) => update(row.key, { description: value })}
                        maxLength={200}
                        required
                      />
                      <div className="ui-field">
                        <label htmlFor={`${id}-${row.key}-unit`} className="ui-label">
                          Unità
                        </label>
                        <select
                          id={`${id}-${row.key}-unit`}
                          name={`${prefix}unit`}
                          className="ui-input ui-select"
                          value={row.unit}
                          onChange={(event) => update(row.key, { unit: event.currentTarget.value })}
                        >
                          {UNIT_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                        <FieldMessage name={`${prefix}unit`} />
                      </div>
                      <div className="ui-field">
                        <label htmlFor={`${id}-${row.key}-kind`} className="ui-label">
                          Tipo
                          <span className="ui-required" aria-hidden="true">
                            {' '}*
                          </span>
                        </label>
                        <select
                          id={`${id}-${row.key}-kind`}
                          name={`${prefix}kind`}
                          className="ui-input ui-select"
                          value={row.itemKind}
                          aria-required
                          onChange={(event) => update(row.key, { itemKind: event.currentTarget.value })}
                        >
                          <option value="">Scegli prodotto o lavoro</option>
                          {KIND_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                        <FieldMessage name={`${prefix}kind`} />
                      </div>
                      <SmallField
                        id={`${id}-${row.key}-unitAmount`}
                        label={`Importo unitario (${currency})`}
                        name={`${prefix}unitAmount`}
                        value={row.unitAmount}
                        onChange={(value) => update(row.key, { unitAmount: value })}
                        inputMode="decimal"
                        required
                      />
                    </>
                  )}
                  <SmallField
                    id={`${id}-${row.key}-quantity`}
                    label="Quantità"
                    name={`${prefix}quantity`}
                    value={row.quantity}
                    onChange={(value) => update(row.key, { quantity: value })}
                    inputMode="decimal"
                    required
                  />
                  <p className="ui-item-detail proposal-item-line">Importo di riga: {line !== undefined ? formatAmount(line, currency) : '—'}</p>
                </div>
                <FieldMessage name={`${prefix}catalogItemId`} />
                <FieldMessage name={`items.${index}`} />
              </li>
            );
          })}
        </ol>
      )}
      <FieldMessage name="items" />

      <div className="proposal-items-add">
        {catalog.length > 0 ? (
          <div className="ui-field">
            <label htmlFor={`${id}-choice`} className="ui-label">
              Voce del listino
            </label>
            <select id={`${id}-choice`} className="ui-input ui-select" value={choice} onChange={(event) => setChoice(event.currentTarget.value)}>
              {catalog.map((item) => (
                <option key={item.id} value={item.id}>
                  {`${item.code} · ${item.description} · ${formatAmount(item.unitAmount, item.currency)}`}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <p className="card-note">Nessuna voce attiva del listino in {currency}: puoi scrivere le righe a mano.</p>
        )}
        <div className="ui-button-row">
          {catalog.length > 0 && (
            <Button variant="secondary" size="sm" disabled={rows.length >= MAX_ROWS || choice === ''} onClick={() => add({ kind: 'catalog', catalogItemId: choice, quantity: '1' })}>
              Aggiungi dal listino
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            disabled={rows.length >= MAX_ROWS}
            onClick={() => add({ kind: 'free', quantity: '1', code: '', description: '', unit: 'forfait', unitAmount: '', itemKind: '' })}
          >
            Aggiungi una riga a mano
          </Button>
        </div>
      </div>

      <p className="proposal-items-total" aria-live="polite">
        {total.kind === 'ok'
          ? `Totale d’aiuto: ${formatAmount(total.total, currency)}. Quello vero lo calcola il sistema al salvataggio, con la stessa regola.`
          : total.kind === 'incomplete'
            ? `Totale d’aiuto non calcolabile: controlla quantità e importo della riga ${total.firstInvalid}.`
            : 'Con righe l’importo è la loro somma: non serve scriverlo.'}
      </p>
    </div>
  );
}

/** Tipo di una voce del listino, in sola lettura nella riga: lo copia l'API dalla voce. */
function catalogKindText(kind: CatalogChoice['kind']): string {
  return kind === null
    ? 'Tipo da indicare nel listino: finché manca, il margine di questa versione non si calcola.'
    : `Tipo: ${KIND_TEXT[kind].label.toLowerCase()} (dal listino)`;
}

function SmallField({
  id,
  label,
  name,
  value,
  onChange,
  inputMode,
  maxLength,
  required,
}: {
  id: string;
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  inputMode?: 'decimal';
  maxLength?: number;
  required?: boolean;
}) {
  return (
    <div className="ui-field">
      <label htmlFor={id} className="ui-label">
        {label}
        {required && (
          <span className="ui-required" aria-hidden="true">
            {' '}*
          </span>
        )}
      </label>
      <input
        id={id}
        name={name}
        className="ui-input"
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        inputMode={inputMode}
        maxLength={maxLength}
        aria-required={required || undefined}
      />
      <FieldMessage name={name} />
    </div>
  );
}
