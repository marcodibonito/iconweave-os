import type { CommissionPaymentResponse, CommissionResponse, InvoiceResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CommissionStatePill } from '../../../../components/commissions';
import { Card, type Column, DataList, DataTable, Notice, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { commissionOutcome } from '../../../../lib/commission-labels';
import { formatAmount, formatDate, formatDateTime } from '../../../../lib/format';
import type { SearchParams } from '../../../../lib/list-params';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Pagamento di provvigioni · Iconweave OS' };

/** Righe lette una per una (scheda di ciascuna): oltre questo numero si mostrano solo identificativo e importo. */
const ROWS_READ = 50;

type Item = CommissionPaymentResponse['items'][number] & { row: CommissionResponse | null };

export default async function PaymentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/provvigioni/pagamenti/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<CommissionPaymentResponse>(`/commission-payments/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const payment = result.data;
  const [rows, invoice] = await Promise.all([
    Promise.all(
      payment.items.slice(0, ROWS_READ).map((item) => apiGet<CommissionResponse>(`/commissions/${encodeURIComponent(item.commissionId)}`)),
    ),
    payment.supplierInvoiceId ? apiGet<InvoiceResponse>(`/invoices/${encodeURIComponent(payment.supplierInvoiceId)}`) : Promise.resolve(null),
  ]);
  const items: Item[] = payment.items.map((item, index) => {
    const read = rows[index];
    return { ...item, row: read?.kind === 'ok' ? read.data : null };
  });
  const outcome = commissionOutcome((await searchParams).esito);

  const columns: ReadonlyArray<Column<Item>> = [
    {
      header: 'Riga',
      primary: true,
      cell: (item) => (
        <Link href={`/provvigioni/${encodeURIComponent(item.commissionId)}`} className="ui-row-link">
          {item.row ? `Maturato del ${formatDate(item.row.accruedOn)}` : 'Riga di maturato'}
        </Link>
      ),
    },
    { header: 'Stato oggi', cell: (item) => (item.row ? <CommissionStatePill row={item.row} /> : '—') },
    { header: 'Maturato', numeric: true, cell: (item) => (item.row ? formatAmount(item.row.amount, item.row.currency) : '—') },
    { header: 'Coperto', numeric: true, cell: (item) => formatAmount(item.amount, payment.currency) },
  ];

  return (
    <WorkPage
      section="provvigioni"
      header={
        <PageHeader
          eyebrow={`Pagamento di provvigioni · ${payment.supplierName}`}
          title={`${formatAmount(payment.amount, payment.currency)} del ${formatDate(payment.paidOn, 'long')}`}
          back={{ href: '/provvigioni/pagamenti', label: 'Pagamenti' }}
          meta={<Link href={`/fornitori/${encodeURIComponent(payment.supplierId)}`}>{payment.supplierName}</Link>}
        />
      }
    >
      {outcome && <Notice>{outcome}</Notice>}
      <div className="grid">
        <Card title="Pagamento" className="span-5">
          <DataList
            items={[
              { label: 'Agente', value: <Link href={`/fornitori/${encodeURIComponent(payment.supplierId)}`}>{payment.supplierName}</Link> },
              { label: 'Pagato il', value: formatDate(payment.paidOn, 'long') },
              { label: 'Importo', value: formatAmount(payment.amount, payment.currency) },
              { label: 'Prova', value: <span className="ui-break">{payment.proofRef}</span> },
              {
                label: 'Documento dell’agente',
                value: payment.supplierInvoiceId ? (
                  <Link href={`/fatture/${encodeURIComponent(payment.supplierInvoiceId)}`}>
                    {invoice?.kind === 'ok' ? `Fattura ${invoice.data.number}` : 'Fattura ricevuta'}
                  </Link>
                ) : null,
              },
              { label: 'Registrato il', value: formatDateTime(payment.confirmedAt) },
            ]}
          />
          <p className="card-note">
            Pagamento eseguito da te fuori dal sistema e registrato qui con la prova. Un pagamento registrato resta: non si annulla
            né si cancella dalla dashboard.
          </p>
        </Card>
        <Card title="Righe coperte" className="span-7">
          <DataTable caption="Righe coperte dal pagamento" rows={items} columns={columns} rowKey={(item) => item.commissionId} />
        </Card>
      </div>
    </WorkPage>
  );
}
