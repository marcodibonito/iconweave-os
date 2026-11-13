import { ActionForm, FormActions, SubmitButton } from '../../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { createLead } from '../../actions';
import { LeadFields } from '../../lead-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuovo lead · Iconweave OS' };

export default async function NewLeadPage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref="/crm/lead/nuovo" />;
  return (
    <WorkPage section="crm" header={<PageHeader eyebrow="CRM" title="Nuovo lead" back={{ href: '/crm', label: 'Lead' }} />}>
      <Card>
        <ActionForm action={createLead} spec="leadCreate" label="Nuovo lead">
          <p className="ui-form-note">I campi con * sono obbligatori.</p>
          <LeadFields />
          <FormActions>
            <SubmitButton>Salva il lead</SubmitButton>
            <ButtonLink href="/crm">Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
