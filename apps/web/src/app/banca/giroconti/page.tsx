import type { BankAccountResponse, InternalTransferProposalListResponse, InternalTransferResponse, ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { FilterForm } from '../../../components/governance';
import { BankIcon } from '../../../components/icons';
import { TransferSelection } from '../../../components/internal-transfer-batch';
import { proposalColumns, transferColumns } from '../../../components/internal-transfers';
import { ButtonLink, Card, DataTable, EmptyState, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { accountLabel } from '../../../lib/bank-labels';
import { proposalFilters } from '../../../lib/bank-params';
import { batchPairs, TRANSFER_NOTE, TRANSFER_OUTCOMES } from '../../../lib/internal-transfer-labels';
import { apiListQuery, clearedHref, keepFields, LOOKUP_LIMIT, listPagination, type ListParams, readListParams, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { confirmInternalTransferBatch } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Giroconti · Iconweave OS' };

const BASE = '/banca/giroconti';
/** Giroconti confermati mostrati sotto le proposte: i più recenti; tutti nell'elenco a pagine. */
const RECENT = 10;

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

// Proposte di giroconto (elenco a pagine) e ultimi giroconti confermati. Ogni conferma è del proprietario.
export default async function InternalTransfersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  const filters = proposalFilters(raw);
  const params = readListParams(raw, filters);
  const { conto } = params.filters;
  const [proposals, recent, accounts] = await Promise.all([
    apiGet<InternalTransferProposalListResponse>(`/internal-transfers/proposals${apiListQuery(params, filters)}`),
    apiGet<ListResponse<InternalTransferResponse>>(`/internal-transfers?status=confirmed&limit=${RECENT}${conto ? `&accountId=${encodeURIComponent(conto)}` : ''}`),
    apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts?limit=${LOOKUP_LIMIT}`),
  ]);
  if (proposals.kind === 'unreachable' || proposals.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const accountList = accounts.kind === 'ok' ? accounts.data.items : [];
  const esito = first(raw.esito);
  const outcome = esito !== undefined && Object.hasOwn(TRANSFER_OUTCOMES, esito) ? TRANSFER_OUTCOMES[esito] : undefined;

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow="Banca"
          title="Giroconti"
          back={{ href: '/banca', label: 'Banca' }}
          meta={<span>Uscite e entrate tra i conti dell&apos;azienda, proposte dal codice e confermate da te.</span>}
          actions={
            <>
              <ButtonLink href="/banca/giroconti/elenco">Tutti i giroconti</ButtonLink>
              <ButtonLink href="/banca/riconciliazione">Riconciliazione</ButtonLink>
              <ButtonLink href="/banca/movimenti?giroconto=confirmed">Movimenti in giroconto</ButtonLink>
            </>
          }
        />
      }
    >
      {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      <Notice tone="info">{TRANSFER_NOTE}</Notice>
      <Card title="Proposte">
        <FilterForm
          action={BASE}
          label="Filtri delle proposte"
          active={Boolean(conto)}
          resetHref={clearedHref(BASE, params)}
          keep={keepFields(params, {})}
          fields={[
            {
              name: 'conto',
              label: 'Conto',
              value: conto ?? '',
              allLabel: 'Tutti i conti',
              options: accountList.map((account) => ({ value: account.id, label: accountLabel(account) })),
            },
          ]}
        />
        {proposals.kind === 'error' ? (
          <Notice tone="error">{proposals.message}</Notice>
        ) : (
          <ProposalBody data={proposals.data} params={params} />
        )}
      </Card>
      <Card title="Ultimi giroconti confermati">
        {recent.kind !== 'ok' ? (
          <Notice tone="error">I giroconti confermati non si leggono in questo momento.</Notice>
        ) : recent.data.items.length === 0 ? (
          <p className="ui-form-note">Nessun giroconto confermato.</p>
        ) : (
          <>
            <DataTable caption="Ultimi giroconti confermati" rows={recent.data.items} columns={transferColumns(true)} rowKey={(row) => row.id} />
            {recent.data.total > recent.data.items.length && (
              <p className="ui-form-note">
                Qui i {recent.data.items.length} più recenti di {recent.data.total}: tutti in <Link href="/banca/giroconti/elenco?stato=confirmed">Tutti i giroconti</Link>.
              </p>
            )}
          </>
        )}
      </Card>
    </WorkPage>
  );
}

function ProposalBody({ data, params }: { data: InternalTransferProposalListResponse; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  const pairs = batchPairs(data.items);
  const labels = Object.fromEntries(pairs.map((pair) => [pair.value, pair.label]));
  // la scelta resta montata anche quando l'elenco si svuota, così l'esito dell'ultima conferma si legge ancora
  return (
    <TransferSelection items={pairs} shown={data.items.length} confirmAction={confirmInternalTransferBatch.bind(null, labels)}>
      {data.items.length === 0 ? (
        <EmptyState icon={<BankIcon size={26} />} title="Nessuna proposta">
          Nessuna coppia di movimenti con lo stesso importo in euro su due conti diversi entro {data.maxDays} giorni. Le proposte compaiono dopo aver
          caricato gli estratti di entrambi i conti.
        </EmptyState>
      ) : (
        <>
          <p className="ui-form-note">
            Ordinate dalla più probabile: stessa data, un movimento della banca che nomina PayPal, un trasferimento dichiarato da PayPal. Distanza massima{' '}
            {data.maxDays} giorni (valore proposto).
          </p>
          {data.truncated && (
            <Notice tone="info">Ci sono molte coppie possibili: qui solo quelle tra i movimenti più recenti. Filtra per conto per vedere le altre.</Notice>
          )}
          <DataTable caption="Proposte di giroconto" rows={data.items} columns={proposalColumns(true)} rowKey={(row) => `${row.outgoing.transactionId}|${row.incoming.transactionId}`} />
        </>
      )}
      <Pagination {...summary} />
    </TransferSelection>
  );
}
