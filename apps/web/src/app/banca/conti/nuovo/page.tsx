import { ActionForm, FormActions, SubmitButton } from '../../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { AccountFields } from '../../account-fields';
import { createBankAccount } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuovo conto · Iconweave OS' };

export default async function NewBankAccountPage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref="/banca/conti/nuovo" />;
  return (
    <WorkPage section="banca" header={<PageHeader eyebrow="Banca" title="Nuovo conto" back={{ href: '/banca', label: 'Banca' }} />}>
      <Card>
        <ActionForm action={createBankAccount} spec="bankAccountCreate" label="Nuovo conto">
          <p className="ui-form-note">I campi con * sono obbligatori. Per ora solo conti in euro.</p>
          <AccountFields />
          <FormActions>
            <SubmitButton>Salva</SubmitButton>
            <ButtonLink href="/banca">Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
