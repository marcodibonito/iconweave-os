import { LEDGER_STATUSES, type LedgerEntryResponse, type ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { FilterForm, type FilterField, LedgerStatusPill, LevelPill, OperationName } from '../../../components/governance';
import { OverduePill, VerificationPill } from '../../../components/reconciliation';
import { NoteIcon } from '../../../components/icons';
import { Card, type Column, DataTable, EmptyState, Notice, Pagination } from '../../../components/ui';
import { type ApiRead, apiGet } from '../../../lib/api-data';
import { countLabel, formatDateTime } from '../../../lib/format';
import { getAgents } from '../../../lib/governance-data';
import { hasFilters, ledgerApiQuery, readLedgerParams } from '../../../lib/governance-params';
import { ATTENTION_STATUSES, LEDGER_STATUS, OPERATIONS } from '../../../lib/governance-labels';
import { listHref, type ListParams, pageSummary, type SearchParams } from '../../../lib/list-params';
import { isUncertain, MANUAL_CLOSE_BLOCK } from '../../../lib/reconciliation-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { SettingsFrame } from '../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Registro delle azioni · Iconweave OS' };

const BASE = '/impostazioni/registro';
/** Le azioni da chiarire si mostrano tutte in cima, fino al massimo che l'API dà in una pagina. */
const ATTENTION_LIMIT = 100;

export default async function LedgerPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readLedgerParams(await searchParams);
  const [result, agents, ...attention] = await Promise.all([
    apiGet<ListResponse<LedgerEntryResponse>>(`/ledger${ledgerApiQuery(params)}`),
    getAgents(),
    ...ATTENTION_STATUSES.map((status) => apiGet<ListResponse<LedgerEntryResponse>>(`/ledger?status=${status}&limit=${ATTENTION_LIMIT}&offset=0`)),
  ]);
  const down = (read: ApiRead<unknown>) => read.kind === 'unreachable' || read.kind === 'not-found';
  if (result.kind === 'unreachable' || result.kind === 'not-found' || down(agents) || attention.some(down)) {
    return <ServiceUnavailable retryHref={BASE} />;
  }
  const filtered = hasFilters(params);
  const agentKeys = agents.kind === 'ok' ? agents.data.items.map((agent) => agent.key) : [];
  const fields: FilterField[] = [
    { name: 'stato', label: 'Stato', allLabel: 'Tutti gli stati', value: params.filters.stato ?? '', options: LEDGER_STATUSES.map((s) => ({ value: s, label: LEDGER_STATUS[s].label })) },
    {
      name: 'agente',
      label: 'Agente',
      allLabel: 'Tutti gli agenti',
      value: params.filters.agente ?? '',
      options: [...new Set([...agentKeys, ...(params.filters.agente ? [params.filters.agente] : [])])].map((key) => ({ value: key, label: key })),
    },
    {
      name: 'operazione',
      label: 'Operazione',
      allLabel: 'Tutte le operazioni',
      value: params.filters.operazione ?? '',
      options: OPERATIONS.filter((o) => o.effect === 'effect').map((o) => ({ value: o.type, label: o.label })),
    },
  ];
  const attentionRows = attention.flatMap((read) => (read.kind === 'ok' ? read.data.items : []));
  const attentionTotal = attention.reduce((sum, read) => sum + (read.kind === 'ok' ? read.data.total : 0), 0);
  const attentionError = attention.find((read) => read.kind === 'error');

  return (
    <SettingsFrame
      tab="registro"
      title="Registro delle azioni"
      meta={result.kind === 'ok' ? <span>{countLabel(result.data.total, 'azione', 'azioni')}{filtered ? ' con i filtri scelti' : ''}</span> : undefined}
    >
      <Notice tone="info">
        Ogni effetto esterno passa da qui prima di partire, con una chiave che impedisce di ripeterlo. Le letture non lasciano
        righe nel registro: restano nell&apos;audit.
      </Notice>

      <Card title="Da chiarire" className="gov-attention" action={<span className="gov-count">{countLabel(attentionTotal, 'azione', 'azioni')}</span>}>
        <dl className="gov-explain">
          {ATTENTION_STATUSES.map((status) => (
            <div key={status}>
              <dt>
                <LedgerStatusPill status={status} />
              </dt>
              <dd>{LEDGER_STATUS[status].text}</dd>
            </div>
          ))}
        </dl>
        <p className="card-note">
          Nessun nuovo tentativo automatico parte su queste azioni. Apri ciascuna per chiedere la verifica presso il fornitore e, se
          questa non conclude, chiuderla a mano con la prova. Quelle incerte da oltre 24 ore sono segnate in rosso.
        </p>
        {attentionError?.kind === 'error' ? (
          <Notice tone="error">{attentionError.message}</Notice>
        ) : attentionRows.length === 0 ? (
          <p className="gov-empty">Nessuna azione con esito incerto o in riconciliazione.</p>
        ) : (
          <DataTable rows={attentionRows} columns={ATTENTION_COLUMNS} rowKey={(entry) => entry.id} caption="Azioni da chiarire" rowClassName={rowClass} />
        )}
      </Card>

      <Card title="Tutte le azioni">
        <div className="ui-toolbar">
          <FilterForm action={BASE} fields={fields} resetHref={BASE} active={filtered} label="Filtri del registro" />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <EmptyState icon={<NoteIcon size={26} />} title={filtered ? 'Nessuna azione con questi filtri' : 'Nessuna azione registrata'}>
            {filtered ? 'Prova a togliere qualche filtro.' : 'Le azioni compariranno quando un servizio esterno sarà collegato e un agente avrà il permesso.'}
          </EmptyState>
        ) : (
          <LedgerTable data={result.data} params={params} />
        )}
      </Card>
    </SettingsFrame>
  );
}

