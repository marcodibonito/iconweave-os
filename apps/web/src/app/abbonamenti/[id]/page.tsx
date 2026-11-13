import type { ContractResponse, SubscriptionDetailResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DeadlineItem, DeadlineList } from '../../../components/deadlines';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField, TextField } from '../../../components/form';
import { DeadlineIcon } from '../../../components/icons';
import { ButtonLink, Card, DataList, EmptyState, Notice, PageHeader, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { SUBSCRIPTION_DIRECTION, SUBSCRIPTION_PERIOD, SUBSCRIPTION_STATUS } from '../../../lib/accounting-labels';
import { apiToday } from '../../../lib/accounting-lookups';
import { outcomeMessage } from '../../../lib/crm-labels';
import { formatAmount, formatDate, formatDay } from '../../../lib/format';
import type { SearchParams } from '../../../lib/list-params';
import { clientNames, supplierNames } from '../../../lib/lookups';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { cancelSubscription, renewSubscription, resumeSubscription, suspendSubscription } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Abbonamento · Iconweave OS' };

export default async function SubscriptionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/abbonamenti/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<SubscriptionDetailResponse>(`/subscriptions/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const subscription = result.data;
  const sold = subscription.direction === 'sold';
  const cancelled = subscription.status === 'cancelled';
  const partyId = sold ? subscription.clientId : subscription.supplierId;
  const [names, contract, today] = await Promise.all([
    partyId ? (sold ? clientNames([partyId]) : supplierNames([partyId])) : Promise.resolve(new Map<string, string>()),
    subscription.contractId ? apiGet<ContractResponse>(`/contracts/${encodeURIComponent(subscription.contractId)}`) : Promise.resolve(null),
    apiToday(),
  ]);
  const partyName = partyId ? (names.get(partyId) ?? (sold ? 'Cliente' : 'Fornitore')) : null;
  const partyHref = partyId ? `${sold ? '/clienti' : '/fornitori'}/${partyId}` : null;
  const contractLabel = contract?.kind === 'ok' ? `${contract.data.code} — ${contract.data.title}` : 'Contratto';
  const status = SUBSCRIPTION_STATUS[subscription.status];
  const direction = SUBSCRIPTION_DIRECTION[subscription.direction];
  const esito = (await searchParams).esito;
  const outcome = outcomeMessage(esito);
  const renewed = esito === 'rinnovato' && !cancelled;

  return (
    <WorkPage
      section="abbonamenti"
      header={
        <PageHeader
          eyebrow={`Abbonamento ${direction.label.toLowerCase()}`}
          title={subscription.serviceName}
          back={{ href: `/abbonamenti${sold ? '' : '?verso=purchased'}`, label: 'Abbonamenti' }}
          meta={
            <>
              <Pill tone={direction.tone}>{direction.label}</Pill>
              <Pill tone={status.tone}>{status.label}</Pill>
              {partyHref && <Link href={partyHref}>{partyName}</Link>}
            </>
          }
          actions={cancelled ? undefined : <ButtonLink href={`${href}/modifica`}>Modifica</ButtonLink>}
        />
      }
    >
      {outcome && (
        <Notice>
          {outcome}
          {renewed && <> Prossimo rinnovo: {formatDate(subscription.nextRenewalOn, 'long')}.</>}
        </Notice>
      )}
      <div className="grid">
        <Card title="Dati" className="span-5">
          <DataList
            items={[
              { label: sold ? 'Cliente' : 'Fornitore', value: partyHref && <Link href={partyHref}>{partyName}</Link> },
              { label: 'Contratto', value: subscription.contractId && <Link href={`/contratti/${subscription.contractId}`}>{contractLabel}</Link> },
              { label: 'Periodicità', value: SUBSCRIPTION_PERIOD[subscription.period] },
              { label: 'Canone per periodo', value: `${formatAmount(subscription.amount, subscription.currency)} + IVA` },
              { label: 'Decorrenza', value: formatDate(subscription.startsOn, 'long') },
              { label: 'Prossimo rinnovo', value: cancelled ? null : formatDate(subscription.nextRenewalOn, 'long') },
              { label: 'Rinnovo automatico', value: subscription.autoRenew ? 'Sì' : 'No' },
              { label: 'Preavviso', value: subscription.renewalNoticeDays === null ? 'Predefinito' : `${subscription.renewalNoticeDays} giorni` },
              ...(cancelled ? [{ label: 'Disdetto il', value: formatDate(subscription.cancelledOn, 'long') }] : []),
              { label: 'Inserito il', value: formatDay(subscription.createdAt) },
            ]}
          />
          {!cancelled && <LifecycleActions subscription={subscription} />}
        </Card>

        <Card title="Scadenze dei rinnovi" className="span-7" action={<ButtonLink href="/scadenze?tipo=subscription_renewal" size="sm">Scadenzario</ButtonLink>}>
          {subscription.deadlines.length === 0 ? (
            <EmptyState icon={<DeadlineIcon size={26} />} title="Nessuna scadenza">
              Il rinnovo di un abbonamento attivo o sospeso entra nello scadenzario.
            </EmptyState>
          ) : (
            <DeadlineList label="Scadenze dei rinnovi">
              {[...subscription.deadlines].reverse().map((deadline) => (
                <DeadlineItem key={deadline.id} deadline={deadline} today={today} compact />
              ))}
            </DeadlineList>
          )}
        </Card>
      </div>
    </WorkPage>
  );
}

/** Rinnovo, sospensione, ripresa, disdetta: decisioni prese fuori dal sistema, che qui si registrano. */
function LifecycleActions({ subscription }: { subscription: SubscriptionDetailResponse }) {
  const active = subscription.status === 'active';
  return (
    <div className="ui-close-actions">
      <p className="card-note">
        Rinnovare, sospendere e disdire sono decisioni tue, prese con {subscription.direction === 'sold' ? 'il cliente' : 'il fornitore'}: qui le
        registri. La disdetta è definitiva.
      </p>
      <div className="ui-button-row">
        {active && (
          <DialogButton
            label="Registra il rinnovo"
            variant="primary"
            title="Registra il rinnovo"
            description={`Rinnovo corrente: ${formatDate(subscription.nextRenewalOn, 'long')}. La sua scadenza si chiude con l'evidenza (non si annulla) e se ne apre una nuova alla data successiva, calcolata dal sistema e mostrata dopo la registrazione.`}
          >
            <ActionForm action={renewSubscription.bind(null, subscription.id)} spec="subscriptionRenew" label="Registra il rinnovo">
              <input type="hidden" name="renewalOn" value={subscription.nextRenewalOn} />
              <TextAreaField name="evidence" label="Evidenza del rinnovo" required rows={3} maxLength={1000} hint="Per esempio: fattura del fornitore n. 123, ordine confermato, rinnovo firmato." />
              <FormActions>
                <SubmitButton pendingLabel="Attendi…">Registra il rinnovo</SubmitButton>
                <DialogCancel />
              </FormActions>
            </ActionForm>
          </DialogButton>
        )}
        {active ? (
          <DialogButton label="Registra la sospensione" title="Registra la sospensione" description="L'abbonamento risulta sospeso: la scadenza del rinnovo resta. Si può riprendere.">
            <ActionForm action={suspendSubscription.bind(null, subscription.id)} label="Registra la sospensione">
              <FormActions>
                <SubmitButton pendingLabel="Attendi…">Conferma</SubmitButton>
                <DialogCancel />
              </FormActions>
            </ActionForm>
          </DialogButton>
        ) : (
          <DialogButton label="Registra la ripresa" variant="primary" title="Registra la ripresa" description="L'abbonamento torna attivo.">
            <ActionForm action={resumeSubscription.bind(null, subscription.id)} label="Registra la ripresa">
              <FormActions>
                <SubmitButton pendingLabel="Attendi…">Conferma</SubmitButton>
                <DialogCancel />
              </FormActions>
            </ActionForm>
          </DialogButton>
        )}
        <DialogButton
          label="Registra la disdetta"
          variant="ghost"
          title="Registra la disdetta"
          description="La disdetta è definitiva: l'abbonamento non si modifica più e le sue scadenze aperte si annullano. Il sistema non invia nessuna disdetta: registra quella che hai già comunicato."
        >
          <ActionForm action={cancelSubscription.bind(null, subscription.id)} spec="subscriptionCancel" label="Registra la disdetta">
            <TextField name="cancelledOn" label="Disdetto il" type="date" hint="Vuoto: oggi." />
            <FormActions>
              <SubmitButton pendingLabel="Attendi…">Registra la disdetta</SubmitButton>
              <DialogCancel />
            </FormActions>
          </ActionForm>
        </DialogButton>
      </div>
    </div>
  );
}
