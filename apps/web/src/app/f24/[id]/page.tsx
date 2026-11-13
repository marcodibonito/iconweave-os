import { EDITABLE_TAX_PAYMENT_STATUSES, type TaxPaymentDetailResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { DeadlineItem, DeadlineList } from '../../../components/deadlines';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextField } from '../../../components/form';
import { DeadlineIcon, TaxIcon } from '../../../components/icons';
import { ButtonLink, Card, DataList, EmptyState, IconTile, Notice, PageHeader, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { referenceLabel, TAX_PAYMENT_SOURCE, TAX_PAYMENT_STATUS } from '../../../lib/accounting-labels';
import { apiToday } from '../../../lib/accounting-lookups';
import { outcomeMessage } from '../../../lib/crm-labels';
import { formatAmount, formatDate, formatDay } from '../../../lib/format';
import type { SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { cancelTaxPayment, confirmTaxPayment, payTaxPayment } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'F24 · Iconweave OS' };

export default async function TaxPaymentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/f24/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const [result, today] = await Promise.all([apiGet<TaxPaymentDetailResponse>(`/tax-payments/${encodeURIComponent(id)}`), apiToday()]);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const taxPayment = result.data;
  const status = TAX_PAYMENT_STATUS[taxPayment.status];
  const editable = EDITABLE_TAX_PAYMENT_STATUSES.includes(taxPayment.status);
  const outcome = outcomeMessage((await searchParams).esito);

  return (
    <WorkPage
      section="f24"
      header={
        <PageHeader
          eyebrow={`F24 · ${referenceLabel(taxPayment.referenceYear, taxPayment.referencePeriod)}`}
          title={taxPayment.title}
          back={{ href: '/f24', label: 'F24' }}
          meta={
            <>
              <Pill tone={status.tone}>{status.label}</Pill>
              <span>Scadenza del versamento: {formatDate(taxPayment.dueOn, 'long')}</span>
            </>
          }
          actions={editable ? <ButtonLink href={`${href}/modifica`}>Modifica</ButtonLink> : undefined}
        />
      }
    >
      {outcome && <Notice>{outcome}</Notice>}
      <div className="grid">
        <Card title="Importo" className="span-5">
          <div className="ui-card-lead">
            <IconTile tone="orange" size="lg">
              <TaxIcon size={26} />
            </IconTile>
            <div>
              <p className="ui-amount">{formatAmount(taxPayment.amount, taxPayment.currency)}</p>
              <p className="ui-source-note">Importo comunicato dal commercialista: il sistema non calcola imposte.</p>
            </div>
          </div>
          <DataList
            items={[
              { label: 'Anno e periodo', value: referenceLabel(taxPayment.referenceYear, taxPayment.referencePeriod) },
              { label: 'Scadenza', value: formatDate(taxPayment.dueOn, 'long') },
              { label: 'Modello', value: taxPayment.documentRef && <span className="ui-break">{taxPayment.documentRef}</span> },
              { label: 'Origine', value: TAX_PAYMENT_SOURCE[taxPayment.source] },
              ...(taxPayment.status === 'paid'
                ? [
                    { label: 'Pagato il', value: formatDate(taxPayment.paidOn, 'long') },
                    { label: 'Quietanza', value: taxPayment.receiptRef && <span className="ui-break">{taxPayment.receiptRef}</span> },
                  ]
                : []),
              { label: 'Note', value: taxPayment.note && <span className="ui-break">{taxPayment.note}</span> },
              { label: 'Inserito il', value: formatDay(taxPayment.createdAt) },
            ]}
          />
          {editable && <TaxPaymentActions taxPayment={taxPayment} today={today} />}
        </Card>

        <Card title="Scadenza" className="span-7" action={<ButtonLink href="/scadenze?tipo=f24" size="sm">Scadenzario</ButtonLink>}>
          {taxPayment.deadlines.length === 0 ? (
            <EmptyState icon={<DeadlineIcon size={26} />} title="Nessuna scadenza">
              {taxPayment.status === 'draft' ? 'Una bozza entra nello scadenzario quando la confermi.' : 'Nessuna scadenza generata da questo F24.'}
            </EmptyState>
          ) : (
            <DeadlineList label="Scadenza dell'F24">
              {taxPayment.deadlines.map((deadline) => (
                <DeadlineItem key={deadline.id} deadline={deadline} today={today} compact />
              ))}
            </DeadlineList>
          )}
        </Card>
      </div>
    </WorkPage>
  );
}

function TaxPaymentActions({ taxPayment, today }: { taxPayment: TaxPaymentDetailResponse; today: string }) {
  return (
    <div className="ui-close-actions">
      <p className="card-note">Il pagamento lo esegui tu, fuori dal sistema: qui lo registri con la quietanza. Pagato e annullato sono definitivi.</p>
      <div className="ui-button-row">
        {taxPayment.status === 'draft' ? (
          <DialogButton label="Conferma la bozza" variant="primary" title="Conferma la bozza" description="L'F24 diventa da pagare ed entra nello scadenzario.">
            <ActionForm action={confirmTaxPayment.bind(null, taxPayment.id)} label="Conferma la bozza">
              <FormActions>
                <SubmitButton pendingLabel="Attendi…">Conferma</SubmitButton>
                <DialogCancel />
              </FormActions>
            </ActionForm>
          </DialogButton>
        ) : (
          <DialogButton
            label="Registra il pagamento"
            variant="primary"
            title="Registra il pagamento"
            description={`${taxPayment.title} · ${formatAmount(taxPayment.amount, taxPayment.currency)}. Registra un pagamento già eseguito: l'F24 risulta pagato e la sua scadenza si chiude con la quietanza. Non si annulla.`}
          >
            <ActionForm action={payTaxPayment.bind(null, taxPayment.id)} spec="taxPaymentPay" label="Registra il pagamento">
              <TextField name="paidOn" label="Pagato il" type="date" required defaultValue={today} hint="Non può essere futura." />
              <TextField name="receiptRef" label="Riferimento della quietanza" required maxLength={500} hint="Per esempio il protocollo telematico o il percorso del PDF." />
              <FormActions>
                <SubmitButton pendingLabel="Attendi…">Registra il pagamento</SubmitButton>
                <DialogCancel />
              </FormActions>
            </ActionForm>
          </DialogButton>
        )}
        <DialogButton
          label="Annulla l'F24"
          variant="ghost"
          title="Annulla l'F24"
          description="Per esempio se il commercialista lo ha sostituito con un modello corretto. L'annullamento è definitivo e la scadenza aperta si annulla."
        >
          <ActionForm action={cancelTaxPayment.bind(null, taxPayment.id)} label="Annulla l'F24">
            <FormActions>
              <SubmitButton pendingLabel="Attendi…">Annulla l&apos;F24</SubmitButton>
              <DialogCancel>Indietro</DialogCancel>
            </FormActions>
          </ActionForm>
        </DialogButton>
      </div>
    </div>
  );
}
