import { ActionForm, FormActions, SubmitButton } from '../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { createClient } from '../actions';
import { ClientFields } from '../client-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuovo cliente · Iconweave OS' };

export default async function NewClientPage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref="/clienti/nuovo" />;
  return (
    <WorkPage section="clienti" header={<PageHeader eyebrow="Clienti" title="Nuovo cliente" back={{ href: '/clienti', label: 'Clienti' }} />}>
      <Card>
        <ActionForm action={createClient} spec="clientCreate" label="Nuovo cliente">
          <p className="ui-form-note">I campi con * sono obbligatori.</p>
          <ClientFields mode="create" />
          <FormActions>
            <SubmitButton>Salva il cliente</SubmitButton>
            <ButtonLink href="/clienti">Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
