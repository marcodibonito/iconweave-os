import type { CommissionAgreementDetailResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { ActionForm, FormActions, SubmitButton, TextField } from '../../../../../components/form';
import { ButtonLink, Card, DataList, Notice, PageHeader } from '../../../../../components/ui';
import { WorkPage } from '../../../../../components/work-page';
import { apiGet } from '../../../../../lib/api-data';
import { COMMISSION_BASE, COMMISSION_SCOPE, measureText } from '../../../../../lib/commission-labels';
import { agreementObjects } from '../../../../../lib/commission-lookups';
import { formatDate } from '../../../../../lib/format';
import { requireOwner } from '../../../../../lib/session';
import { ServiceUnavailable } from '../../../../service-unavailable';
import { updateAgreement, updateAgreementValidTo } from '../../../actions';
import { agreementChoices } from '../../agreement-choices';
import { AgreementForm } from '../../agreement-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Modifica accordo provvigionale · Iconweave OS' };

export default async function EditAgreementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/provvigioni/accordi/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const result = await apiGet<CommissionAgreementDetailResponse>(`/commission-agreements/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const agreement = result.data;
  const header = <PageHeader eyebrow="Accordo provvigionale" title={`Modifica · ${agreement.supplierName}`} back={{ href, label: 'Accordo' }} />;

  if (agreement.status === 'ended') {
    return (
      <WorkPage section="provvigioni" header={header}>
        <Card>
          <Notice tone="info">L&apos;accordo è chiuso: non si modifica più. Per riprendere, crea un accordo nuovo.</Notice>
          <div className="ui-button-row">
            <ButtonLink href={`/provvigioni/accordi/nuovo?agente=${encodeURIComponent(agreement.supplierId)}`} variant="primary">
              Nuovo accordo
            </ButtonLink>
            <ButtonLink href={href}>Torna all&apos;accordo</ButtonLink>
          </div>
        </Card>
      </WorkPage>
    );
  }

  if (agreement.locked) {
    const objects = await agreementObjects([agreement]);
    return (
      <WorkPage section="provvigioni" header={header}>
        <Card>
          <ActionForm action={updateAgreementValidTo.bind(null, agreement.id)} spec="commissionAgreementValidTo" label="Fine della validità">
            <p className="ui-form-note">
              L&apos;accordo ha già righe di maturato: si cambia solo la fine della validità, e non prima dell&apos;ultimo fatto già
              maturato. Agente, ambito, oggetto, maturazione, misura, valuta e inizio restano bloccati perché le righe già nate
              devono restare legate alle regole con cui sono state calcolate. Per cambiarli, chiudi questo accordo e creane uno
              nuovo.
            </p>
            <DataList
              items={[
                { label: 'Agente', value: agreement.supplierName },
                { label: 'Ambito', value: COMMISSION_SCOPE[agreement.scope].label },
                { label: COMMISSION_SCOPE[agreement.scope].object, value: objects.get(agreement.id)?.label },
                { label: 'Matura', value: COMMISSION_BASE[agreement.base].label },
                { label: 'Misura', value: measureText(agreement) },
                { label: 'Valido dal', value: formatDate(agreement.validFrom, 'long') },
              ]}
            />
            <div className="ui-form-grid">
              <TextField name="validTo" label="Valido fino al" type="date" defaultValue={agreement.validTo} hint="Vuoto: senza scadenza." />
            </div>
            <FormActions>
              <SubmitButton>Salva la fine della validità</SubmitButton>
              <ButtonLink href={href}>Annulla</ButtonLink>
            </FormActions>
          </ActionForm>
        </Card>
      </WorkPage>
    );
  }

  const choices = await agreementChoices(agreement);
  return (
    <WorkPage section="provvigioni" header={header}>
      <Card>
        <AgreementForm
          action={updateAgreement.bind(null, agreement.id)}
          spec="commissionAgreementUpdate"
          agents={choices.agents}
          objects={choices.objects}
          agreement={agreement}
          submitLabel="Salva le modifiche"
          cancelHref={href}
        />
      </Card>
    </WorkPage>
  );
}
