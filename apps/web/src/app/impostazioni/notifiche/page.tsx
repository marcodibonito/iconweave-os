import {
  type ListResponse,
  NOTIFICATION_KIND_VALUES,
  NOTIFICATION_STATUSES,
  type NotificationConnectionResponse,
  type NotificationResponse,
  type NotificationSettingsResponse,
  type NotificationSummaryResponse,
} from '@iconweave/contracts';
import { AutoRefresh } from '../../../components/auto-refresh';
import { BellIcon } from '../../../components/icons';
import { NotificationSettingsForm } from '../../../components/notification-settings-form';
import { ConnectionFacts, ConnectionSteps, NoticesTable, TelegramLimits, TestPanel } from '../../../components/notifications';
import { Card, EmptyState, FilterLinks, Notice, Pagination, Pill, type StatTile, StatTiles } from '../../../components/ui';
import { apiGet } from '../../../lib/api-data';
import { countLabel, formatDateTime } from '../../../lib/format';
import { apiListQuery, listHref, type ListParams, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { readSettingsOutcome, SETTINGS_OUTCOMES } from '../../../lib/notification-forms';
import { changesSoon, connectionHeadline, NOTIFICATION_FILTERS, NOTIFICATION_KIND, NOTIFICATION_STATUS_FILTER } from '../../../lib/notification-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { saveNotificationSettings } from './actions';
import { SettingsFrame } from '../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Notifiche · Impostazioni · Iconweave OS' };

const BASE = '/impostazioni/notifiche';

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const params = readListParams(search, NOTIFICATION_FILTERS);
  // L'API non ha ricerca testuale.
  params.q = '';
  const [connection, settings, summary, notices, tests] = await Promise.all([
    apiGet<NotificationConnectionResponse>('/notifications/connection'),
    apiGet<NotificationSettingsResponse>('/notifications/settings'),
    apiGet<NotificationSummaryResponse>('/notifications/summary'),
    apiGet<ListResponse<NotificationResponse>>(`/notifications${apiListQuery(params, NOTIFICATION_FILTERS)}`),
    // L'ultima prova chiesta (l'elenco va dalla più recente): dice se ce n'è una in attesa e com'è andata.
    apiGet<ListResponse<NotificationResponse>>('/notifications?kind=test&limit=1'),
  ]);
  if (connection.kind === 'unreachable' || notices.kind === 'unreachable' || notices.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const now = new Date();
  const latestTest = tests.kind === 'ok' ? (tests.data.items[0] ?? null) : null;
  const outcome = readSettingsOutcome(search.esito);
  // Si aggiorna da sola finché la prova o un avviso della pagina sta per partire: lo stato cambia senza una tua decisione.
  const refreshing =
    (latestTest !== null && changesSoon(latestTest)) || (notices.kind === 'ok' && notices.data.items.some((notice) => changesSoon(notice)));
  const headline = connection.kind === 'ok' ? connectionHeadline(connection.data) : null;

  return (
    <SettingsFrame
      tab="notifiche"
      title="Notifiche Telegram"
      meta={
        headline ? (
          <>
            <Pill tone={headline.tone}>{headline.label}</Pill>
            <span>Avvisi al proprietario, a nome dell&apos;agente notifier</span>
          </>
        ) : undefined
      }
    >
      <AutoRefresh active={refreshing} />
      {outcome && <Notice tone={SETTINGS_OUTCOMES[outcome].tone}>{SETTINGS_OUTCOMES[outcome].text}</Notice>}
      {connection.kind === 'ok' && connection.data.reconfigureRequired && (
        <p className="gov-uncertain gov-uncertain-on" role="alert">
          <strong>Il bot va riconfigurato.</strong> Telegram ha rifiutato l&apos;invio
          {connection.data.reconfigureAt ? ` il ${formatDateTime(connection.data.reconfigureAt)}` : ''}: finché non lo riconfiguri le
          notifiche non partono. Che cosa fare è nel passo «Bot funzionante» qui sotto.
        </p>
      )}
      <div className="grid">
        <Card title="Che cosa Telegram non fa" className="span-5">
          <TelegramLimits />
        </Card>

        <Card title="Stato del collegamento" className={connection.kind === 'ok' && connection.data.reconfigureRequired ? 'span-7 gov-attention' : 'span-7'}>
          {connection.kind === 'ok' ? (
            <>
              <ConnectionSteps connection={connection.data} />
              <ConnectionFacts connection={connection.data} />
            </>
          ) : (
            <Notice tone="error">{connection.kind === 'error' ? connection.message : 'Stato del collegamento non disponibile.'}</Notice>
          )}
        </Card>

        <Card title="Notifica di prova" className="span-5">
          {connection.kind === 'ok' ? (
            <TestPanel connection={connection.data} latestTest={latestTest} now={now} />
          ) : (
            <Notice tone="error">Senza lo stato del collegamento la prova non si può chiedere.</Notice>
          )}
        </Card>

        <Card title="Preferenze" className="span-7" action={settings.kind === 'ok' ? <SettingsPill settings={settings.data} /> : undefined}>
          {settings.kind === 'ok' ? (
            <>
              <p className="card-note">
                {settings.data.isDefault
                  ? 'Valgono i valori predefiniti: non le hai mai salvate.'
                  : `Versione ${settings.data.version}${settings.data.updatedAt ? `, salvata il ${formatDateTime(settings.data.updatedAt)}` : ''}.`}{' '}
                Gli avvisi maturati di notte arrivano insieme, in un messaggio solo, alla fine del silenzio.
              </p>
              <NotificationSettingsForm key={settings.data.version} settings={settings.data} action={saveNotificationSettings} />
            </>
          ) : (
            <Notice tone="error">{settings.kind === 'error' ? settings.message : 'Preferenze non disponibili: riprova più tardi.'}</Notice>
          )}
        </Card>

        <Card title="Avvisi" className="span-12">
          {summary.kind === 'ok' && <SummaryTiles summary={summary.data} params={params} />}
          <div className="ui-toolbar">
            <FilterLinks
              label="Filtra per tipo"
              items={[
                { label: 'Tutti i tipi', href: listHref(BASE, params, { filters: { tipo: undefined } }), active: !params.filters.tipo },
                ...NOTIFICATION_KIND_VALUES.map((value) => ({
                  label: NOTIFICATION_KIND[value],
                  href: listHref(BASE, params, { filters: { tipo: value } }),
                  active: params.filters.tipo === value,
                })),
              ]}
            />
            <FilterLinks
              label="Filtra per stato"
              items={[
                { label: 'Tutti gli stati', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !params.filters.stato },
                ...NOTIFICATION_STATUSES.map((value) => ({
                  label: NOTIFICATION_STATUS_FILTER[value],
                  href: listHref(BASE, params, { filters: { stato: value } }),
                  active: params.filters.stato === value,
                })),
              ]}
            />
          </div>
          {notices.kind === 'error' ? (
            <Notice tone="error">{notices.message}</Notice>
          ) : notices.data.items.length === 0 ? (
            <EmptyState icon={<BellIcon size={26} />} title={params.filters.tipo || params.filters.stato ? 'Nessun avviso con questi filtri' : 'Nessun avviso'}>
              {params.filters.tipo || params.filters.stato
                ? 'Togli i filtri per vedere tutti gli avvisi.'
                : 'Gli avvisi nascono dal controllo del worker, ogni minuto, quando le notifiche sono configurate: qui compare ognuno, con che fine ha fatto.'}
            </EmptyState>
          ) : (
            <NoticesBody data={notices.data} params={params} now={now} />
          )}
        </Card>
      </div>
    </SettingsFrame>
  );
}

