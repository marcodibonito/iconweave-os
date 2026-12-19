// Uscite a gruppi (puntata 99): schede delle due viste, tabella dei gruppi, precedente e segnale di ogni uscita. Numeri e
// segnali come arrivano dall'API; nomi, causali e motivi sono testo semplice. Un segnale dice «sembra» e rimanda a dove si
// controlla: non decide nulla.
import type { ExpenseGroupDetailResponse, ExpenseGroupListResponse, ExpenseGroupMovementResponse, ExpenseGroupPrecedentResponse, ExpenseGroupResponse, ExpenseSignalResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { EXPENSE_GROUPS_HREF, EXPENSE_SIGNAL, precedentText, readLimitsNotes, signalCountsText, signalDetail, signalsNote } from '../lib/expense-group-labels';
import { type BatchMovement, batchMovementLabel, categoryOptions, movementKindLabel, otherCurrenciesText } from '../lib/expense-labels';
import { formatDate } from '../lib/format';
import { ExpenseSelection } from './expense-batch';
import { ExpenseAmount, unclassifiedColumns } from './expenses';
import type { ServerFormAction } from './form';
import { ExpenseIcon } from './icons';
import { type Column, DataTable, EmptyState, Notice, Pill } from './ui';

const VIEWS = [
  { key: 'groups', href: EXPENSE_GROUPS_HREF, label: 'A gruppi' },
  { key: 'single', href: '/spese/da-classificare', label: 'Una per una' },
] as const;

/** Le due viste delle uscite da classificare. */
export function UnclassifiedTabs({ active }: { active: 'groups' | 'single' | null }) {
  return (
    <nav className="ui-tabs" aria-label="Viste delle uscite da classificare">
      {VIEWS.map((view) => (
        <Link key={view.key} href={view.href} className="ui-tab" aria-current={active === view.key ? 'page' : undefined}>
          {view.label}
        </Link>
      ))}
    </nav>
  );
}

const period = (group: Pick<ExpenseGroupResponse, 'firstDate' | 'lastDate'>): string =>
  group.firstDate === null || group.lastDate === null ? '—' : group.firstDate === group.lastDate ? formatDate(group.firstDate) : `dal ${formatDate(group.firstDate)} al ${formatDate(group.lastDate)}`;

/** Segnali di un gruppo, uno per riga. */
function SignalCounts({ group }: { group: Pick<ExpenseGroupResponse, 'bySignal' | 'withoutSignal'> }) {
  const lines = signalCountsText(group);
  return (
    <span className="ui-cell-stack">
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  );
}

function GroupSum({ group }: { group: Pick<ExpenseGroupResponse, 'amount' | 'otherCurrencies'> }) {
  return (
    <span className="ui-cell-stack">
      <ExpenseAmount amount={group.amount} />
      {group.otherCurrencies.map((other) => (
        <span key={other.currency} className="ui-item-detail">
          più <ExpenseAmount amount={other.total} currency={other.currency} />
        </span>
      ))}
    </span>
  );
}

/** Colonne dei gruppi; `hrefFor` porta alla pagina del gruppo (con i filtri attivi). */
export function groupColumns(hrefFor: (key: string) => string): ReadonlyArray<Column<ExpenseGroupResponse>> {
  return [
    {
      header: 'Gruppo',
      primary: true,
      cell: (group) => (
        <span className="ui-cell-stack">
          <Link href={hrefFor(group.key)} className="ui-row-link bank-text">
            {group.label}
          </Link>
          {group.entryKind === 'fee' && <span className="ui-item-detail">{movementKindLabel(group.entryKind)}</span>}
          {group.withoutText && <span className="ui-item-detail">Uscite senza controparte né causale utile: guardale una per una.</span>}
        </span>
      ),
    },
    { header: 'Uscite', numeric: true, cell: (group) => String(group.count) },
    { header: 'Somma', numeric: true, cell: (group) => <GroupSum group={group} /> },
    { header: 'Periodo', cell: (group) => period(group) },
    { header: 'Segnali', cell: (group) => <SignalCounts group={group} /> },
    { header: 'L’ultima volta', cell: (group) => (group.precedent ? <span className="bank-text">{precedentText(group.precedent).what}</span> : 'Mai decisa') },
  ];
}

/** Avvisi di una lettura incompleta. */
export function ReadLimits({ info }: { info: ExpenseGroupListResponse | ExpenseGroupDetailResponse }) {
  return (
    <>
      {readLimitsNotes(info).map((note) => (
        <Notice key={note} tone="info">
          {note}
        </Notice>
      ))}
    </>
  );
}

export function GroupTable({ data, hrefFor }: { data: ExpenseGroupListResponse; hrefFor: (key: string) => string }) {
  return <DataTable caption="Gruppi di uscite da classificare" wrapClassName="ui-card-table" rows={data.items} columns={groupColumns(hrefFor)} rowKey={(group) => group.key} />;
}

/** Segnale di un'uscita: in parole, con il perché e il rimando a dove si controlla. */
export function SignalView({ signal }: { signal: ExpenseSignalResponse | null }) {
  if (signal === null) return <span className="ui-item-detail">Nessun segnale</span>;
  const { label, tone } = EXPENSE_SIGNAL[signal.kind];
  const detail = signalDetail(signal);
  return (
    <span className="ui-cell-stack expense-signal">
      <Pill tone={tone}>{label}</Pill>
      <span className="ui-item-detail bank-text">{detail.text}</span>
      <Link href={detail.href} className="ui-row-link">
        {detail.hrefLabel}
      </Link>
    </span>
  );
}

const movementColumns: ReadonlyArray<Column<ExpenseGroupMovementResponse>> = [
  ...unclassifiedColumns<ExpenseGroupMovementResponse>(true),
  { header: 'Segnale', cell: (row) => <SignalView signal={row.signal} /> },
];

/** Che cosa hai deciso l'ultima volta per uscite con lo stesso testo. Solo mostrato: nulla si compila da solo. */
export function PrecedentNote({ precedent }: { precedent: ExpenseGroupPrecedentResponse | null }) {
  if (precedent === null) return <p className="card-note">Non hai ancora deciso nessuna uscita con questo testo.</p>;
  const { last, counts } = precedentText(precedent);
  return (
    <p className="card-note bank-text">
      <strong>{last}</strong> {counts}
    </p>
  );
}

/** Riepilogo del gruppo intero: numero, somma, periodo, segnali e come leggerli. */
export function GroupIntro({ data }: { data: ExpenseGroupDetailResponse }) {
  const { group } = data;
  const others = otherCurrenciesText(group.otherCurrencies);
  return (
    <>
      {group.count > 0 && (
        <>
          <p className="card-note">
            <strong>{group.count === 1 ? '1 uscita' : `${group.count} uscite`}</strong> per <ExpenseAmount amount={group.amount} />
            {others && <> · {others}</>} · {period(group)} · {signalCountsText(group).join(' · ')}
          </p>
          <p className="card-note">{signalsNote(data)}</p>
        </>
      )}
      <PrecedentNote precedent={group.precedent} />
    </>
  );
}

/** Uscite del gruppo con la scelta e i due moduli; un gruppo svuotato lo dice e rimanda agli altri. */
export function GroupMovements({
  data,
  categories,
  expenseAction,
  notExpenseAction,
}: {
  data: ExpenseGroupDetailResponse;
  categories: ReturnType<typeof categoryOptions>;
  expenseAction: (labels: Record<string, string>) => ServerFormAction;
  notExpenseAction: (labels: Record<string, string>) => ServerFormAction;
}) {
  const items: BatchMovement[] = data.items.map((row) => ({
    id: row.transactionId,
    amount: row.amount,
    currency: row.currency,
    label: batchMovementLabel(row),
    signal: row.signal?.kind ?? null,
  }));
  const labels = Object.fromEntries(items.map((item) => [item.id, item.label]));
  const { precedent } = data.group;
  // solo una categoria ancora tra quelle che si possono scegliere
  const lastCategory = precedent?.outcome === 'expense' && precedent.categorySelectable ? (categories.find((option) => option.value === precedent.categoryId) ?? null) : null;
  return (
    <>
      {data.items.length > 0 && data.items.length < data.total && (
        <p className="card-note">
          Qui ci sono {data.items.length} uscite su {data.total}: si scelgono solo quelle mostrate. Per averne di più insieme scegli quante per pagina in fondo
          all’elenco.
        </p>
      )}
      <ExpenseSelection items={items} categories={categories} expenseAction={expenseAction(labels)} notExpenseAction={notExpenseAction(labels)} group={{ lastCategory }}>
        {data.group.count === 0 ? (
          <EmptyState icon={<ExpenseIcon size={26} />} title="Gruppo finito">
            Tutte le uscite di questo gruppo hanno un esito. <Link href={EXPENSE_GROUPS_HREF}>Torna agli altri gruppi</Link>.
          </EmptyState>
        ) : data.items.length === 0 ? (
          <EmptyState icon={<ExpenseIcon size={26} />} title="Nessuna uscita trovata">
            Nessuna uscita di questo gruppo con i filtri scelti.
          </EmptyState>
        ) : (
          <DataTable caption="Uscite del gruppo" wrapClassName="ui-card-table" rows={data.items} columns={movementColumns} rowKey={(row) => row.transactionId} />
        )}
      </ExpenseSelection>
    </>
  );
}
