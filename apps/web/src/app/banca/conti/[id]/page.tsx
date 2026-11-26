import type { BankAccountResponse, FicPaymentAccountsResponse } from '@iconweave/contracts';
import { BankAccountFicLink } from '../../../../components/fic-payments';
import { linkBankAccountToFic } from '../../../fatture/fic-payment-actions';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BalanceAmount } from '../../../../components/bank';
import { ActionForm, FormActions, SubmitButton } from '../../../../components/form';
import { ButtonLink, Card, DataList, Notice, PageHeader, Pill } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { BANK_ACCOUNT_KIND_LABEL, BANK_FORMAT_LABEL, bankProfileHref, groupIban } from '../../../../lib/bank-labels';
import { outcomeMessage } from '../../../../lib/crm-labels';
import { countLabel, formatDate, formatDateTime } from '../../../../lib/format';
import type { SearchParams } from '../../../../lib/list-params';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { AccountFields } from '../../account-fields';
import { updateBankAccount } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Conto · Iconweave OS' };

export default async function BankAccountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/banca/conti/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<BankAccountResponse>(`/bank-accounts/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const account = result.data;
  const ficAccounts = await apiGet<FicPaymentAccountsResponse>('/fic/payment-accounts');
  const outcome = outcomeMessage((await searchParams).esito);
  const last = account.lastStatement;

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow="Conto bancario"
          title={account.name}
          back={{ href: '/banca', label: 'Banca' }}
          meta={account.active ? <Pill tone="success">Attivo</Pill> : <Pill tone="neutral">Disattivato</Pill>}
          actions={
            account.active ? (
              <ButtonLink href={`/banca/carica?conto=${account.id}`} variant="primary">
                Carica un estratto
              </ButtonLink>
            ) : undefined
          }
        />
      }
    >
      {outcome && <Notice>{outcome}</Notice>}
      <Card title="Dati del conto">
        <DataList
          items={[
            account.iban === null
              ? { label: 'Codice commerciante PayPal', value: account.providerAccountRef ?? 'Non indicato' }
              : { label: 'IBAN', value: <span className="bank-iban bank-text">{groupIban(account.iban)}</span> },
            { label: 'Tipo', value: BANK_ACCOUNT_KIND_LABEL[account.kind] },
            { label: 'Valuta', value: account.currency },
            {
              label: 'Saldo dell’ultimo estratto',
              value: last ? (
                <>
                  <BalanceAmount amount={last.closingBalance} /> al {formatDate(last.periodTo)}
                </>
              ) : (
                'Nessun estratto caricato'
              ),
            },
            {
              label: 'Ultimo caricamento',
              value: account.lastImport ? (
                <>
                  <Link href={`/banca/caricamenti/${account.lastImport.importId}`}>{formatDateTime(account.lastImport.uploadedAt)}</Link> ·{' '}
                  {BANK_FORMAT_LABEL[account.lastImport.format]}
                  {!account.lastImport.hasBalances && ', senza saldi: il saldo qui sopra resta quello dell’ultimo estratto che li aveva'}
                </>
              ) : (
                '—'
              ),
            },
            ...(['csv', 'xlsx'] as const).map((format) => ({
              label: `Profilo ${BANK_FORMAT_LABEL[format]}`,
              value: (
                <Link href={bankProfileHref(account.id, format)}>
                  {account.importProfiles[format] === null ? 'Non ancora scritto: scrivilo' : `Versione ${account.importProfiles[format]}`}
                </Link>
              ),
            })),
            {
              label: 'Movimenti',
              value: account.transactionCount > 0 ? <Link href={`/banca/movimenti?conto=${account.id}`}>{countLabel(account.transactionCount, 'movimento', 'movimenti')}</Link> : 'Nessuno',
            },
            { label: 'Registrato il', value: formatDateTime(account.createdAt) },
          ]}
        />
        {account.hasStatements && (
          <p className="ui-form-note">
            <Link href={`/banca/caricamenti?conto=${account.id}`}>Vedi i caricamenti di questo conto</Link>
          </p>
        )}
      </Card>
      <Card title="Conto di Fatture in Cloud" id="fatture-in-cloud">
        {ficAccounts.kind === 'ok' ? (
          <BankAccountFicLink bankAccountId={account.id} accounts={ficAccounts.data.accounts} action={linkBankAccountToFic.bind(null, account.id)} />
        ) : (
          <Notice tone="error">I conti di pagamento di Fatture in Cloud non si leggono in questo momento.</Notice>
        )}
      </Card>
      <Card title="Modifica">
        <ActionForm action={updateBankAccount.bind(null, account.id)} spec="bankAccountUpdate" label="Modifica del conto">
          <AccountFields account={account} />
          <FormActions>
            <SubmitButton>Salva</SubmitButton>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
