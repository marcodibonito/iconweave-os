import type { LeadResponse } from '@iconweave/contracts';
import { notFound, redirect } from 'next/navigation';
import { ActionForm, FormActions, SubmitButton } from '../../../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../../../components/ui';
import { WorkPage } from '../../../../../components/work-page';
import { apiGet } from '../../../../../lib/api-data';
import { isLeadOpen, leadTitle } from '../../../../../lib/crm-labels';
import { requireOwner } from '../../../../../lib/session';
import { ServiceUnavailable } from '../../../../service-unavailable';
import { updateLead } from '../../../actions';
import { LeadFields } from '../../../lead-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Modifica lead · Iconweave OS' };

export default async function EditLeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/crm/lead/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const result = await apiGet<LeadResponse>(`/leads/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const lead = result.data;
  // Un lead scartato o convertito non si modifica più: si torna alla scheda.
  if (!isLeadOpen(lead.status)) redirect(href);
  const title = leadTitle(lead);
  return (
    <WorkPage section="crm" header={<PageHeader eyebrow="Modifica lead" title={title} back={{ href, label: title }} />}>
      <Card>
        <ActionForm action={updateLead.bind(null, lead.id)} spec="leadUpdate" label={`Modifica ${title}`}>
          <p className="ui-form-note">I campi con * sono obbligatori. Lo stato si cambia dalla scheda del lead.</p>
          <LeadFields lead={lead} />
          <FormActions>
            <SubmitButton>Salva le modifiche</SubmitButton>
            <ButtonLink href={href}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
