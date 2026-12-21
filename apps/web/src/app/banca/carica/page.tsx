import type { BankAccountResponse, BankStatementFormat, ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { BankUploadCoverage } from '../../../components/bank-coverage';
import { BankUploadForm } from '../../../components/bank-upload-form';
import { Card, Notice, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { getBankCoverage } from '../../../lib/bank-coverage-data';
import { BANK_UPLOAD_NOTICE } from '../../../lib/bank-labels';
import { LOOKUP_LIMIT, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { uploadBankStatement } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Carica un estratto · Iconweave OS' };

const HREF = '/banca/carica';

const first = (value: string | string[] | undefined): string | undefined => (Array.isArray(value) ? value[0] : value);

export default async function UploadStatementPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const query = await searchParams;
  const requestedFormat = first(query.formato);
  const initialFormat: BankStatementFormat = requestedFormat === 'csv' || requestedFormat === 'xlsx' ? requestedFormat : 'camt053';
  const requestedAccount = first(query.conto);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={HREF} />;
  const [accounts, coverage] = await Promise.all([
    apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts?active=true&limit=${LOOKUP_LIMIT}`),
    getBankCoverage(),
  ]);
  if (accounts.kind === 'unreachable' || accounts.kind === 'not-found') return <ServiceUnavailable retryHref={HREF} />;
  const active = accounts.kind === 'ok' ? accounts.data.items : [];
  const initialAccountId = active.some((account) => account.id === requestedAccount) ? (requestedAccount ?? null) : null;

  return (
    <WorkPage section="banca" header={<PageHeader eyebrow="Banca" title="Carica un estratto conto" back={{ href: '/banca', label: 'Banca' }} />}>
      <Notice tone="info">{BANK_UPLOAD_NOTICE}</Notice>
      {accounts.kind === 'ok' && active.length === 0 && (
        <Notice tone="error">
          Nessun conto attivo: <Link href="/banca/conti/nuovo">registra prima il conto</Link> con il suo IBAN, poi carica l&apos;estratto.
        </Notice>
      )}
      <Card>
        <BankUploadCoverage coverage={coverage} />
        <BankUploadForm action={uploadBankStatement} accounts={active} initialFormat={initialFormat} initialAccountId={initialAccountId} />
        <p className="ui-form-note">
          <Link href="/banca/caricamenti">Caricamenti di prima</Link>
        </p>
      </Card>
      {active.length > 0 && (
        <Card title="Conti attivi">
          <ul className="bank-upload-links">
            {active.map((account) => (
              <li key={account.id}>
                <Link href={`/banca/conti/${account.id}`}>{account.name}</Link> · <span className="bank-iban">{account.ibanMasked ?? 'PayPal'}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </WorkPage>
  );
}
