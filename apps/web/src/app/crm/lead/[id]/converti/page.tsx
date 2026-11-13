import type { LeadResponse } from '@iconweave/contracts';
import { notFound, redirect } from 'next/navigation';
import { Card, PageHeader } from '../../../../../components/ui';
import { WorkPage } from '../../../../../components/work-page';
import { apiGet } from '../../../../../lib/api-data';
import { isLeadOpen, leadTitle } from '../../../../../lib/crm-labels';
import { salesAgentChoices, usableClientChoices } from '../../../../../lib/lookups';
import { requireOwner } from '../../../../../lib/session';
import { ClientFields } from '../../../../clienti/client-fields';
import { ServiceUnavailable } from '../../../../service-unavailable';
import { convertLead } from '../../../actions';
import { OpportunityFields } from '../../../opportunity-fields';
import { ConvertForm } from './convert-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Conversione del lead · Iconweave OS' };

export default async function ConvertLeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/crm/lead/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${href}/converti`} />;
  const [result, clients, agents] = await Promise.all([
    apiGet<LeadResponse>(`/leads/${encodeURIComponent(id)}`),
    usableClientChoices(),
    salesAgentChoices(),
  ]);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={`${href}/converti`} />;
  const lead = result.data;
  if (!isLeadOpen(lead.status)) redirect(href);
  const title = leadTitle(lead);
  const clientsNote = clients.unreachable
    ? 'Elenco dei clienti non disponibile: servizio non raggiungibile.'
    : clients.options.length === 0
      ? 'Nessun cliente attivo o potenziale in archivio.'
      : clients.truncated
        ? 'Mostrati i primi 100 clienti attivi e i primi 100 potenziali.'
        : 'Clienti attivi e potenziali; i disattivati non si usano.';

  return (
    <WorkPage section="crm" header={<PageHeader eyebrow="Conversione del lead" title={title} back={{ href, label: title }} />}>
      <Card>
        <ConvertForm
          action={convertLead.bind(null, lead.id)}
          leadTitle={title}
          clients={clients.options}
          clientsNote={clientsNote}
          cancelHref={href}
          newClientFields={
            <ClientFields
              mode="create"
              prefix="client."
              defaultName={lead.companyName ?? lead.contactName ?? undefined}
              defaults={{ email: lead.email, phone: lead.phone, kind: lead.companyName ? 'company' : 'person' }}
            />
          }
          opportunityFields={<OpportunityFields prefix="opportunity." agents={agents} />}
        />
      </Card>
    </WorkPage>
  );
}
