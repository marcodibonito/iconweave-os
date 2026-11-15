import type { SupplierResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { FormActions, SubmitButton } from '../../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { SUPPLIER_KIND } from '../../../../lib/crm-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { updateSupplier } from '../../actions';
import { SupplierFields } from '../../supplier-fields';
import { SupplierEditForm } from '../../supplier-kind';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Modifica fornitore · Iconweave OS' };

export default async function EditSupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/fornitori/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const result = await apiGet<SupplierResponse>(`/suppliers/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const supplier = result.data;
  return (
    <WorkPage
      section="fornitori"
      header={<PageHeader eyebrow={`Modifica · ${SUPPLIER_KIND[supplier.kind].label}`} title={supplier.name} back={{ href, label: supplier.name }} />}
    >
      <Card>
        <SupplierEditForm action={updateSupplier.bind(null, supplier.id)} currentKind={supplier.kind} name={supplier.name}>
          <p className="ui-form-note">
            I campi con * sono obbligatori. Un campo svuotato viene cancellato. Se cambi il tipo ti chiediamo conferma.
          </p>
          <SupplierFields supplier={supplier} />
          <FormActions>
            <SubmitButton>Salva le modifiche</SubmitButton>
            <ButtonLink href={href}>Annulla</ButtonLink>
          </FormActions>
        </SupplierEditForm>
      </Card>
    </WorkPage>
  );
}
