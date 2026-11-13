import type { OpportunityDetailResponse } from '@iconweave/contracts';
import { notFound, redirect } from 'next/navigation';
import { ActionForm, FormActions, SubmitButton } from '../../../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../../../components/ui';
import { WorkPage } from '../../../../../components/work-page';
import { apiGet } from '../../../../../lib/api-data';
import { isOpportunityOpen } from '../../../../../lib/crm-labels';
import { salesAgentChoices, supplierNames } from '../../../../../lib/lookups';
import { requireOwner } from '../../../../../lib/session';
import { ServiceUnavailable } from '../../../../service-unavailable';
import { updateOpportunity } from '../../../actions';
import { OpportunityFields } from '../../../opportunity-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Modifica trattativa · Iconweave OS' };

export default async function EditOpportunityPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/crm/trattative/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const [result, agents] = await Promise.all([apiGet<OpportunityDetailResponse>(`/opportunities/${encodeURIComponent(id)}`), salesAgentChoices()]);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const opportunity = result.data;
  if (!isOpportunityOpen(opportunity.stage)) redirect(href);
  // Agente collegato ma non più attivo: resta tra le scelte, così il modulo non lo toglie senza volerlo.
  const current = opportunity.salesAgentId;
  if (current && !agents.options.some((option) => option.value === current)) {
    const name = (await supplierNames([current])).get(current) ?? 'Agente attuale';
    agents.options.unshift({ value: current, label: `${name} (non attivo)` });
  }
  return (
    <WorkPage section="crm" header={<PageHeader eyebrow="Modifica trattativa" title={opportunity.title} back={{ href, label: opportunity.title }} />}>
      <Card>
        <ActionForm action={updateOpportunity.bind(null, opportunity.id)} spec="opportunityUpdate" label={`Modifica ${opportunity.title}`}>
          <p className="ui-form-note">Cliente e fase non si cambiano da qui. Un campo svuotato viene cancellato.</p>
          <div className="ui-form-grid">
            <OpportunityFields opportunity={opportunity} agents={agents} />
          </div>
          <FormActions>
            <SubmitButton>Salva le modifiche</SubmitButton>
            <ButtonLink href={href}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
