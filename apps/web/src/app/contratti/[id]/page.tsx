import { type ContractDetailResponse, EDITABLE_CONTRACT_STATUSES, type SubscriptionResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DeadlineItem, DeadlineList } from '../../../components/deadlines';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextField } from '../../../components/form';
import { DeadlineIcon, PlusIcon, RepeatIcon } from '../../../components/icons';
import { ButtonLink, Card, type Column, DataList, DataTable, EmptyState, Notice, PageHeader, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { CONTRACT_KIND, CONTRACT_STATUS, contractMoves, SUBSCRIPTION_PERIOD, SUBSCRIPTION_STATUS } from '../../../lib/accounting-labels';
import { apiToday } from '../../../lib/accounting-lookups';
import { outcomeMessage } from '../../../lib/crm-labels';
import { formatAmount, formatDate, formatDay, formatOptionalAmount } from '../../../lib/format';
import type { SearchParams } from '../../../lib/list-params';
import { clientNames } from '../../../lib/lookups';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { setContractStatus } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Contratto · Iconweave OS' };

export default async function ContractPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/contratti/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<ContractDetailResponse>(`/contracts/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const contract = result.data;
  const [names, today] = await Promise.all([clientNames([contract.clientId]), apiToday()]);
  const clientName = names.get(contract.clientId) ?? 'Cliente';
  const editable = EDITABLE_CONTRACT_STATUSES.includes(contract.status);
  const status = CONTRACT_STATUS[contract.status];
  const outcome = outcomeMessage((await searchParams).esito);
  const moves = contractMoves(contract.status);

  return (
    <WorkPage
      section="contratti"
      header={
        <PageHeader
          eyebrow={`Contratto ${contract.code}`}
          title={contract.title}
          back={{ href: '/contratti', label: 'Contratti' }}
          meta={
            <>
              <Pill tone={status.tone}>{status.label}</Pill>
              <Link href={`/clienti/${contract.clientId}`}>{clientName}</Link>
              <span>{CONTRACT_KIND[contract.kind]}</span>
            </>
          }
          actions={editable ? <ButtonLink href={`${href}/modifica`}>Modifica</ButtonLink> : undefined}
        />
      }
    >
      {outcome && <Notice>{outcome}</Notice>}
      <div className="grid">
        <Card title="Dati" className="span-5">
          <DataList
            items={[
              { label: 'Cliente', value: <Link href={`/clienti/${contract.clientId}`}>{clientName}</Link> },
              { label: 'Firmato il', value: formatDate(contract.signedOn, 'long') },
              { label: 'Decorrenza', value: formatDate(contract.startsOn, 'long') },
              { label: 'Data di fine', value: formatDate(contract.endsOn, 'long') },
              { label: 'Rinnovo automatico', value: contract.autoRenew ? 'Sì' : 'No' },
              { label: 'Preavviso', value: contract.renewalNoticeDays === null ? 'Predefinito' : `${contract.renewalNoticeDays} giorni` },
              { label: 'Importo totale', value: formatOptionalAmount(contract.totalAmount, contract.currency) },
              { label: 'Documento', value: contract.documentRef && <span className="ui-break">{contract.documentRef}</span> },
              { label: 'Offerta', value: contract.proposalId ? 'Collegata' : null },
              { label: 'Inserito il', value: formatDay(contract.createdAt) },
            ]}
          />
          {moves.length > 0 && (
            <div className="ui-close-actions">
              <p className="card-note">
                Firma, sospensione e cessazione avvengono fuori dal sistema: qui registri l&apos;esito. Cessato e scaduto sono stati finali.
              </p>
              <div className="ui-button-row">
                {moves.map((move) => (
                  <DialogButton
                    key={move.status}
                    label={move.label}
                    variant={move.status === 'active' ? 'primary' : 'secondary'}
                    title={move.label}
                    description={move.confirm}
                  >
                    <ActionForm action={setContractStatus.bind(null, contract.id)} spec="contractStatus" label={move.label}>
                      <input type="hidden" name="status" value={move.status} />
                      {move.askSignedOn && (
                        <TextField name="signedOn" label="Firmato il" type="date" required={!contract.signedOn} defaultValue={contract.signedOn ?? today} />
                      )}
                      {move.status === 'expired' && !contract.endsOn && (
                        <p className="ui-hint">Il contratto non ha la data di fine: indicala prima con &quot;Modifica&quot;.</p>
                      )}
                      <FormActions>
                        <SubmitButton pendingLabel="Attendi…">Conferma</SubmitButton>
                        <DialogCancel />
                      </FormActions>
                    </ActionForm>
                  </DialogButton>
                ))}
              </div>
            </div>
          )}
        </Card>

        <Card
          title="Scadenze del contratto"
          className="span-7"
          action={<ButtonLink href="/scadenze?tipo=contract_renewal" size="sm">Scadenzario</ButtonLink>}
        >
          {contract.deadlines.length === 0 ? (
            <EmptyState icon={<DeadlineIcon size={26} />} title="Nessuna scadenza">
              Un contratto attivo o sospeso con la data di fine ha la sua scadenza a quella data.
            </EmptyState>
          ) : (
            <DeadlineList label="Scadenze del contratto">
              {contract.deadlines.map((deadline) => (
                <DeadlineItem key={deadline.id} deadline={deadline} today={today} compact />
              ))}
            </DeadlineList>
          )}
        </Card>

        <Card
          title="Abbonamenti collegati"
          className="span-12"
          action={
            editable ? (
              <ButtonLink href={`/abbonamenti/nuovo?verso=sold&contratto=${encodeURIComponent(contract.id)}`} size="sm">
                <PlusIcon size={16} /> Nuovo abbonamento venduto
              </ButtonLink>
            ) : undefined
          }
        >
          <LinkedSubscriptions subscriptions={contract.subscriptions} />
        </Card>
      </div>
    </WorkPage>
  );
}

function LinkedSubscriptions({ subscriptions }: { subscriptions: SubscriptionResponse[] }) {
  if (subscriptions.length === 0) {
    return (
      <EmptyState icon={<RepeatIcon size={26} />} title="Nessun abbonamento">
        I servizi in abbonamento venduti con questo contratto compaiono qui, con il prossimo rinnovo.
      </EmptyState>
    );
  }
  const columns: ReadonlyArray<Column<SubscriptionResponse>> = [
    {
      header: 'Servizio',
      primary: true,
      cell: (s) => (
        <Link href={`/abbonamenti/${s.id}`} className="ui-row-link">
          {s.serviceName}
        </Link>
      ),
    },
    { header: 'Periodicità', cell: (s) => SUBSCRIPTION_PERIOD[s.period] },
    { header: 'Canone', numeric: true, cell: (s) => formatAmount(s.amount, s.currency) },
    { header: 'Prossimo rinnovo', cell: (s) => (s.status === 'cancelled' ? '—' : formatDate(s.nextRenewalOn)) },
    { header: 'Stato', cell: (s) => <Pill tone={SUBSCRIPTION_STATUS[s.status].tone}>{SUBSCRIPTION_STATUS[s.status].label}</Pill> },
  ];
  return <DataTable caption="Abbonamenti collegati al contratto" rows={subscriptions} columns={columns} rowKey={(s) => s.id} />;
}
