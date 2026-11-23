import type { BankAccountResponse, ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { ActionForm, FileField, FormActions, SubmitButton } from '../../../components/form';
import { ButtonLink, Card, Notice, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { BANK_FILE_FIELD, BANK_UPLOAD_NOTICE } from '../../../lib/bank-labels';
import { LOOKUP_LIMIT } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { uploadBankStatement } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Carica un estratto · Iconweave OS' };

const HREF = '/banca/carica';

export default async function UploadStatementPage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={HREF} />;
  const accounts = await apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts?active=true&limit=${LOOKUP_LIMIT}`);
  if (accounts.kind === 'unreachable' || accounts.kind === 'not-found') return <ServiceUnavailable retryHref={HREF} />;
  const active = accounts.kind === 'ok' ? accounts.data.items : [];

  return (
    <WorkPage section="banca" header={<PageHeader eyebrow="Banca" title="Carica un estratto conto" back={{ href: '/banca', label: 'Banca' }} />}>
      <Notice tone="info">{BANK_UPLOAD_NOTICE}</Notice>
      {accounts.kind === 'ok' && active.length === 0 && (
        <Notice tone="error">
          Nessun conto attivo: <Link href="/banca/conti/nuovo">registra prima il conto</Link> con il suo IBAN, poi carica l&apos;estratto.
        </Notice>
      )}
      <Card>
        <ActionForm action={uploadBankStatement} label="Carica un estratto conto">
          <FileField
            name={BANK_FILE_FIELD}
            label="File dell'estratto (CAMT.053, XML)"
            required
            accept=".xml,application/xml,text/xml"
            hint="Al più 10 MB. Il conto si riconosce dall'IBAN scritto nel file: deve essere registrato e attivo. Un file con più conti si carica tutto o niente."
          />
          <FormActions>
            <SubmitButton pendingLabel="Caricamento…">Carica</SubmitButton>
            <ButtonLink href="/banca/caricamenti">Caricamenti di prima</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
      {active.length > 0 && (
        <Card title="Conti attivi">
          <ul className="bank-upload-links">
            {active.map((account) => (
              <li key={account.id}>
                <Link href={`/banca/conti/${account.id}`}>{account.name}</Link> · <span className="bank-iban">{account.ibanMasked}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </WorkPage>
  );
}
