import type { CommissionResponse, CommissionReviewDetailResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CommissionRowsTable } from '../../../../components/commissions';
import { MissingPill } from '../../../../components/invoices';
import { Card, DataList, Notice, PageHeader, Pill } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { commissionOutcome, isPositive, REVIEW_STATUS } from '../../../../lib/commission-labels';
import { contractLabels, invoiceLabels } from '../../../../lib/commission-lookups';
import { formatAmount, formatDate, formatDateTime } from '../../../../lib/format';
import type { SearchParams } from '../../../../lib/list-params';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { closeReview } from '../../actions';
import type { PickRow } from '../../pick-rows';
import { ReviewCloseForm } from './review-close-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Esame della nota di credito · Iconweave OS' };

export default async function ReviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/provvigioni/esami/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<CommissionReviewDetailResponse>(`/commission-reviews/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const review = result.data;
  const note = review.creditNote;
  const status = REVIEW_STATUS[review.status];
  const outcome = commissionOutcome((await searchParams).esito);
  const related = [...review.reversibleCommissions, ...review.reversals];
  const [invoices, contracts] = await Promise.all([
    invoiceLabels(related.map((row) => row.invoiceId)),
    contractLabels(related.map((row) => (row.invoiceId === null ? row.contractId : null))),
  ]);
  const originOf = (row: CommissionResponse): string =>
    row.invoiceId !== null
      ? (invoices.get(row.invoiceId) ?? 'Fattura')
      : row.contractId !== null
        ? `Contratto ${contracts.get(row.contractId) ?? ''}`.trim()
        : 'Origine non disponibile';
  const rows: PickRow[] = review.reversibleCommissions.map((row) => ({
    id: row.id,
    title: `${row.supplierName} · maturato del ${formatDate(row.accruedOn)}`,
    detail: `${originOf(row)} · ${formatAmount(row.amount, row.currency)}${isPositive(row.paidAmount) ? `, pagati ${formatAmount(row.paidAmount, row.currency)}` : ''}`,
    max: row.reversible,
    maxLabel: 'stornabile',
    currency: row.currency,
  }));
  const creditNoteText = `nota di credito ${note.number} del ${formatDate(note.issueDate)}`;

  return (
    <WorkPage
      section="provvigioni"
      header={
        <PageHeader
          eyebrow={`Esame di una nota di credito · ${review.clientName}`}
          title={`Nota di credito ${note.number}`}
          back={{ href: '/provvigioni/da-esaminare', label: 'Da esaminare' }}
          meta={
            <>
              <Pill tone={status.tone}>{status.label}</Pill>
              <Link href={`/clienti/${encodeURIComponent(review.clientId)}`}>{review.clientName}</Link>
            </>
          }
        />
      }
    >
      {outcome && <Notice>{outcome}</Notice>}
      <div className="grid">
        <Card title="Nota di credito" className="span-5">
          <DataList
            items={[
              {
                label: 'Documento',
                value: (
                  <span className="inv-tags">
                    <Link href={`/fatture/${encodeURIComponent(note.id)}`}>Nota di credito {note.number}</Link>
                    <MissingPill since={note.missingSince} />
                  </span>
                ),
              },
              { label: 'Cliente', value: <Link href={`/clienti/${encodeURIComponent(review.clientId)}`}>{review.clientName}</Link> },
              { label: 'Emessa il', value: formatDate(note.issueDate, 'long') },
              { label: 'Imponibile', value: formatAmount(note.netAmount, note.currency) },
              { label: 'Totale', value: formatAmount(note.totalAmount, note.currency) },
              { label: 'Esame aperto il', value: formatDateTime(review.openedAt) },
              { label: 'Chiuso il', value: review.closedAt ? formatDateTime(review.closedAt) : null },
              { label: review.status === 'no_effect' ? 'Motivo' : 'Nota', value: review.resolutionNote },
            ]}
          />
          <p className="card-note">
            Fatture in Cloud non dice sempre a quale fattura si riferisce una nota di credito: per questo il sistema non storna
            nulla da solo. Decidi tu se e quanto stornare.
          </p>
        </Card>

        <Card title={review.status === 'open' ? 'Decisione' : 'Storni decisi'} className="span-7">
          {review.status === 'open' ? (
            <ReviewCloseForm action={closeReview.bind(null, review.id)} rows={rows} currency={note.currency} creditNote={creditNoteText} />
          ) : review.reversals.length === 0 ? (
            <p className="card-note">Nessuno storno: l&apos;esame è stato chiuso senza effetto sulle provvigioni.</p>
          ) : (
            <CommissionRowsTable rows={review.reversals} caption="Storni decisi con questo esame" />
          )}
          {review.status === 'open' && rows.length > 0 && (
            <p className="card-note">
              Righe stornabili: maturato dello stesso cliente, con il fatto d&apos;origine non successivo alla nota, ancora da
              stornare. Si storna anche ciò che è già stato pagato: in quel caso l&apos;agente deve restituire la somma.
            </p>
          )}
        </Card>
      </div>
    </WorkPage>
  );
}
