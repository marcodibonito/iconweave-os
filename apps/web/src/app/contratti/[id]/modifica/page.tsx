import { type ContractDetailResponse, EDITABLE_CONTRACT_STATUSES } from '@iconweave/contracts';
import { notFound, redirect } from 'next/navigation';
import { ActionForm, FormActions, SubmitButton } from '../../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { proposalChoices } from '../../../../lib/accounting-lookups';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { updateContract } from '../../actions';
import { ContractFields } from '../../contract-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Modifica contratto · Iconweave OS' };

export default async function EditContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/contratti/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const result = await apiGet<ContractDetailResponse>(`/contracts/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const contract = result.data;
  // Un contratto cessato o scaduto non si modifica più (lo rifiuterebbe l'API): si torna alla scheda.
  if (!EDITABLE_CONTRACT_STATUSES.includes(contract.status)) redirect(href);
  const proposals = await proposalChoices(contract.clientId);
  // L'offerta già collegata resta tra le scelte anche se l'elenco non la contiene.
  if (contract.proposalId && !proposals.options.some((option) => option.value === contract.proposalId)) {
    proposals.options.unshift({ value: contract.proposalId, label: 'Offerta collegata attualmente' });
  }
  return (
    <WorkPage section="contratti" header={<PageHeader eyebrow="Modifica contratto" title={contract.title} back={{ href, label: contract.code }} />}>
      <Card>
        <ActionForm action={updateContract.bind(null, contract.id)} spec="contractUpdate" label={`Modifica ${contract.title}`}>
          <p className="ui-form-note">
            I campi con * sono obbligatori. Un campo svuotato viene cancellato. Se cambi la data di fine, la scadenza si sposta.
          </p>
          <ContractFields mode="update" contract={contract} proposals={proposals} />
          <FormActions>
            <SubmitButton>Salva le modifiche</SubmitButton>
            <ButtonLink href={href}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
