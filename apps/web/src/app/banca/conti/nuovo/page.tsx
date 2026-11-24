import { BANK_ACCOUNT_KINDS, type BankAccountKind } from '@iconweave/contracts';
import { ActionForm, FormActions, SubmitButton } from '../../../../components/form';
import { ButtonLink, Card, FilterLinks, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { BANK_ACCOUNT_KIND_LABEL } from '../../../../lib/bank-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { AccountFields } from '../../account-fields';
import { createBankAccount } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuovo conto · Iconweave OS' };

/** Tipo scelto nell'indirizzo (`?tipo=paypal`); altro o assente ⇒ conto bancario. */
const kindOf = (value: string | string[] | undefined): BankAccountKind => (value === 'paypal' ? 'paypal' : 'bank');

export default async function NewBankAccountPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const kind = kindOf((await searchParams).tipo);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={kind === 'paypal' ? '/banca/conti/nuovo?tipo=paypal' : '/banca/conti/nuovo'} />;
  return (
    <WorkPage section="banca" header={<PageHeader eyebrow="Banca" title="Nuovo conto" back={{ href: '/banca', label: 'Banca' }} />}>
      <Card>
        <FilterLinks
          label="Tipo del conto"
          items={BANK_ACCOUNT_KINDS.map((item) => ({
            label: BANK_ACCOUNT_KIND_LABEL[item],
            href: item === 'paypal' ? '/banca/conti/nuovo?tipo=paypal' : '/banca/conti/nuovo',
            active: item === kind,
          }))}
        />
        <p className="ui-form-note">Il tipo si sceglie qui e poi non cambia.</p>
      </Card>
      <Card>
        <ActionForm key={kind} action={createBankAccount} spec="bankAccountCreate" label="Nuovo conto">
          <p className="ui-form-note">I campi con * sono obbligatori. Per ora solo conti in euro.</p>
          <AccountFields kind={kind} />
          <FormActions>
            <SubmitButton>Salva</SubmitButton>
            <ButtonLink href="/banca">Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
