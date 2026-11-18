// Componenti della pagina «Spesa» dei modelli: barra del mese e del giorno, storia delle versioni del tetto. Solo
// aspetto: importi, resto, percentuali e soglie superate li calcola l'API (mai qui). La barra non dice nulla con il solo
// colore: accanto ci sono sempre lo stato in parole, gli importi e i segni delle soglie con la loro percentuale.
import type { ModelBudgetVersionResponse, ModelBudgetWindowResponse } from '@iconweave/contracts';
import { formatDateTime } from '../lib/format';
import { barPercent, eurText, rateText, thresholdsText, windowLine, windowState } from '../lib/model-budget-labels';
import { AUTHOR_TEXT } from '../lib/model-labels';
import { PlainText } from './approvals';
import { DataTable, Pill } from './ui';

/** Una finestra (mese o giorno di Roma): stato in parole, barra con i segni delle soglie, importi. */
export function BudgetWindow({ title, period, window, thresholds }: { title: string; period: string; window: ModelBudgetWindowResponse; thresholds: readonly number[] }) {
  const state = windowState(window);
  const fill = barPercent(window.percent);
  const id = `spesa-${window.label}`;
  return (
    <section className="budget-window" aria-labelledby={id}>
      <div className="budget-window-head">
        <h3 id={id} className="budget-window-title">
          {title} <span className="gov-when-kind">{period}</span>
        </h3>
        <Pill tone={state.tone}>{state.label}</Pill>
      </div>
      <p className="budget-window-line">{windowLine(window)}</p>
      {window.limitEur !== null && (
        <div
          className={`budget-bar budget-bar-${state.tone}`}
          role="img"
          aria-label={`${title}: ${windowLine(window)}. ${state.label}.`}
          style={{ ['--r' as string]: String(fill / 100) }}
        >
          <span className="budget-bar-fill" />
          {thresholds.map((threshold) => (
            <span key={threshold} className="budget-bar-mark" style={{ ['--at' as string]: `${threshold}%` }} aria-hidden="true">
              <span className="budget-bar-mark-label">{threshold}%</span>
            </span>
          ))}
        </div>
      )}
      <dl className="budget-window-amounts">
        <div>
          <dt>Speso</dt>
          <dd>{eurText(window.spentEur)}</dd>
        </div>
        <div>
          <dt>Prenotato (chiamate in corso)</dt>
          <dd>{eurText(window.reservedEur)}</dd>
        </div>
        <div>
          <dt>Resta</dt>
          <dd>{window.remainingEur === null ? 'Nessun tetto' : eurText(window.remainingEur)}</dd>
        </div>
      </dl>
    </section>
  );
}

/** Storia delle versioni del tetto, dalla più recente (sola aggiunta: nessuna si modifica o si cancella). */
export function BudgetVersionsTable({ rows }: { rows: readonly ModelBudgetVersionResponse[] }) {
  return (
    <DataTable
      rows={rows}
      rowKey={(row) => row.id}
      caption="Versioni del tetto di spesa, dalla più recente"
      columns={[
        { header: 'Versione', primary: true, cell: (row) => `Versione ${row.version}` },
        { header: 'Mese', numeric: true, cell: (row) => eurText(row.monthlyLimitEur) },
        { header: 'Giorno', numeric: true, cell: (row) => eurText(row.dailyLimitEur) },
        { header: 'Per chiamata', numeric: true, cell: (row) => eurText(row.perCallLimitEur) },
        { header: 'Cambio', cell: (row) => rateText(row.usdEurRate) },
        { header: 'Soglie', cell: (row) => thresholdsText(row.alertThresholds) },
        { header: 'Motivo', cell: (row) => <PlainText value={row.reason} /> },
        { header: 'Chi e quando', cell: (row) => `${AUTHOR_TEXT}, ${formatDateTime(row.createdAt)}` },
      ]}
    />
  );
}
