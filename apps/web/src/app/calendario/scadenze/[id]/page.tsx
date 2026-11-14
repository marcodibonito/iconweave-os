import type { CalendarDeadlineStatusResponse, DeadlineResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { calendarRunHref, EventStatePill, LedgerLink } from '../../../../components/calendar';
import { DeadlineStatePill } from '../../../../components/deadlines';
import { ButtonLink, Card, DataList, Notice, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { DEADLINE_KIND, originHref } from '../../../../lib/accounting-labels';
import { apiGet } from '../../../../lib/api-data';
import { CALENDAR_EVENT_STATE, CALENDAR_MANUAL_CHANGE, deadlineErrorText, writtenStateText } from '../../../../lib/calendar-labels';
import { monthHref, monthOfDate } from '../../../../lib/calendar-view';
import { dayHref } from '../../../../lib/deadline-params';
import { formatDate, formatDateTime } from '../../../../lib/format';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Scadenza nel calendario · Iconweave OS' };

export default async function CalendarDeadlinePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/calendario/scadenze/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const [status, deadline] = await Promise.all([
    apiGet<CalendarDeadlineStatusResponse>(`/calendar/deadlines/${encodeURIComponent(id)}`),
    apiGet<DeadlineResponse>(`/deadlines/${encodeURIComponent(id)}`),
  ]);
  if (status.kind === 'not-found') notFound();
  if (status.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const item = status.data;
  const origin = deadline.kind === 'ok' ? originHref(deadline.data.origin) : null;
  const state = CALENDAR_EVENT_STATE[item.state];

  return (
    <WorkPage
      section="calendario"
      header={
        <PageHeader
          eyebrow="Scadenza nel calendario"
          title={item.title}
          back={{ href: monthHref(monthOfDate(item.dueOn)), label: 'Calendario' }}
          meta={
            <>
              <EventStatePill item={item} />
              {deadline.kind === 'ok' && <DeadlineStatePill deadline={deadline.data} />}
              <span>{DEADLINE_KIND[item.kind]}</span>
              <span>{formatDate(item.dueOn, 'long')}</span>
            </>
          }
          actions={
            <>
              {origin && (
                <ButtonLink href={origin} size="sm">
                  Record d&apos;origine
                </ButtonLink>
              )}
              <ButtonLink href={dayHref(item.dueOn)} size="sm" variant="secondary">
                Nello scadenzario
              </ButtonLink>
            </>
          }
        />
      }
    >
      <Notice tone={item.state === 'uncertain' || item.state === 'error' ? 'error' : 'info'}>
        {state.text} Fa fede lo scadenzario: per cambiare questa scadenza si agisce nel sistema, non in Google.
      </Notice>
      {deadline.kind !== 'ok' && <Notice tone="error">Dati della scadenza non disponibili: lo stato dell&apos;evento resta quello qui sotto.</Notice>}
      <div className="grid">
        <Card title="Evento atteso" className="span-6">
          <DataList
            items={[
              {
                label: 'Sul calendario',
                value: item.eventExpected
                  ? 'Deve esserci: la scadenza è aperta.'
                  : 'Deve essere annullato: la scadenza è chiusa o annullata.',
              },
              {
                label: 'Evento',
                value: item.eventExpected ? `Giornata intera del ${formatDate(item.dueOn, 'long')}, «${item.title}», senza invitati` : null,
              },
              { label: 'Calendario', value: 'Solo quello dedicato alle scadenze' },
              { label: 'Identificativo dell’evento', value: <code className="gov-code">{item.eventId}</code> },
            ]}
          />
          <p className="card-note">L&apos;identificativo si ricava dalla scadenza: è lo stesso a ogni sincronizzazione, così non nascono doppioni.</p>
        </Card>

        <Card title="Ultima scrittura" className="span-6">
          <DataList
            items={[
              { label: 'Stato', value: <EventStatePill item={item} /> },
              { label: 'Ultimo stato scritto', value: writtenStateText(item.writtenState) },
              { label: 'Scritto', value: item.writtenAt && formatDateTime(item.writtenAt) },
              { label: 'Azione', value: <LedgerLink ledgerId={item.ledgerId} ledgerStatus={item.ledgerStatus} /> },
              {
                label: 'Sincronizzazione',
                value: item.lastRunId && (
                  <Link href={calendarRunHref(item.lastRunId)} className="ui-row-link">
                    Ultima che l&apos;ha toccata
                  </Link>
                ),
              },
            ]}
          />
          {item.state === 'uncertain' && (
            <p className="card-note">
              Esito incerto: il sistema non riprova la scrittura. Alla prossima sincronizzazione legge l&apos;evento, che fa da prova, e chiude
              l&apos;esito; la prova resta nella scheda dell&apos;azione nel registro.
            </p>
          )}
        </Card>

        <Card title="Modifica fatta a mano" className="span-6">
          {item.manualChange ? (
            <DataList
              items={[
                { label: 'Rilevata', value: CALENDAR_MANUAL_CHANGE[item.manualChange.kind].label },
                { label: 'Che cosa', value: CALENDAR_MANUAL_CHANGE[item.manualChange.kind].text },
                { label: 'Quando', value: formatDateTime(item.manualChange.detectedAt) },
              ]}
            />
          ) : (
            <p className="card-note">Nessuna modifica fatta a mano in Google rilevata su questo evento.</p>
          )}
        </Card>

        <Card title="Errore" className="span-6">
          {item.error ? (
            <DataList
              items={[
                { label: 'Codice', value: <code className="gov-code">{item.error.code}</code> },
                { label: 'Significato', value: deadlineErrorText(item.error.code) },
                { label: 'Dettaglio', value: item.error.message !== deadlineErrorText(item.error.code) ? item.error.message : null },
              ]}
            />
          ) : (
            <p className="card-note">Nessun errore registrato.</p>
          )}
        </Card>
      </div>
    </WorkPage>
  );
}
