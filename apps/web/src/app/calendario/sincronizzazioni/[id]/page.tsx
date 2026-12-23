import type { CalendarSyncRunResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LiveTopics } from '../../../../components/live-updates';
import { calendarDeadlineHref, SyncRunStatusPill } from '../../../../components/calendar';
import { Card, DataList, EmptyState, ItemRow, List, Notice, PageHeader, Pill } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import {
  CALENDAR_COUNT_LABELS,
  CALENDAR_OUTCOME,
  CALENDAR_TRIGGER,
  CALENDAR_WARNING,
  isActiveCalendarRun,
  isSeriousCalendarWarning,
} from '../../../../lib/calendar-labels';
import { formatDateTime } from '../../../../lib/format';
import { ruleText } from '../../../../lib/governance-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { isSystemSlept, systemSleptText } from '../../../../lib/system-sleep-labels';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sincronizzazione del calendario · Iconweave OS' };

export default async function CalendarRunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/calendario/sincronizzazioni/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<CalendarSyncRunResponse>(`/calendar/sync-runs/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const run = result.data;
  const active = isActiveCalendarRun(run.status);
  const number = (value: number) => new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(value);
  const outcome = run.outcomeCode === null ? null : CALENDAR_OUTCOME[run.outcomeCode];

  return (
    <WorkPage
      section="calendario"
      header={
        <PageHeader
          eyebrow="Sincronizzazione del calendario"
          title={formatDateTime(run.requestedAt)}
          back={{ href: '/calendario/sincronizzazioni', label: 'Sincronizzazioni' }}
          meta={
            <>
              <SyncRunStatusPill run={run} />
              <span>{CALENDAR_TRIGGER[run.trigger]}</span>
              <span>Agente {run.agentKey}</span>
            </>
          }
        />
      }
    >
      <LiveTopics topics={['calendar']} />
      {active && (
        <Notice tone="info">
          {run.status === 'queued'
            ? 'In coda: la esegue il worker appena libero. Se il worker non è avviato, resta in coda.'
            : 'In corso: i conteggi crescono man mano che il worker confronta le scadenze con il calendario.'}{' '}
          La pagina si aggiorna da sola.
        </Notice>
      )}
      {outcome !== null && isSystemSlept(run.outcomeCode) ? (
        <Notice tone="info">{systemSleptText(run.trigger)}</Notice>
      ) : (
        outcome !== null && (
          <Notice tone={run.status === 'skipped' ? 'info' : 'error'}>
            {outcome}
            {run.message && run.message !== outcome ? ` ${run.message}` : ''}
          </Notice>
        )
      )}
      <div className="grid">
        <Card title="Esecuzione" className="span-5">
          <DataList
            items={[
              { label: 'Stato', value: <SyncRunStatusPill run={run} /> },
              { label: 'Origine', value: CALENDAR_TRIGGER[run.trigger] },
              { label: 'Richiesta', value: formatDateTime(run.requestedAt) },
              { label: 'Iniziata', value: run.startedAt && formatDateTime(run.startedAt) },
              { label: 'Finita', value: run.finishedAt && formatDateTime(run.finishedAt) },
              { label: 'Codice dell’esito', value: run.outcomeCode && <code className="gov-code">{run.outcomeCode}</code> },
              {
                label: 'Regola del Governor',
                value: run.ruleCode && (
                  <span className="ui-cell-stack">
                    <code className="gov-code">{run.ruleCode}</code>
                    <span className="ui-item-detail">{ruleText(run.ruleCode)}</span>
                  </span>
                ),
              },
            ]}
          />
        </Card>

        <Card title="Conteggi" className="span-7">
          <dl className="inv-counts">
            {CALENDAR_COUNT_LABELS.map((item) => (
              <div key={item.key} className={run.counts[item.key] === 0 ? 'inv-count-zero' : undefined}>
                <dt>{item.label}</dt>
                <dd>{number(run.counts[item.key])}</dd>
              </div>
            ))}
          </dl>
          <p className="card-note">
            Le modifiche manuali ripristinate sono comprese negli eventi creati, aggiornati o annullati. Ogni scrittura è un&apos;azione a sé nel{' '}
            <Link href="/impostazioni/registro">registro delle azioni</Link>.
          </p>
          {run.status === 'failed' && (
            <p className="card-note">Sincronizzazione non completata: ciò che è stato scritto prima resta valido, perché ogni scrittura è a sé.</p>
          )}
        </Card>

        <Card title="Avvisi" className="span-12">
          <div id="avvisi" />
          {run.warnings.length === 0 ? (
            <EmptyState title="Nessun avviso">La sincronizzazione non ha segnalato nulla da controllare.</EmptyState>
          ) : (
            <List label="Avvisi della sincronizzazione">
              {run.warnings.map((warning, index) => (
                <ItemRow
                  key={`${warning.code}-${warning.deadlineId ?? ''}-${index}`}
                  title={CALENDAR_WARNING[warning.code] ?? warning.code}
                  detail={
                    <>
                      {warning.message}
                      {warning.deadlineId && (
                        <>
                          {' · '}
                          <Link href={calendarDeadlineHref(warning.deadlineId)}>Scadenza nel calendario</Link>
                        </>
                      )}
                    </>
                  }
                  trailing={<Pill tone={isSeriousCalendarWarning(warning.code) ? 'danger' : 'warning'}>{warning.code}</Pill>}
                />
              ))}
            </List>
          )}
        </Card>
      </div>
    </WorkPage>
  );
}
