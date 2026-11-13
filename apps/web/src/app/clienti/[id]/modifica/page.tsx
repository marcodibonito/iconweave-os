import type { ClientDetailResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { ActionForm, FormActions, SubmitButton } from '../../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { updateClient } from '../../actions';
import { ClientFields } from '../../client-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Modifica cliente · Iconweave OS' };

export default async function EditClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/clienti/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const result = await apiGet<ClientDetailResponse>(`/clients/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const client = result.data;
  return (
    <WorkPage section="clienti" header={<PageHeader eyebrow="Modifica cliente" title={client.name} back={{ href, label: client.name }} />}>
      <Card>
        <ActionForm action={updateClient.bind(null, client.id)} spec="clientUpdate" label={`Modifica ${client.name}`}>
          <p className="ui-form-note">I campi con * sono obbligatori. Un campo svuotato viene cancellato.</p>
          <ClientFields mode="update" client={client} />
          <FormActions>
            <SubmitButton>Salva le modifiche</SubmitButton>
            <ButtonLink href={href}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
