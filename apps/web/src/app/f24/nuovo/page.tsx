import { ActionForm, FormActions, SubmitButton } from '../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { zonedParts } from '../../../lib/calendar';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { createTaxPayment } from '../actions';
import { TaxPaymentFields } from '../tax-payment-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuovo F24 · Iconweave OS' };

export default async function NewTaxPaymentPage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref="/f24/nuovo" />;
  return (
    <WorkPage section="f24" header={<PageHeader eyebrow="F24" title="Nuovo F24" back={{ href: '/f24', label: 'F24' }} />}>
      <Card>
        <ActionForm action={createTaxPayment} spec="taxPaymentCreate" label="Nuovo F24">
          <p className="ui-form-note">
            I campi con * sono obbligatori. L&apos;F24 nasce da pagare e la sua scadenza entra nello scadenzario; il pagamento lo esegui tu e poi
            lo registri con la quietanza.
          </p>
          <TaxPaymentFields defaultYear={String(zonedParts(new Date()).year)} />
          <FormActions>
            <SubmitButton>Registra l&apos;F24</SubmitButton>
            <ButtonLink href="/f24">Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
