import type { CommissionAgreementDetailResponse, CommissionResponse, ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CommissionRowsTable, NoticeList, Residual } from '../../../../components/commissions';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextField } from '../../../../components/form';
import { ButtonLink, Card, DataList, Notice, PageHeader, Pill } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { apiToday } from '../../../../lib/accounting-lookups';
import { AGREEMENT_STATUS, COMMISSION_BASE, COMMISSION_SCOPE, commissionOutcome, measureText } from '../../../../lib/commission-labels';
import { agreementObjects, contractLabels, invoiceLabels } from '../../../../lib/commission-lookups';
import { formatAmount, formatDate, formatDay } from '../../../../lib/format';
import type { SearchParams } from '../../../../lib/list-params';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { endAgreement } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Accordo provvigionale · Iconweave OS' };

const ROWS_SHOWN = 10;

export default async function AgreementPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/provvigioni/accordi/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<CommissionAgreementDetailResponse>(`/commission-agreements/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const agreement = result.data;
  const [objects, rows, today] = await Promise.all([
    agreementObjects([agreement]),
    apiGet<ListResponse<CommissionResponse>>(`/commissions?agreementId=${encodeURIComponent(agreement.id)}&limit=${ROWS_SHOWN}`),
    apiToday(),
  ]);
  const object = objects.get(agreement.id);
  const active = agreement.status === 'active';
  const status = AGREEMENT_STATUS[agreement.status];
  const outcome = commissionOutcome((await searchParams).esito);
  const totals = agreement.totals;

  return (
    <WorkPage
      section="provvigioni"
      header={
        <PageHeader
          eyebrow={`Accordo provvigionale · ${COMMISSION_SCOPE[agreement.scope].label}`}
          title={agreement.supplierName}
          back={{ href: '/provvigioni/accordi', label: 'Accordi' }}
          meta={
            <>
              <Pill tone={status.tone}>{status.label}</Pill>
              {agreement.locked && <Pill tone="neutral">Con righe di maturato</Pill>}
              <span>{measureText(agreement)}</span>
            </>
          }
          actions={
            active ? (
              <>
                <ButtonLink href={`${href}/modifica`}>Modifica</ButtonLink>
                <DialogButton
                  label="Chiudi l'accordo"
                  variant="ghost"
                  size="md"
                  title="Chiudi l'accordo?"
                  description="L'accordo resta, con la fine della validità: dopo quella data non matura più nulla. Le righe già maturate restano. Un accordo chiuso non si riapre e non si modifica: per riprendere, se ne crea uno nuovo."
                >
                  <ActionForm action={endAgreement.bind(null, agreement.id)} spec="commissionAgreementEnd" label="Chiusura dell'accordo">
                    <TextField
                      name="validTo"
                      label="Valido fino al"
                      type="date"
                      required
                      defaultValue={agreement.validTo ?? today}
                      hint="Non prima dell'ultimo fatto già maturato."
                    />
                    <FormActions>
                      <SubmitButton pendingLabel="Chiusura…">Chiudi l&apos;accordo</SubmitButton>
                      <DialogCancel />
                    </FormActions>
                  </ActionForm>
                </DialogButton>
              </>
            ) : undefined
          }
        />
      }
    >
      {outcome && <Notice>{outcome}</Notice>}
      <div className="grid">
        <Card title="Dati" className="span-6">
          <DataList
            items={[
              { label: 'Agente', value: <Link href={`/fornitori/${encodeURIComponent(agreement.supplierId)}`}>{agreement.supplierName}</Link> },
              { label: 'Ambito', value: COMMISSION_SCOPE[agreement.scope].label },
              { label: COMMISSION_SCOPE[agreement.scope].object, value: object ? <Link href={object.href}>{object.label}</Link> : null },
              { label: 'Matura', value: COMMISSION_BASE[agreement.base].label },
              { label: 'Misura', value: measureText(agreement) },
              { label: 'Valuta', value: agreement.currency },
              { label: 'Valido dal', value: formatDate(agreement.validFrom, 'long') },
              { label: 'Valido fino al', value: agreement.validTo ? formatDate(agreement.validTo, 'long') : 'Senza scadenza' },
              { label: 'Inserito il', value: formatDay(agreement.createdAt) },
            ]}
          />
          <p className="card-note">{COMMISSION_BASE[agreement.base].rule}</p>
          {agreement.locked && active && (
            <p className="card-note">
              L&apos;accordo ha già righe di maturato: si cambia solo la fine della validità. Per cambiare il resto chiudilo e
              creane uno nuovo, così le righe già maturate restano legate alle regole con cui sono nate.
            </p>
          )}
        </Card>

        <Card title="Totali" className="span-6">
          <DataList
            items={[
              { label: 'Maturato', value: formatAmount(totals.accrued, agreement.currency) },
              { label: 'Stornato', value: formatAmount(totals.reversed, agreement.currency) },
              { label: 'Pagato', value: formatAmount(totals.paid, agreement.currency) },
              { label: 'In attesa', value: formatAmount(totals.pending, agreement.currency) },
              { label: 'Liquidabile', value: formatAmount(totals.payable, agreement.currency) },
              { label: 'Residuo', value: <Residual amount={totals.residual} currency={agreement.currency} /> },
            ]}
          />
          <p className="card-note">Totali ricostruiti dalle righe dell&apos;accordo. Residuo negativo: somma che l&apos;agente deve restituire.</p>
        </Card>

        {agreement.notices.length > 0 && (
          <Card title="Fatti che non maturano" className="span-12">
            <p className="card-note">Rientrano nell&apos;accordo ma oggi non maturano. Correggi il dato all&apos;origine, se serve: il ricalcolo li rilegge.</p>
            <NoticeList notices={agreement.notices} showAgreement={false} />
          </Card>
        )}

        <Card
          title="Righe dell'accordo"
          className="span-12"
          action={
            rows.kind === 'ok' && rows.data.total > 0 ? (
              <ButtonLink href={`/provvigioni?accordo=${encodeURIComponent(agreement.id)}`} size="sm">
                Tutte le righe
              </ButtonLink>
            ) : undefined
          }
        >
          {rows.kind !== 'ok' ? (
            <Notice tone="error">Righe non disponibili: servizio non raggiungibile.</Notice>
          ) : rows.data.items.length === 0 ? (
            <p className="card-note">Nessuna riga di maturato: nessun fatto dentro l&apos;accordo è ancora maturato.</p>
          ) : (
            <AgreementRows rows={rows.data.items} total={rows.data.total} />
          )}
        </Card>
      </div>
    </WorkPage>
  );
}

async function AgreementRows({ rows, total }: { rows: readonly CommissionResponse[]; total: number }) {
  const [invoices, contracts] = await Promise.all([
    invoiceLabels(rows.map((row) => row.invoiceId)),
    contractLabels(rows.map((row) => (row.invoiceId === null ? row.contractId : null))),
  ]);
  return (
    <>
      <CommissionRowsTable rows={rows} caption="Righe dell'accordo" names={{ invoices, contracts }} showAgent={false} />
      {total > rows.length && <p className="card-note">Le {rows.length} più recenti di {total}.</p>}
    </>
  );
}
