import { ActionForm, FormActions, SubmitButton } from '../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import type { SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { createSupplier } from '../actions';
import { SupplierFields } from '../supplier-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuovo fornitore · Iconweave OS' };

export default async function NewSupplierPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref="/fornitori/nuovo" />;
  const agent = (await searchParams).tipo === 'agente';
  return (
    <WorkPage
      section="fornitori"
      header={<PageHeader eyebrow="Fornitori" title={agent ? 'Nuovo agente di vendita' : 'Nuovo fornitore'} back={{ href: '/fornitori', label: 'Fornitori' }} />}
    >
      <Card>
        <ActionForm action={createSupplier} spec="supplierCreate" label="Nuovo fornitore">
          <p className="ui-form-note">I campi con * sono obbligatori.</p>
          <SupplierFields defaultKind={agent ? 'sales_agent' : 'supplier'} />
          <FormActions>
            <SubmitButton>Salva</SubmitButton>
            <ButtonLink href="/fornitori">Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