const COLUMNS: ReadonlyArray<Column<LedgerEntryResponse>> = [
  {
    header: 'Azione',
    primary: true,
    cell: (entry) => (
      <span className="gov-when">
        <Link href={`${BASE}/${entry.id}`}>{formatDateTime(entry.createdAt)}</Link>
        <span className="gov-when-kind">Agente {entry.agentKey}</span>
      </span>
    ),
  },
  {
    header: 'Stato',
    cell: (entry) => (
      <span className="gov-status-cell">
        <LedgerStatusPill status={entry.status} />
        <OverduePill reconciliation={entry.reconciliation} />
        {entry.reconciliation.manual !== null && <span className="gov-when-kind">Chiusa a mano</span>}
      </span>
    ),
  },
  { header: 'Operazione', cell: (entry) => <OperationName type={entry.operationType} /> },
  { header: 'Livello', cell: (entry) => <LevelPill level={entry.riskLevel} /> },
  { header: 'Tentativi', numeric: true, cell: (entry) => String(entry.attemptCount) },
  { header: 'Ultimo errore', cell: (entry) => entry.lastError ?? '—' },
];

/** Le azioni da chiarire: da quando, ultima verifica, che cosa si può fare adesso. */
const ATTENTION_COLUMNS: ReadonlyArray<Column<LedgerEntryResponse>> = [
  ...COLUMNS.slice(0, 3),
  { header: 'Incerta dal', cell: (entry) => (entry.reconciliation.uncertainSince ? formatDateTime(entry.reconciliation.uncertainSince) : '—') },
  {
    header: 'Ultima verifica',
    cell: (entry) => (entry.reconciliation.lastVerification ? <VerificationPill reconciliation={entry.reconciliation} /> : 'Nessuna'),
  },
  {
    header: 'Che cosa puoi fare',
    cell: (entry) =>
      entry.reconciliation.manualCloseAllowed
        ? 'Chiuderla a mano con la prova'
        : entry.reconciliation.verificationAllowed
          ? 'Chiedere la verifica presso il fornitore'
          : entry.reconciliation.manualCloseBlockedBy
            ? MANUAL_CLOSE_BLOCK[entry.reconciliation.manualCloseBlockedBy]
            : '—',
  },
];

const rowClass = (entry: LedgerEntryResponse): string | undefined =>
  isUncertain(entry.status) ? (entry.reconciliation.overdue ? 'gov-row-overdue' : 'gov-row-uncertain') : undefined;

function LedgerTable({ data, params }: { data: ListResponse<LedgerEntryResponse>; params: ListParams }) {
  const summary = pageSummary(data.total, params.page, data.items.length);
  return (
    <>
      <DataTable rows={data.items} columns={COLUMNS} rowKey={(entry) => entry.id} caption="Azioni del registro, dalla più recente" rowClassName={rowClass} />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
    </>
  );
}
