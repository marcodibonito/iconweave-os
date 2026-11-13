import {
  type CommissionResponse,
  type CommissionReviewResponse,
  COMMISSION_ANOMALY_CODES,
  type ListResponse,
  MAX_LIMIT,
} from '@iconweave/contracts';
import Link from 'next/link';
import { CommissionRowsTable, CommissionTabs } from '../../../components/commissions';
import { CheckIcon } from '../../../components/icons';
import { MissingPill } from '../../../components/invoices';
import { Card, type Column, DataTable, EmptyState, Notice, PageHeader, Pagination, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { type ApiRead, apiGet } from '../../../lib/api-data';
import { ANOMALY, REVIEW_STATUS } from '../../../lib/commission-labels';
import { contractLabels, invoiceLabels } from '../../../lib/commission-lookups';
import { formatAmount, formatDate, formatDateTime } from '../../../lib/format';
import { listHref, pageSummary, PAGE_SIZE, readListParams, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Provvigioni da esaminare · Iconweave OS' };

const BASE = '/provvigioni/da-esaminare';
/** Esami già chiusi mostrati come storia recente. */
const CLOSED_SHOWN = 10;

export default async function AttentionPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams);
  params.q = '';
  const [open, anomalies, reversed, noEffect] = await Promise.all([
    apiGet<ListResponse<CommissionReviewResponse>>(`/commission-reviews?status=open&limit=${MAX_LIMIT}`),
    apiGet<ListResponse<CommissionResponse>>(`/commissions/anomalies?limit=${PAGE_SIZE}&offset=${(params.page - 1) * PAGE_SIZE}`),
    apiGet<ListResponse<CommissionReviewResponse>>(`/commission-reviews?status=reversed&limit=${CLOSED_SHOWN}`),
    apiGet<ListResponse<CommissionReviewResponse>>(`/commission-reviews?status=no_effect&limit=${CLOSED_SHOWN}`),
  ]);
  const down = (read: ApiRead<unknown>) => read.kind === 'unreachable' || read.kind === 'not-found';
  if ([open, anomalies, reversed, noEffect].some(down)) return <ServiceUnavailable retryHref={BASE} />;
  const attention = (open.kind === 'ok' ? open.data.total : 0) + (anomalies.kind === 'ok' ? anomalies.data.total : 0);
  // storia recente: i chiusi delle due specie, i più recenti prima (istanti ISO: l'ordine del testo è quello del tempo)
  const closedItems = [...(reversed.kind === 'ok' ? reversed.data.items : []), ...(noEffect.kind === 'ok' ? noEffect.data.items : [])]
    .sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? '') || a.id.localeCompare(b.id))
    .slice(0, CLOSED_SHOWN);

  return (
    <WorkPage
      section="provvigioni"
      header={<PageHeader eyebrow="Provvigioni" title="Da esaminare" meta={<CommissionTabs active="esaminare" attention={attention} />} />}
    >
      <Card title="Note di credito da esaminare">
        <p className="card-note">
          Il ricalcolo apre un esame per ogni nota di credito emessa a un cliente con provvigioni maturate. Nessuno storno è
          automatico: chiudi tu l&apos;esame, stornando in tutto o in parte una o più righe, oppure «senza effetto» con il motivo.
        </p>
        {open.kind === 'error' ? (
          <Notice tone="error">{open.message}</Notice>
        ) : open.kind === 'ok' && open.data.items.length === 0 ? (
          <EmptyState icon={<CheckIcon size={26} />} title="Nessuna nota di credito da esaminare" />
        ) : open.kind === 'ok' ? (
          <>
            <ReviewsTable reviews={open.data.items} caption="Note di credito da esaminare" />
            {open.data.total > open.data.items.length && (
              <p className="card-note">Mostrati i primi {open.data.items.length} di {open.data.total}: chiudi questi per vedere gli altri.</p>
            )}
          </>
        ) : null}
      </Card>

      <Card title="Righe con un'anomalia">
        <p className="card-note">
          Un&apos;anomalia dice che il fatto che ha generato la riga non vale più o è cambiato. La riga resta com&apos;è: controlla
          l&apos;origine prima di pagare e, se la provvigione non è più dovuta, stornala dall&apos;esame di una nota di credito.
          Quando il fatto torna a posto, l&apos;anomalia sparisce al ricalcolo.
        </p>
        <ul className="cm-notices">
          {COMMISSION_ANOMALY_CODES.map((code) => (
            <li key={code}>
              <Pill tone="orange">{ANOMALY[code].label}</Pill> {ANOMALY[code].meaning}
            </li>
          ))}
        </ul>
        {anomalies.kind === 'error' ? (
          <Notice tone="error">{anomalies.message}</Notice>
        ) : anomalies.kind === 'ok' && anomalies.data.items.length === 0 ? (
          <EmptyState icon={<CheckIcon size={26} />} title="Nessuna riga con un'anomalia" />
        ) : anomalies.kind === 'ok' ? (
          <AnomalyRows data={anomalies.data} page={params.page} params={params} />
        ) : null}
      </Card>

      {closedItems.length > 0 && (
        <Card title="Esami chiusi di recente">
          <ReviewsTable reviews={closedItems} caption="Esami chiusi di recente" closed />
        </Card>
      )}
    </WorkPage>
  );
}

function ReviewsTable({ reviews, caption, closed = false }: { reviews: readonly CommissionReviewResponse[]; caption: string; closed?: boolean }) {
  const columns: ReadonlyArray<Column<CommissionReviewResponse>> = [
    {
      header: 'Nota di credito',
      primary: true,
      cell: (review) => (
        <span className="ui-cell-stack">
          <Link href={`/provvigioni/esami/${encodeURIComponent(review.id)}`} className="ui-row-link">
            Nota di credito {review.creditNote.number}
          </Link>
          <span className="inv-tags">
            <Pill tone={REVIEW_STATUS[review.status].tone}>{REVIEW_STATUS[review.status].label}</Pill>
            <MissingPill since={review.creditNote.missingSince} />
          </span>
        </span>
      ),
    },
    { header: 'Cliente', cell: (review) => <Link href={`/clienti/${encodeURIComponent(review.clientId)}`}>{review.clientName}</Link> },
    { header: 'Data', cell: (review) => formatDate(review.creditNote.issueDate) },
    { header: 'Imponibile', numeric: true, cell: (review) => formatAmount(review.creditNote.netAmount, review.creditNote.currency) },
    { header: closed ? 'Chiuso il' : 'Aperto il', cell: (review) => formatDateTime(closed ? review.closedAt : review.openedAt) },
  ];
  return <DataTable caption={caption} rows={reviews} columns={columns} rowKey={(review) => review.id} />;
}

async function AnomalyRows({
  data,
  page,
  params,
}: {
  data: ListResponse<CommissionResponse>;
  page: number;
  params: ReturnType<typeof readListParams>;
}) {
  const [invoices, contracts] = await Promise.all([
    invoiceLabels(data.items.map((row) => row.invoiceId)),
    contractLabels(data.items.map((row) => (row.invoiceId === null ? row.contractId : null))),
  ]);
  const summary = pageSummary(data.total, page, data.items.length);
  return (
    <>
      <CommissionRowsTable rows={data.items} caption="Righe con un'anomalia" names={{ invoices, contracts }} />
      <Pagination
        {...summary}
        prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
        nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
      />
    </>
  );
}
