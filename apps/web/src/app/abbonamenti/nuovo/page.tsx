import type { ContractResponse, SubscriptionDirection } from '@iconweave/contracts';
import Link from 'next/link';
import { ActionForm, FormActions, SubmitButton } from '../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { soldContractValue } from '../../../lib/accounting-forms';
import { contractChoices, soldContractChoices, supplierChoices } from '../../../lib/accounting-lookups';
import type { SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { createSubscription } from '../actions';
import { SubscriptionFields } from '../subscription-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuovo abbonamento · Iconweave OS' };

const one = (value: string | string[] | undefined): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/**
 * Inserimento. `?verso=sold|purchased` sceglie i campi; `?contratto=` (dalla scheda del contratto) preseleziona il
 * contratto di un venduto; `?fornitore=` (dalla scheda del fornitore) il fornitore di un acquistato.
 */
export default async function NewSubscriptionPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref="/abbonamenti/nuovo" />;
  const query = await searchParams;
  const contractId = one(query.contratto);
  const supplierId = one(query.fornitore);
  const direction: SubscriptionDirection = supplierId ? 'purchased' : contractId ? 'sold' : query.verso === 'purchased' ? 'purchased' : 'sold';
  const sold = direction === 'sold';

  let defaultContract: string | undefined;
  let back = { href: `/abbonamenti${sold ? '' : '?verso=purchased'}`, label: 'Abbonamenti' };
  if (sold && contractId) {
    const contract = await apiGet<ContractResponse>(`/contracts/${encodeURIComponent(contractId)}`);
    if (contract.kind === 'ok') {
      defaultContract = soldContractValue(contract.data.clientId, contract.data.id);
      back = { href: `/contratti/${encodeURIComponent(contractId)}`, label: contract.data.code };
    }
  }
  if (!sold && supplierId) back = { href: `/fornitori/${encodeURIComponent(supplierId)}`, label: 'Fornitore' };

  const [contracts, suppliers] = await Promise.all([sold ? soldContractChoices() : contractChoices(), sold ? undefined : supplierChoices()]);

  return (
    <WorkPage
      section="abbonamenti"
      header={
        <PageHeader
          eyebrow="Abbonamenti"
          title={sold ? 'Nuovo abbonamento venduto' : 'Nuovo abbonamento acquistato'}
          back={back}
          meta={
            !contractId && !supplierId ? (
              <nav className="ui-tabs" aria-label="Verso dell'abbonamento">
                <Link href="/abbonamenti/nuovo?verso=sold" className="ui-tab" aria-current={sold ? 'page' : undefined}>
                  Venduto a un cliente
                </Link>
                <Link href="/abbonamenti/nuovo?verso=purchased" className="ui-tab" aria-current={sold ? undefined : 'page'}>
                  Acquistato da un fornitore
                </Link>
              </nav>
            ) : undefined
          }
        />
      }
    >
      <Card>
        <ActionForm action={createSubscription} spec="subscriptionCreate" label={sold ? 'Nuovo abbonamento venduto' : 'Nuovo abbonamento acquistato'}>
          <p className="ui-form-note">
            I campi con * sono obbligatori. Il rinnovo entra nello scadenzario alla data del prossimo rinnovo.
          </p>
          <SubscriptionFields
            direction={direction}
            contracts={contracts}
            {...(suppliers ? { suppliers } : {})}
            defaultContract={defaultContract}
            defaultSupplier={supplierId}
          />
          <FormActions>
            <SubmitButton>Registra l&apos;abbonamento</SubmitButton>
            <ButtonLink href={back.href}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
