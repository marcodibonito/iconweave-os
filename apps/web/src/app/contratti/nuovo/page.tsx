import { ActionForm, FormActions, SubmitButton } from '../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { activeClientChoices, proposalChoices } from '../../../lib/accounting-lookups';
import type { SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { createContract } from '../actions';
import { ContractFields } from '../contract-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuovo contratto · Iconweave OS' };

export default async function NewContractPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref="/contratti/nuovo" />;
  const cliente = (await searchParams).cliente;
  const clientId = typeof cliente === 'string' ? cliente : undefined;
  const clients = await activeClientChoices();
  // Le offerte si mostrano solo se il cliente è già scelto (dalla sua scheda) ed è tra quelli attivi.
  const known = clientId !== undefined && clients.options.some((option) => option.value === clientId);
  const proposals = known ? await proposalChoices(clientId) : undefined;
  const back = known ? { href: `/clienti/${encodeURIComponent(clientId)}`, label: 'Cliente' } : { href: '/contratti', label: 'Contratti' };
  return (
    <WorkPage section="contratti" header={<PageHeader eyebrow="Contratti" title="Nuovo contratto" back={back} />}>
      <Card>
        <ActionForm action={createContract} spec="contractCreate" label="Nuovo contratto">
          <p className="ui-form-note">
            I campi con * sono obbligatori. Il sistema non firma nulla: registra un contratto che hai già concordato o firmato.
          </p>
          <ContractFields mode="create" clients={clients} defaultClientId={known ? clientId : undefined} proposals={proposals} />
          <FormActions>
            <SubmitButton>Registra il contratto</SubmitButton>
            <ButtonLink href={back.href}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
