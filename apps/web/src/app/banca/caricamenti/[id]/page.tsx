import type { BankStatementImportResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { HashView } from '../../../../components/approvals';
import { BalanceAmount } from '../../../../components/bank';
import { ButtonLink, Card, DataList, Notice, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { accountLabel, balanceSourceText, importFormatText, previousImportText, skippedText } from '../../../../lib/bank-labels';
import { countLabel, formatDate, formatDateTime } from '../../../../lib/format';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Caricamento di un estratto · Iconweave OS' };

function balanceView(amount: string | null, source: string | null) {
  if (amount === null) return source ?? '—';
  return (
    <>
      <BalanceAmount amount={amount} />
      {source && <span className="bank-note"> · {source}</span>}
    </>
  );
}

export default async function BankImportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/banca/caricamenti/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<BankStatementImportResponse>(`/bank-statements/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const row = result.data;
  const plain = (value: string | null) => (value === null ? null : <span className="bank-text">{value}</span>);
  const sameFile = previousImportText(row);

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow="Caricamento di un estratto"
          title={`${row.accountName}: dal ${formatDate(row.periodFrom)} al ${formatDate(row.periodTo)}`}
          back={{ href: '/banca/caricamenti', label: 'Caricamenti' }}
          meta={<span>Caricato il {formatDateTime(row.uploadedAt)}</span>}
          actions={
            row.entriesNew > 0 ? (
              <ButtonLink href={`/banca/movimenti?caricamento=${row.id}`} variant="primary">
                Movimenti entrati
              </ButtonLink>
            ) : undefined
          }
        />
      }
    >
      {sameFile && row.previousImport && (
        <Notice tone="info">
          {sameFile} I movimenti nuovi, già presenti e arricchiti si contano rispetto a quelli che c’erano già.{' '}
          <Link href={`/banca/caricamenti/${row.previousImport.id}`}>Apri il caricamento di prima</Link> (del{' '}
          {formatDateTime(row.previousImport.uploadedAt)}).
        </Notice>
      )}
      <Card title="Estratto">
        <DataList
          items={[
            { label: 'Conto', value: <Link href={`/banca/conti/${row.accountId}`}>{accountLabel({ name: row.accountName, ibanMasked: row.ibanMasked })}</Link> },
            { label: 'Periodo', value: `dal ${formatDate(row.periodFrom)} al ${formatDate(row.periodTo)}` },
            { label: 'Saldo iniziale', value: balanceView(row.openingBalance, balanceSourceText(row, 'opening')) },
            { label: 'Saldo finale', value: balanceView(row.closingBalance, balanceSourceText(row, 'closing')) },
            { label: 'Movimenti letti', value: countLabel(row.entriesRead, 'movimento', 'movimenti') },
            { label: 'Nuovi', value: row.entriesNew > 0 ? <Link href={`/banca/movimenti?caricamento=${row.id}`}>{String(row.entriesNew)}</Link> : '0' },
            { label: 'Già presenti, non ripetuti', value: String(row.entriesExisting) },
            {
              label: 'Arricchiti con i dettagli dell’operazione',
              value:
                row.entriesEnriched > 0
                  ? `${row.entriesEnriched}: movimenti già presenti senza dettagli che li hanno ricevuti da questo file, una volta sola`
                  : '0',
            },
            { label: 'Non contabilizzati, saltati', value: String(row.pendingSkipped) },
            ...(skippedText(row.skipped) ? [{ label: 'Righe del file saltate', value: skippedText(row.skipped) }] : []),
          ]}
        />
      </Card>
      <Card title="File">
        <DataList
          items={[
            { label: 'Nome del file', value: plain(row.fileName) },
            { label: 'Estratto nel file', value: row.statementCount > 1 ? `${row.statementIndex + 1} di ${row.statementCount}` : 'L’unico del file' },
            { label: 'Impronta SHA-256 del file', value: <HashView hash={row.fileSha256} /> },
            ...(row.previousImport
              ? [
                  {
                    label: 'Caricamento precedente dello stesso file',
                    value: (
                      <>
                        <Link href={`/banca/caricamenti/${row.previousImport.id}`}>del {formatDateTime(row.previousImport.uploadedAt)}</Link>
                        {row.previousImport.profileVersion !== null && ` · profilo versione ${row.previousImport.profileVersion}`}
                      </>
                    ),
                  },
                ]
              : []),
            {
              label: 'Formato',
              value:
                row.format !== 'camt053' && row.profileVersion !== null ? (
                  <>
                    {importFormatText(row)} · <Link href={`/banca/conti/${row.accountId}/profilo?formato=${row.format}`}>profilo del conto</Link>
                  </>
                ) : (
                  importFormatText(row)
                ),
            },
            ...(row.format === 'camt053'
              ? [
                  { label: 'Identificativo del messaggio', value: plain(row.messageId) },
                  { label: 'Riferimento dell’estratto', value: plain(row.statementRef) },
                ]
              : []),
          ]}
        />
        <p className="ui-form-note">Il file non si conserva: restano i movimenti, il periodo, i saldi e la sua impronta.</p>
      </Card>
    </WorkPage>
  );
}
