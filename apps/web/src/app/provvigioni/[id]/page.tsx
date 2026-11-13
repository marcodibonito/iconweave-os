import type { CommissionAgreementDetailResponse, CommissionDetailResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AnomalyPill, CommissionRowsTable, CommissionStatePill, Residual, SignedAmount } from '../../../components/commissions';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton } from '../../../components/form';
import { MissingPill } from '../../../components/invoices';
import { ButtonLink, Card, type Column, DataList, DataTable, Notice, PageHeader, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { CONTRACT_STATUS } from '../../../lib/accounting-labels';
import { ANOMALY, canDeclarePayable, COMMISSION_BASE, COMMISSION_SCOPE, isPositive, measureText } from '../../../lib/commission-labels';
import { formatAmount, formatDate, formatDateTime, formatOptionalAmount } from '../../../lib/format';
import { installmentLabel, paymentStatusLabel } from '../../../lib/invoice-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { declarePayable } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Provvigione · Iconweave OS' };

type Payment = CommissionDetailResponse['payments'][number];

export default async function CommissionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/provvigioni/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<CommissionDetailResponse>(`/commissions/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const row = result.data;
  const agreement = await apiGet<CommissionAgreementDetailResponse>(`/commission-agreements/${encodeURIComponent(row.agreementId)}`);
  const reversal = row.kind === 'reversal';
  const { invoice, installment, contract } = row.origin;

  return (
    <WorkPage
      section="provvigioni"
      header={
        <PageHeader
          eyebrow={`Provvigione · ${row.supplierName}`}
          title={`${reversal ? 'Storno' : 'Maturato'} del ${formatDate(row.accruedOn, 'long')}`}
          back={{ href: '/provvigioni', label: 'Provvigioni' }}
          meta={
            <>
              <CommissionStatePill row={row} />
              <AnomalyPill anomaly={row.anomaly} />
              <Link href={`/fornitori/${encodeURIComponent(row.supplierId)}`}>{row.supplierName}</Link>
            </>
          }
        />
      }
    >
      {row.anomaly && (
        <Notice tone="info">
          <strong>{ANOMALY[row.anomaly.code].label}</strong> (dal {formatDateTime(row.anomaly.since)}): {ANOMALY[row.anomaly.code].meaning} Il
          sistema non storna nulla da solo: se la provvigione non è più dovuta, la storni dall&apos;esame di una nota di credito.
        </Notice>
      )}
      <div className="grid">
        <Card title="Importi" className="span-5">
          <DataList
            items={[
              ...(reversal ? [] : [{ label: 'Base', value: formatAmount(row.baseAmount, row.currency) }]),
              { label: 'Importo', value: <SignedAmount amount={row.amount} currency={row.currency} /> },
              ...(reversal
                ? []
                : [
                    { label: 'Stornato', value: formatAmount(row.reversedAmount, row.currency) },
                    { label: 'Pagato', value: formatAmount(row.paidAmount, row.currency) },
                    { label: 'Residuo', value: <Residual amount={row.residual} currency={row.currency} /> },
                    { label: 'Ancora stornabile', value: formatAmount(row.reversible, row.currency) },
                  ]),
              { label: 'Maturata il', value: formatDate(row.accruedOn, 'long') },
              {
                label: 'Liquidabile dichiarata',
                value: row.payableDeclaredAt ? `Da te, il ${formatDateTime(row.payableDeclaredAt)}` : null,
              },
            ]}
          />
          {reversal && row.reversesId && (
            <p className="card-note">
              Storno della <Link href={`/provvigioni/${encodeURIComponent(row.reversesId)}`}>riga di maturato</Link>
              {row.creditNoteReviewId && (
                <>
                  , deciso con l&apos;<Link href={`/provvigioni/esami/${encodeURIComponent(row.creditNoteReviewId)}`}>esame della nota di credito</Link>
                </>
              )}
              .
            </p>
          )}
          {canDeclarePayable(row) && (
            <div className="ui-close-actions">
              <p className="card-note">
                Maturata sul valore del contratto: non diventa liquidabile da sola. Quando è dovuta all&apos;agente, dichiarala
                liquidabile tu; il sistema registra chi e quando.
              </p>
              <div className="ui-button-row">
                <DialogButton
                  label="Dichiara liquidabile"
                  variant="primary"
                  title="Dichiari liquidabile la provvigione?"
                  description={`${formatAmount(row.residual, row.currency)} a ${row.supplierName}. Dopo, la riga si può coprire con un pagamento registrato. L'operazione non si annulla dalla dashboard.`}
                >
                  <ActionForm action={declarePayable.bind(null, row.id)} label="Dichiara liquidabile">
                    <FormActions>
                      <SubmitButton pendingLabel="Attendi…">Dichiara liquidabile</SubmitButton>
                      <DialogCancel />
                    </FormActions>
                  </ActionForm>
                </DialogButton>
              </div>
            </div>
          )}
          {row.state === 'payable' && isPositive(row.residual) && (
            <div className="ui-button-row">
              <ButtonLink href={`/provvigioni/pagamenti/nuovo?agente=${encodeURIComponent(row.supplierId)}&valuta=${encodeURIComponent(row.currency)}`} size="sm">
                Registra un pagamento
              </ButtonLink>
            </div>
          )}
        </Card>

        <Card title="Origine" className="span-7">
          {invoice ? (
            <DataList
              items={[
                {
                  label: invoice.documentType === 'credit_note' ? 'Nota di credito' : 'Fattura',
                  value: (
                    <span className="inv-tags">
                      <Link href={`/fatture/${encodeURIComponent(invoice.id)}`}>{invoice.number}</Link>
                      <MissingPill since={invoice.missingSince} />
                    </span>
                  ),
                },
                { label: 'Emessa il', value: formatDate(invoice.issueDate, 'long') },
                { label: 'Imponibile', value: formatAmount(invoice.netAmount, invoice.currency) },
                { label: 'Totale', value: formatAmount(invoice.totalAmount, invoice.currency) },
                {
                  label: 'Stato',
                  value: (
                    <Pill tone={paymentStatusLabel('issued', invoice.documentType, invoice.paymentStatus).tone}>
                      {paymentStatusLabel('issued', invoice.documentType, invoice.paymentStatus).label}
                    </Pill>
                  ),
                },
                ...(installment
                  ? [
                      {
                        label: 'Rata incassata',
                        value: (
                          <span className="inv-tags">
                            {formatAmount(installment.amount, invoice.currency)}
                            {installment.paidOn ? ` il ${formatDate(installment.paidOn)}` : ''}
                            <Pill tone={installmentLabel(installment, 'issued').tone}>{installmentLabel(installment, 'issued').label}</Pill>
                          </span>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          ) : contract ? (
            <DataList
              items={[
                { label: 'Contratto', value: <Link href={`/contratti/${encodeURIComponent(contract.id)}`}>{`${contract.code} — ${contract.title}`}</Link> },
                {
                  label: 'Stato',
                  value:
                    contract.status in CONTRACT_STATUS ? (
                      <Pill tone={CONTRACT_STATUS[contract.status as keyof typeof CONTRACT_STATUS].tone}>
                        {CONTRACT_STATUS[contract.status as keyof typeof CONTRACT_STATUS].label}
                      </Pill>
                    ) : (
                      contract.status
                    ),
                },
                { label: 'Firmato il', value: formatDate(contract.signedOn, 'long') },
                { label: 'Valore', value: formatOptionalAmount(contract.totalAmount, row.currency) },
              ]}
            />
          ) : (
            <p className="card-note">Origine non disponibile.</p>
          )}
          <h3 className="ui-step-title">Accordo</h3>
          {agreement.kind === 'ok' ? (
            <DataList
              items={[
                {
                  label: 'Accordo',
                  value: (
                    <Link href={`/provvigioni/accordi/${encodeURIComponent(agreement.data.id)}`}>
                      {COMMISSION_SCOPE[agreement.data.scope].label} · {measureText(agreement.data)}
                    </Link>
                  ),
                },
                { label: 'Maturazione', value: COMMISSION_BASE[agreement.data.base].label },
              ]}
            />
          ) : (
            <p className="card-note">
              <Link href={`/provvigioni/accordi/${encodeURIComponent(row.agreementId)}`}>Apri l&apos;accordo</Link>
            </p>
          )}
          {agreement.kind === 'ok' && <p className="card-note">{COMMISSION_BASE[agreement.data.base].rule}</p>}
        </Card>

        {!reversal && (
          <Card title="Storni" className="span-6">
            {row.reversals.length === 0 ? (
              <p className="card-note">Nessuno storno. Uno storno lo decidi tu, dall&apos;esame di una nota di credito dello stesso cliente.</p>
            ) : (
              <CommissionRowsTable rows={row.reversals} caption="Storni della riga" showAgent={false} />
            )}
          </Card>
        )}
        {!reversal && (
          <Card title="Pagamenti registrati" className="span-6">
            <Payments payments={row.payments} currency={row.currency} />
          </Card>
        )}
      </div>
    </WorkPage>
  );
}

function Payments({ payments, currency }: { payments: readonly Payment[]; currency: string }) {
  if (payments.length === 0) return <p className="card-note">Nessun pagamento registrato su questa riga.</p>;
  const columns: ReadonlyArray<Column<Payment>> = [
    {
      header: 'Pagamento',
      primary: true,
      cell: (payment) => (
        <Link href={`/provvigioni/pagamenti/${encodeURIComponent(payment.paymentId)}`} className="ui-row-link">
          {formatDate(payment.paidOn)}
        </Link>
      ),
    },
    { header: 'Prova', cell: (payment) => <span className="ui-break">{payment.proofRef}</span> },
    { header: 'Coperto', numeric: true, cell: (payment) => formatAmount(payment.amount, currency) },
  ];
  return <DataTable caption="Pagamenti che coprono la riga" rows={payments} columns={columns} rowKey={(payment) => payment.paymentId} />;
}
