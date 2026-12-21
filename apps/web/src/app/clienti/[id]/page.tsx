import type { ClientDetailResponse, ContactResponse, ContractResponse, InvoiceListResponse, ListResponse, OpportunityResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  ActionForm,
  CheckboxField,
  DialogButton,
  DialogCancel,
  FormActions,
  SubmitButton,
  TextField,
} from '../../../components/form';
import { ClientsIcon, ContractIcon, FunnelIcon, PlusIcon } from '../../../components/icons';
import { CounterpartyInvoices, counterpartyInvoicesQuery } from '../../../components/invoice-table';
import { contactEmailWithReason, FicEmailChoiceCard } from '../../../components/fic-email';
import { CounterpartyEmails } from '../../../components/outbound-emails';
import { ButtonLink, Card, type Column, DataList, DataTable, EmptyState, Notice, PageHeader, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { type ApiRead, apiGet } from '../../../lib/api-data';
import { CONTRACT_STATUS } from '../../../lib/accounting-labels';
import { CLIENT_KIND, CLIENT_STATUS, OPPORTUNITY_STAGE, outcomeMessage } from '../../../lib/crm-labels';
import { formatDate, formatDay, formatOptionalAmount } from '../../../lib/format';
import { ficEmailOutcome } from '../../../lib/fic-email-labels';
import type { SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { chooseFicEmail } from '../fic-email-actions';
import { addContact, makePrimaryContact, setClientStatus, updateContact } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Cliente · Iconweave OS' };

/** Trattative mostrate nella scheda; le altre si vedono nel CRM. */
const OPPORTUNITY_LIMIT = 20;

export default async function ClientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/clienti/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const [result, opportunities, contracts, invoices] = await Promise.all([
    apiGet<ClientDetailResponse>(`/clients/${encodeURIComponent(id)}`),
    apiGet<ListResponse<OpportunityResponse>>(`/opportunities?clientId=${encodeURIComponent(id)}&limit=${OPPORTUNITY_LIMIT}`),
    apiGet<ListResponse<ContractResponse>>(`/contracts?clientId=${encodeURIComponent(id)}&limit=${OPPORTUNITY_LIMIT}`),
    // Fatture emesse al cliente: le più recenti, con i totali di tutte (dall'API).
    apiGet<InvoiceListResponse>(counterpartyInvoicesQuery('client', id)),
  ]);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const client = result.data;
  const { esito } = await searchParams;
  const outcome = outcomeMessage(esito);
  const emailOutcome = ficEmailOutcome(esito);
  const status = CLIENT_STATUS[client.status];

  return (
    <WorkPage
      section="clienti"
      header={
        <PageHeader
          eyebrow={CLIENT_KIND[client.kind]}
          title={client.name}
          back={{ href: '/clienti', label: 'Clienti' }}
          meta={
            <>
              <Pill tone={status.tone}>{status.label}</Pill>
              {client.vatNumber && <span>P. IVA {client.vatNumber}</span>}
            </>
          }
          actions={
            <>
              <ButtonLink href={`${href}/modifica`}>Modifica</ButtonLink>
              <StatusAction client={client} />
            </>
          }
        />
      }
    >
      {outcome && <Notice>{outcome}</Notice>}
      {emailOutcome && <Notice tone={emailOutcome.tone}>{emailOutcome.text}</Notice>}
      <div className="grid">
        <FicEmailChoiceCard contact={client} action={chooseFicEmail.bind(null, 'clienti', client.id, 'scheda')} />
        <Card title="Dati" className="span-5">
          <DataList
            items={[
              { label: 'Codice fiscale', value: client.taxCode },
              { label: 'Codice SDI', value: client.sdiCode },
              { label: 'PEC', value: client.pec },
              { label: 'Email', value: contactEmailWithReason(client, client.ficClientId !== null) },
              { label: 'Telefono', value: client.phone && <a href={`tel:${client.phone}`}>{client.phone}</a> },
              { label: 'Indirizzo', value: addressLine(client) },
              { label: 'Paese', value: client.country },
              { label: 'Inserito il', value: formatDay(client.createdAt) },
            ]}
          />
        </Card>

        <Card
          title="Referenti"
          className="span-7"
          action={
            <DialogButton label="Aggiungi referente" title="Nuovo referente" description={`Referente di ${client.name}.`}>
              <ActionForm action={addContact.bind(null, client.id)} spec="contactCreate" label="Nuovo referente">
                <ContactFields />
                <FormActions>
                  <SubmitButton>Aggiungi</SubmitButton>
                  <DialogCancel />
                </FormActions>
              </ActionForm>
            </DialogButton>
          }
        >
          {client.contacts.length === 0 ? (
            <EmptyState icon={<ClientsIcon size={26} />} title="Nessun referente">
              Aggiungi la persona da contattare: il primo può diventare il referente principale.
            </EmptyState>
          ) : (
            <ul className="ui-list" aria-label="Referenti">
              {client.contacts.map((contact) => (
                <ContactRow key={contact.id} clientId={client.id} contact={contact} />
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Trattative"
          className="span-6 ui-card-fill"
          action={
            client.status === 'inactive' ? undefined : (
              <ButtonLink href={`/crm/trattative/nuova?cliente=${encodeURIComponent(client.id)}`} size="sm">
                <PlusIcon size={16} /> Nuova trattativa
              </ButtonLink>
            )
          }
        >
          <ClientOpportunities result={opportunities} />
        </Card>

        <Card
          title="Contratti"
          className="span-6 ui-card-fill"
          action={
            client.status === 'active' ? (
              <ButtonLink href={`/contratti/nuovo?cliente=${encodeURIComponent(client.id)}`} size="sm">
                <PlusIcon size={16} /> Nuovo contratto
              </ButtonLink>
            ) : undefined
          }
        >
          <ClientContracts result={contracts} active={client.status === 'active'} />
        </Card>

        <Card title="Fatture" className="span-12">
          <CounterpartyInvoices kind="client" id={client.id} result={invoices} />
        </Card>

        <Card title="Email" className="span-12">
          <CounterpartyEmails kind="cliente" id={client.id} />
        </Card>
      </div>
    </WorkPage>
  );
}

function addressLine(client: ClientDetailResponse): string | null {
  const place = [client.postalCode, client.city, client.province ? `(${client.province})` : null].filter(Boolean).join(' ');
  const line = [client.address, place].filter(Boolean).join(', ');
  return line || null;
}

/** Disattiva un cliente attivo o potenziale; riattiva un cliente disattivato. Si annulla con l'azione opposta. */
function StatusAction({ client }: { client: ClientDetailResponse }) {
  const target = client.status === 'inactive' ? 'active' : 'inactive';
  return (
    <ActionForm action={setClientStatus.bind(null, client.id)} label={target === 'inactive' ? 'Disattiva il cliente' : 'Riattiva il cliente'} className="ui-inline-form">
      <input type="hidden" name="status" value={target} />
      <SubmitButton variant="ghost" pendingLabel="Attendi…">
        {target === 'inactive' ? 'Disattiva' : 'Riattiva'}
      </SubmitButton>
    </ActionForm>
  );
}

function ContactFields({ contact }: { contact?: ContactResponse }) {
  return (
    <div className="ui-form-grid">
      <TextField name="fullName" label="Nome e cognome" required wide defaultValue={contact?.fullName} autoComplete="name" maxLength={200} />
      <TextField name="role" label="Ruolo" defaultValue={contact?.role} maxLength={120} />
      <TextField name="email" label="Email" type="email" defaultValue={contact?.email} autoComplete="email" />
      <TextField name="phone" label="Telefono" type="tel" defaultValue={contact?.phone} autoComplete="tel" maxLength={40} />
      {!contact?.isPrimary && (
        <CheckboxField name="isPrimary" label="Referente principale" hint="Il principale attuale, se c'è, smette di esserlo." />
      )}
    </div>
  );
}

function ContactRow({ clientId, contact }: { clientId: string; contact: ContactResponse }) {
  const detail = [contact.role, contact.email, contact.phone].filter(Boolean).join(' · ');
  return (
    <li className="ui-row ui-item ui-row-wrap">
      <span className="ui-item-text">
        <span className="ui-item-title">
          {contact.fullName} {contact.isPrimary && <Pill tone="accent">Principale</Pill>}
        </span>
        {detail && <span className="ui-item-detail">{detail}</span>}
      </span>
      <span className="ui-row-actions">
        {!contact.isPrimary && (
          <ActionForm action={makePrimaryContact.bind(null, clientId, contact.id)} label={`Rendi ${contact.fullName} referente principale`} className="ui-inline-form">
            <SubmitButton variant="ghost" size="sm" pendingLabel="Attendi…">
              Rendi principale
            </SubmitButton>
          </ActionForm>
        )}
        <DialogButton label="Modifica" title="Modifica referente" description={contact.fullName}>
          <ActionForm action={updateContact.bind(null, clientId, contact.id)} spec="contactUpdate" label={`Modifica ${contact.fullName}`}>
            <ContactFields contact={contact} />
            <FormActions>
              <SubmitButton>Salva</SubmitButton>
              <DialogCancel />
            </FormActions>
          </ActionForm>
        </DialogButton>
      </span>
    </li>
  );
}

function ClientOpportunities({ result }: { result: ApiRead<ListResponse<OpportunityResponse>> }) {
  if (result.kind !== 'ok') return <Notice tone="error">Trattative non disponibili: {result.kind === 'error' ? result.message : 'servizio non raggiungibile.'}</Notice>;
  if (result.data.items.length === 0) {
    return (
      <EmptyState icon={<FunnelIcon size={26} />} title="Nessuna trattativa">
        Le trattative del cliente compaiono qui, con la fase e il valore stimato.
      </EmptyState>
    );
  }
  const columns: ReadonlyArray<Column<OpportunityResponse>> = [
    {
      header: 'Trattativa',
      primary: true,
      cell: (opportunity) => (
        <Link href={`/crm/trattative/${opportunity.id}`} className="ui-row-link">
          {opportunity.title}
        </Link>
      ),
    },
    { header: 'Fase', cell: (o) => <Pill tone={OPPORTUNITY_STAGE[o.stage].tone}>{OPPORTUNITY_STAGE[o.stage].label}</Pill> },
    { header: 'Valore stimato', numeric: true, cell: (o) => formatOptionalAmount(o.estimatedValue, o.currency) },
    { header: 'Chiusura prevista', cell: (o) => formatDate(o.expectedCloseDate) },
  ];
  return (
    <>
      <DataTable caption="Trattative del cliente" rows={result.data.items} columns={columns} rowKey={(o) => o.id} />
      {result.data.total > result.data.items.length && (
        <p className="card-note">
          Mostrate le {result.data.items.length} più recenti di {result.data.total}.
        </p>
      )}
    </>
  );
}

function ClientContracts({ result, active }: { result: ApiRead<ListResponse<ContractResponse>>; active: boolean }) {
  if (result.kind !== 'ok') return <Notice tone="error">Contratti non disponibili: {result.kind === 'error' ? result.message : 'servizio non raggiungibile.'}</Notice>;
  if (result.data.items.length === 0) {
    return (
      <EmptyState icon={<ContractIcon size={26} />} title="Nessun contratto">
        {active ? 'Registra il contratto del cliente: con la data di fine, la scadenza entra nello scadenzario.' : 'Solo un cliente attivo riceve contratti nuovi.'}
      </EmptyState>
    );
  }
  const columns: ReadonlyArray<Column<ContractResponse>> = [
    {
      header: 'Contratto',
      primary: true,
      cell: (contract) => (
        <Link href={`/contratti/${contract.id}`} className="ui-row-link">
          {contract.code} — {contract.title}
        </Link>
      ),
    },
    { header: 'Stato', cell: (c) => <Pill tone={CONTRACT_STATUS[c.status].tone}>{CONTRACT_STATUS[c.status].label}</Pill> },
    { header: 'Fine', cell: (c) => formatDate(c.endsOn) },
    { header: 'Importo', numeric: true, cell: (c) => formatOptionalAmount(c.totalAmount, c.currency) },
  ];
  return (
    <>
      <DataTable caption="Contratti del cliente" rows={result.data.items} columns={columns} rowKey={(c) => c.id} />
      {result.data.total > result.data.items.length && (
        <p className="card-note">
          Mostrati {result.data.items.length} di {result.data.total}: <Link href="/contratti">tutti i contratti</Link>.
        </p>
      )}
    </>
  );
}
