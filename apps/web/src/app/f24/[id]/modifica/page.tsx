import { EDITABLE_TAX_PAYMENT_STATUSES, type TaxPaymentDetailResponse } from '@iconweave/contracts';
import { notFound, redirect } from 'next/navigation';
import { ActionForm, FormActions, SubmitButton } from '../../../../components/form';
import { ButtonLink, Card, Notice, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { taxPaymentGaps, taxPaymentMissingText } from '../../../../lib/accounting-labels';
import { apiGet } from '../../../../lib/api-data';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { updateTaxPayment } from '../../actions';
import { TaxPaymentFields } from '../../tax-payment-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Modifica F24 · Iconweave OS' };

export default async function EditTaxPaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/f24/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const result = await apiGet<TaxPaymentDetailResponse>(`/tax-payments/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const taxPayment = result.data;
  // Pagato o annullato: non si modifica più (lo rifiuterebbe l'API).
  if (!EDITABLE_TAX_PAYMENT_STATUSES.includes(taxPayment.status)) redirect(href);
  const draft = taxPayment.status === 'draft';
  const gaps = taxPaymentGaps(taxPayment);
  return (
    <WorkPage section="f24" header={<PageHeader eyebrow="Modifica F24" title={taxPayment.title} back={{ href, label: taxPayment.title }} />}>
      {draft && taxPayment.source === 'email' && (
        <Notice tone="info">
          Bozza arrivata per email: controlla ogni dato sul PDF originale.{' '}
          {gaps.length > 0
            ? `Non letto con certezza dal PDF, ${taxPaymentMissingText(gaps)}: completa i campi vuoti per poter confermare.`
            : 'Importo e scadenza sono stati letti dal PDF: verificali prima di confermare.'}
        </Notice>
      )}
      <Card>
        <ActionForm
          action={updateTaxPayment.bind(null, taxPayment.id, draft)}
          spec={draft ? 'taxPaymentDraftUpdate' : 'taxPaymentUpdate'}
          label={`Modifica ${taxPayment.title}`}
        >
          <p className="ui-form-note">
            {draft
              ? 'I campi con * sono obbligatori. Una bozza non entra nello scadenzario: ci entra quando la confermi dalla sua scheda.'
              : 'I campi con * sono obbligatori. Se cambi la scadenza del versamento, la scadenza nello scadenzario si sposta.'}
          </p>
          <TaxPaymentFields taxPayment={taxPayment} defaultYear={String(taxPayment.referenceYear)} />
          <FormActions>
            <SubmitButton>Salva le modifiche</SubmitButton>
            <ButtonLink href={href}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
