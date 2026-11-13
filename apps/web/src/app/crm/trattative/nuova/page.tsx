import { ActionForm, FormActions, SelectField, SubmitButton } from '../../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import type { SearchParams } from '../../../../lib/list-params';
import { salesAgentChoices, usableClientChoices } from '../../../../lib/lookups';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { createOpportunity } from '../../actions';
import { OpportunityFields } from '../../opportunity-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuova trattativa · Iconweave OS' };

export default async function NewOpportunityPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref="/crm/trattative/nuova" />;
  const preset = (await searchParams).cliente;
  const [clients, agents] = await Promise.all([usableClientChoices(), salesAgentChoices()]);
  if (clients.unreachable) return <ServiceUnavailable retryHref="/crm/trattative/nuova" />;
  const clientId = typeof preset === 'string' && clients.options.some((option) => option.value === preset) ? preset : undefined;
  const back = clientId ? { href: `/clienti/${encodeURIComponent(clientId)}`, label: 'Cliente' } : { href: '/crm/trattative', label: 'Trattative' };
  return (
    <WorkPage section="crm" header={<PageHeader eyebrow="CRM" title="Nuova trattativa" back={back} />}>
      <Card>
        <ActionForm action={createOpportunity} spec="opportunityCreate" label="Nuova trattativa">
          <p className="ui-form-note">I campi con * sono obbligatori. Le offerte si aggiungono dalla scheda della trattativa.</p>
          <div className="ui-form-grid">
            <SelectField
              name="clientId"
              label="Cliente"
              required
              wide
              placeholder="Scegli il cliente"
              defaultValue={clientId}
              options={clients.options}
              hint={
                clients.options.length === 0
                  ? 'Nessun cliente attivo o potenziale: inseriscine uno da Clienti.'
                  : clients.truncated
                    ? 'Mostrati i primi 100 clienti attivi e i primi 100 potenziali.'
                    : undefined
              }
            />
            <OpportunityFields agents={agents} />
          </div>
          <FormActions>
            <SubmitButton>Apri la trattativa</SubmitButton>
            <ButtonLink href={back.href}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
