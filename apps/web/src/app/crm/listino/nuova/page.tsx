import { ActionForm, FormActions, SubmitButton } from '../../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { CATALOG_BASE, CATALOG_NOTE } from '../../../../lib/service-catalog-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { createServiceItem } from '../actions';
import { ServiceItemFields } from '../service-item-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuova voce del listino · Iconweave OS' };

export default async function NewServiceItemPage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${CATALOG_BASE}/nuova`} />;
  return (
    <WorkPage section="crm" header={<PageHeader eyebrow="CRM · Listino" title="Nuova voce" back={{ href: CATALOG_BASE, label: 'Listino' }} />}>
      <Card>
        <ActionForm action={createServiceItem} spec="serviceItemCreate" label="Nuova voce del listino">
          <p className="ui-form-note">I campi con * sono obbligatori. {CATALOG_NOTE}</p>
          <ServiceItemFields />
          <FormActions>
            <SubmitButton>Salva la voce</SubmitButton>
            <ButtonLink href={CATALOG_BASE}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
