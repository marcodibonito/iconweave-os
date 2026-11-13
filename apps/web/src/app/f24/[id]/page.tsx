import { EDITABLE_TAX_PAYMENT_STATUSES, type TaxPaymentDetailResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { DeadlineItem, DeadlineList } from '../../../components/deadlines';
import { ActionForm, DialogButton, DialogCancel, FieldMessage, FormActions, SubmitButton, TextField } from '../../../components/form';
import { DeadlineIcon, MailIcon, TaxIcon } from '../../../components/icons';
import { Button, ButtonLink, Card, DataList, EmptyState, IconTile, Notice, PageHeader, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import {
  referenceLabel,
  shortChecksum,
  TAX_PAYMENT_SOURCE,
  type TaxPaymentGap,
  taxPaymentGaps,
  taxPaymentMissingText,
  taxPaymentStatusLabel,
} from '../../../lib/accounting-labels';
import { apiToday } from '../../../lib/accounting-lookups';
import { outcomeMessage } from '../../../lib/crm-labels';
import { formatAmount, formatDate, formatDateTime, formatDay, formatOptionalAmount } from '../../../lib/format';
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
  const status = taxPaymentStatusLabel(taxPayment);
  const gaps = taxPaymentGaps(taxPayment);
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
              <span>{taxPayment.dueOn ? `Scadenza del versamento: ${formatDate(taxPayment.dueOn, 'long')}` : 'Scadenza del versamento da compilare'}</span>
              {taxPayment.source === 'email' && <span>Arrivato per email</span>}
            </>
          }
          actions={editable ? <ButtonLink href={`${href}/modifica`}>Modifica</ButtonLink> : undefined}
        />
      }
    >
      {outcome && <Notice>{outcome}</Notice>}
      {gaps.length > 0 && (
        <Notice tone="info">
          Bozza da compilare: {taxPaymentMissingText(gaps)}, perché non letto con certezza dal PDF. Copia i dati dal modello originale con
          &quot;Completa la bozza&quot;; solo allora si può confermare.
        </Notice>
      )}
      <div className="grid">
        <Card title="Importo" className="span-5">
          <div className="ui-card-lead">
            <IconTile tone="orange" size="lg">
              <TaxIcon size={26} />
            </IconTile>
            <div>
              {taxPayment.amount === null ? (
                <>
                  <p className="ui-amount inv-muted">Da compilare</p>
                  <p className="ui-source-note">Importo non letto con certezza dal PDF: copialo dal modello originale.</p>
                </>
              ) : (
                <>
                  <p className="ui-amount">{formatAmount(taxPayment.amount, taxPayment.currency)}</p>
                  <p className="ui-source-note">
                    {taxPayment.source === 'email' && taxPayment.status === 'draft'
                      ? 'Importo della bozza: controllalo sul modello originale prima di confermare.'
                      : 'Importo comunicato dal commercialista: il sistema non calcola imposte.'}
                  </p>
                </>
              )}
            </div>
          </div>
          <DataList
            items={[
              { label: 'Anno e periodo', value: referenceLabel(taxPayment.referenceYear, taxPayment.referencePeriod) },
              { label: 'Scadenza', value: taxPayment.dueOn ? formatDate(taxPayment.dueOn, 'long') : <Pill tone="warning">Da compilare</Pill> },
              ...(taxPayment.source === 'email'
                ? []
                : [{ label: 'Modello', value: taxPayment.documentRef && <span className="ui-break">{taxPayment.documentRef}</span> }]),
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
          {editable && <TaxPaymentActions taxPayment={taxPayment} gaps={gaps} today={today} editHref={`${href}/modifica`} />}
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

        {taxPayment.source === 'email' && <EmailOrigin taxPayment={taxPayment} />}
      </div>
    </WorkPage>
  );
}

/**
 * Da dove arriva una bozza letta dalla posta: quando è stata letta, nome del PDF, impronta abbreviata e rimando al
 * messaggio. Il PDF non si conserva: l'originale resta nella casella. Nessun collegamento al messaggio.
 */