function SettingsPill({ settings }: { settings: NotificationSettingsResponse }) {
  return settings.isDefault ? <Pill tone="neutral">Predefinite</Pill> : <Pill tone="success">Versione {settings.version}</Pill>;
}

function SummaryTiles({ summary, params }: { summary: NotificationSummaryResponse; params: ListParams }) {
  const to = (stato: string) => listHref(BASE, params, { filters: { stato, tipo: undefined } });
  const items: StatTile[] = [
    {
      label: 'In attesa o in invio',
      value: summary.waiting,
      detail: summary.blocked > 0 ? `${countLabel(summary.blocked, 'fermo', 'fermi')}: permesso o configurazione` : 'Nessuno fermo',
      href: to('pending'),
      tone: summary.blocked > 0 ? 'danger' : 'neutral',
      active: params.filters.stato === 'pending',
    },
    { label: 'Esito incerto', value: summary.uncertain, detail: 'Da chiarire nel registro', href: to('uncertain'), tone: summary.uncertain > 0 ? 'danger' : 'neutral', active: params.filters.stato === 'uncertain' },
    {
      label: 'Non inviati negli ultimi 7 giorni',
      value: summary.failedRecent,
      detail: 'Il filtro mostra tutti i non inviati',
      href: to('failed'),
      tone: summary.failedRecent > 0 ? 'orange' : 'neutral',
      active: params.filters.stato === 'failed',
    },
  ];
  return <StatTiles items={items} label="Avvisi in numeri" />;
}

function NoticesBody({ data, params, now }: { data: ListResponse<NotificationResponse>; params: ListParams; now: Date }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <NoticesTable rows={data.items} now={now} caption="Avvisi, dal più recente" />
      <Pagination {...summary} />
    </>
  );
}
