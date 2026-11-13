import type { SubscriptionDetailResponse } from '@iconweave/contracts';
import { notFound, redirect } from 'next/navigation';
import { ActionForm, FormActions, SubmitButton } from '../../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { contractChoices } from '../../../../lib/accounting-lookups';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { updateSubscription } from '../../actions';
import { SubscriptionFields } from '../../subscription-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Modifica abbonamento · Iconweave OS' };

export default async function EditSubscriptionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/abbonamenti/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const result = await apiGet<SubscriptionDetailResponse>(`/subscriptions/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const subscription = result.data;
  if (subscription.status === 'cancelled') redirect(href);
  // Venduto: il contratto resta quello di origine (non si sceglie). Acquistato: contratto facoltativo, scollegabile.
  const contracts = subscription.direction === 'purchased' ? await contractChoices() : undefined;
  if (contracts && subscription.contractId && !contracts.options.some((option) => option.value === subscription.contractId)) {
    contracts.options.unshift({ value: subscription.contractId, label: 'Contratto collegato attualmente' });
  }
  return (
    <WorkPage
      section="abbonamenti"
      header={<PageHeader eyebrow="Modifica abbonamento" title={subscription.serviceName} back={{ href, label: subscription.serviceName }} />}
    >
      <Card>
        <ActionForm action={updateSubscription.bind(null, subscription.id)} spec="subscriptionUpdate" label={`Modifica ${subscription.serviceName}`}>
          <p className="ui-form-note">
            I campi con * sono obbligatori. Per registrare un rinnovo avvenuto usa &quot;Registra il rinnovo&quot; nella scheda: chiude la
            scadenza con l&apos;evidenza.
          </p>
          <SubscriptionFields
            direction={subscription.direction}
            subscription={subscription}
            {...(contracts ? { contracts } : {})}
            defaultContract={subscription.contractId ?? undefined}
          />
          <FormActions>
            <SubmitButton>Salva le modifiche</SubmitButton>
            <ButtonLink href={href}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