function EmailOrigin({ taxPayment }: { taxPayment: TaxPaymentDetailResponse }) {
  const checksum = shortChecksum(taxPayment.documentChecksum);
  return (
    <Card title="Arrivato per email" className="span-12" action={<ButtonLink href="/posta/letture" size="sm">Letture della posta</ButtonLink>}>
      <div className="ui-card-lead">
        <IconTile tone="blue" size="lg">
          <MailIcon size={26} />
        </IconTile>
        <p className="card-note">
          Importo e scadenza letti dal PDF vanno sempre controllati sul modello originale, nella casella di posta: il sistema li legge
          solo se certi, altrimenti restano da compilare. Il PDF non viene conservato: restano il nome, l&apos;impronta e il rimando al
          messaggio.
        </p>
      </div>
      <DataList
        items={[
          { label: 'Letto dalla posta il', value: formatDateTime(taxPayment.createdAt) },
          { label: 'Allegato', value: taxPayment.documentRef && <span className="ui-break mail-text">{taxPayment.documentRef}</span> },
          {
            label: 'Impronta del PDF',
            value: checksum && (
              <code className="gov-code" title={`SHA-256: ${taxPayment.documentChecksum ?? ''}`}>
                {checksum}
              </code>
            ),
          },
          { label: 'Messaggio', value: taxPayment.sourceRef && <code className="gov-code ui-break">{taxPayment.sourceRef}</code> },
        ]}
      />
    </Card>
  );
}

function TaxPaymentActions({
  taxPayment,
  gaps,
  today,
  editHref,
}: {
  taxPayment: TaxPaymentDetailResponse;
  gaps: readonly TaxPaymentGap[];
  today: string;
  editHref: string;
}) {
  const draft = taxPayment.status === 'draft';
  return (
    <div className="ui-close-actions">
      <p className="card-note">
        {draft
          ? "Una bozza non si paga: prima la controlli e la confermi, poi entra nello scadenzario come F24 da pagare."
          : 'Il pagamento lo esegui tu, fuori dal sistema: qui lo registri con la quietanza. Pagato e annullato sono definitivi.'}
      </p>
      <div className="ui-button-row">
        {draft && gaps.length > 0 ? (
          <>
            <Button variant="primary" size="sm" disabled aria-describedby="conferma-mancano">
              Conferma la bozza
            </Button>
            <ButtonLink href={editHref} size="sm">
              Completa la bozza
            </ButtonLink>
          </>
        ) : draft ? (
          <DialogButton
            label="Conferma la bozza"
            variant="primary"
            title="Conferma la bozza"
            description="Controlla che importo e scadenza coincidano con il PDF originale. Confermata, la bozza diventa un F24 da pagare ed entra nello scadenzario."
          >
            <ActionForm action={confirmTaxPayment.bind(null, taxPayment.id)} label="Conferma la bozza">
              <dl className="ui-dl">
                <div className="ui-dl-row">
                  <dt>Importo</dt>
                  <dd>
                    {formatOptionalAmount(taxPayment.amount, taxPayment.currency)}
                    <FieldMessage name="amount" />
                  </dd>
                </div>
                <div className="ui-dl-row">
                  <dt>Scadenza</dt>
                  <dd>
                    {formatDate(taxPayment.dueOn, 'long')}
                    <FieldMessage name="dueOn" />
                  </dd>
                </div>
              </dl>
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
            description={`${taxPayment.title} · ${formatOptionalAmount(taxPayment.amount, taxPayment.currency)}. Registra un pagamento già eseguito: l'F24 risulta pagato e la sua scadenza si chiude con la quietanza. Non si annulla.`}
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
          label={draft ? 'Annulla la bozza' : "Annulla l'F24"}
          variant="ghost"
          title={draft ? 'Annulla la bozza' : "Annulla l'F24"}
          description={
            draft
              ? "Per esempio se il PDF non era un F24 o è un doppione. L'annullamento è definitivo: la bozza resta nell'elenco come annullata."
              : "Per esempio se il commercialista lo ha sostituito con un modello corretto. L'annullamento è definitivo e la scadenza aperta si annulla."
          }
        >
          <ActionForm action={cancelTaxPayment.bind(null, taxPayment.id)} label={draft ? 'Annulla la bozza' : "Annulla l'F24"}>
            <FormActions>
              <SubmitButton pendingLabel="Attendi…">{draft ? 'Annulla la bozza' : "Annulla l'F24"}</SubmitButton>
              <DialogCancel>Indietro</DialogCancel>
            </FormActions>
          </ActionForm>
        </DialogButton>
      </div>
      {draft && gaps.length > 0 && (
        <p id="conferma-mancano" className="card-note">
          Per confermare {taxPaymentMissingText(gaps)}: completa la bozza dal modello originale.
        </p>
      )}
    </div>
  );
}
