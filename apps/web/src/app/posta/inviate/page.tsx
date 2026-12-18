import { type ListResponse, type MailSendConnectionResponse, OUTBOUND_EMAIL_ORIGINS, OUTBOUND_EMAIL_STATE_FILTERS, type OutboundEmailResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { ConnectionBanner } from '../../../components/connections';
import { LiveTopics } from '../../../components/live-updates';
import { MailIcon } from '../../../components/icons';
import { MailTabs } from '../../../components/mail';
import { OutboundEmailsTable, SendConnectionStatus } from '../../../components/outbound-emails';
import { ButtonLink, Card, EmptyState, FilterLinks, Notice, PageHeader, Pagination } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { getConnections } from '../../../lib/connection-data';
import { apiListQuery, listHref, type ListParams, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { COUNTERPARTY_FILTER_PARAMS, OUTBOUND_ORIGIN, OUTBOUND_STATE_FILTER, outboundFilters } from '../../../lib/outbound-email-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Email in uscita · Iconweave OS' };

const BASE = '/posta/inviate';

export default async function OutboundEmailsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const filters = outboundFilters(search);
  const params = readListParams(search, filters);
  // L'API non ha ricerca testuale.
  params.q = '';
  const [emails, connection, connections] = await Promise.all([
    apiGet<ListResponse<OutboundEmailResponse>>(`/outbound-emails${apiListQuery(params, filters)}`),
    apiGet<MailSendConnectionResponse>('/mail/send-connection'),
    getConnections(),
  ]);
  if (emails.kind === 'unreachable' || emails.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const origin = params.filters.origine;
  const state = params.filters.stato;
  const counterparty = COUNTERPARTY_FILTER_PARAMS.find((name) => params.filters[name] !== undefined);
  const first = emails.kind === 'ok' ? emails.data.items[0] : undefined;
  const counterpartyName = counterparty === 'trattativa' ? first?.proposal?.opportunityTitle : counterparty ? first?.counterparty.name : undefined;
  const withoutCounterparty = Object.fromEntries(COUNTERPARTY_FILTER_PARAMS.map((name) => [name, undefined]));

  return (
    <WorkPage
      section="posta"
      header={
        <PageHeader
          eyebrow="Giornata · posta in uscita, con il tuo consenso"
          title="Email in uscita"
          meta={
            <>
              <span>Email scritte da te, solleciti e offerte: ognuna parte solo dopo il tuo consenso sul testo esatto.</span>
              <MailTabs active="sent" />
            </>
          }
          actions={<ButtonLink href="/posta/solleciti">Solleciti</ButtonLink>}
        />
      }
    >
      <LiveTopics topics={['mail', 'approvals', 'ledger']} />
      <ConnectionBanner connections={connections} only={['mail_send']} />
      <div className="grid">
        <Card title="Collegamento d'invio" className="span-12">
          {connection.kind === 'ok' ? (
            <SendConnectionStatus connection={connection.data} />
          ) : (
            <Notice tone="error">Stato del collegamento d&apos;invio non disponibile: riprova più tardi.</Notice>
          )}
        </Card>

        <Card title="Email" className="span-12">
          <p className="card-note">
            Per scrivere apri la scheda di un <Link href="/clienti">cliente</Link>, di un <Link href="/crm">lead</Link> o di un{' '}
            <Link href="/fornitori">fornitore</Link> e usa «Scrivi una email»; per inviare un&apos;offerta, «Prepara l&apos;invio» dalla versione nella
            scheda della <Link href="/crm/trattative">trattativa</Link>. Oggetto e testo si mostrano come testo semplice.
          </p>
          {counterparty && (
            <Notice tone="info">
              {counterparty === 'trattativa' ? 'Solo le email delle offerte della trattativa ' : 'Solo le email verso '}
              {counterpartyName ? <span className="mail-text">{counterpartyName}</span> : counterparty === 'trattativa' ? 'scelta' : 'il record scelto'}
              {counterparty === 'cliente' ? ' e i suoi referenti' : ''}.{' '}
              <Link href={listHref(BASE, params, { filters: withoutCounterparty })}>Mostra tutte</Link>
            </Notice>
          )}
          <div className="ui-toolbar">
            <FilterLinks
              label="Filtra per origine"
              items={[
                { label: 'Tutte', href: listHref(BASE, params, { filters: { origine: undefined } }), active: !origin },
                ...OUTBOUND_EMAIL_ORIGINS.map((value) => ({
                  label: OUTBOUND_ORIGIN[value].label,
                  href: listHref(BASE, params, { filters: { origine: value } }),
                  active: origin === value,
                })),
              ]}
            />
            <FilterLinks
              label="Filtra per stato"
              items={[
                { label: 'Tutti gli stati', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !state },
                ...OUTBOUND_EMAIL_STATE_FILTERS.map((value) => ({
                  label: OUTBOUND_STATE_FILTER[value],
                  href: listHref(BASE, params, { filters: { stato: value } }),
                  active: state === value,
                })),
              ]}
            />
          </div>
          {emails.kind === 'error' ? (
            <Notice tone="error">{emails.message}</Notice>
          ) : emails.data.items.length === 0 ? (
            <EmptyState icon={<MailIcon size={26} />} title={origin || state || counterparty ? 'Nessuna email con questi filtri' : 'Nessuna email in uscita'}>
              {origin || state || counterparty
                ? 'Togli i filtri per vedere tutte le email.'
                : 'Le email che scrivi dalle schede e i solleciti che prepari compaiono qui, con lo stato: in attesa del tuo consenso, inviate o non partite.'}
            </EmptyState>
          ) : (
            <EmailsBody data={emails.data} params={params} />
          )}
        </Card>
      </div>
    </WorkPage>
  );
}

function EmailsBody({ data, params }: { data: ListResponse<OutboundEmailResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <OutboundEmailsTable rows={data.items} caption="Email in uscita, dalla più recente" />
      <Pagination {...summary} />
    </>
  );
}
