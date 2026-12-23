import type { MailRunResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LiveTopics } from '../../../../components/live-updates';
import { MailRunStatusPill } from '../../../../components/mail';
import { ButtonLink, Card, DataList, EmptyState, ItemRow, List, Notice, PageHeader, Pill } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { formatDateTime } from '../../../../lib/format';
import { ruleText } from '../../../../lib/governance-labels';
import {
  isActiveMailRun,
  isF24Warning,
  isInfoWarning,
  MAIL_COUNT_LABELS,
  MAIL_OUTCOME,
  MAIL_PURPOSE,
  MAIL_TRIGGER,
  MAIL_WARNING,
  messageRefLabel,
} from '../../../../lib/mail-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { isSystemSlept, systemSleptText } from '../../../../lib/system-sleep-labels';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Lettura della posta · Iconweave OS' };

export default async function MailRunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/posta/letture/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<MailRunResponse>(`/mail/imports/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const run = result.data;
  const active = isActiveMailRun(run.status);
  const number = (value: number) => new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(value);
  const outcome = run.outcomeCode === null ? null : MAIL_OUTCOME[run.outcomeCode];

  return (
    <WorkPage
      section="posta"
      header={
        <PageHeader
          eyebrow={`${MAIL_PURPOSE[run.purpose].label} della posta`}
          title={formatDateTime(run.requestedAt)}
          back={{ href: '/posta/letture', label: 'Letture' }}
          meta={
            <>
              <MailRunStatusPill run={run} />
              <span>{MAIL_TRIGGER[run.trigger]}</span>
              <span>Agente {run.agentKey}</span>
            </>
          }
        />
      }
    >
      <LiveTopics topics={['mail']} />
      {active && (
        <Notice tone="info">
          {run.status === 'queued'
            ? 'In coda: la esegue il worker appena libero. Se il worker non è avviato, resta in coda.'
            : 'In corso: i conteggi crescono man mano che il worker legge i messaggi.'}{' '}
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
              { label: 'Lettura', value: MAIL_PURPOSE[run.purpose].label },
              { label: 'Stato', value: <MailRunStatusPill run={run} /> },
              { label: 'Origine', value: MAIL_TRIGGER[run.trigger] },
              { label: 'Richiesta', value: formatDateTime(run.requestedAt) },
              { label: 'Iniziata', value: run.startedAt && formatDateTime(run.startedAt) },
              { label: 'Finita', value: run.finishedAt && formatDateTime(run.finishedAt) },
              {
                label: 'Finestra letta',
                value: run.windowFrom || run.windowTo ? `Messaggi arrivati dal ${formatDateTime(run.windowFrom)} al ${formatDateTime(run.windowTo)}` : null,
              },
              {
                label: 'Da leggere',
                value: run.cursorBefore && `Tetto raggiunto: i messaggi arrivati prima del ${formatDateTime(run.cursorBefore)} si leggono alla prossima lettura.`,
              },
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

        <Card
          title="Conteggi"
          className="span-7"
          action={
            run.purpose === 'leads' ? (
              <ButtonLink href="/posta" size="sm">Candidati</ButtonLink>
            ) : (
              <ButtonLink href="/f24?stato=draft&origine=email" size="sm">Bozze di F24</ButtonLink>
            )
          }
        >
          <dl className="inv-counts">
            {MAIL_COUNT_LABELS[run.purpose].map((item) => (
              <div key={item.key} className={run.counts[item.key] === 0 ? 'inv-count-zero' : undefined}>
                <dt>{item.label}</dt>
                <dd>{number(run.counts[item.key])}</dd>
              </div>
            ))}
          </dl>
          <p className="card-note">
            Dei messaggi ignorati dalle regole (posta automatica, mittenti già noti{run.purpose === 'f24' ? ', senza un PDF di F24' : ''}) non resta
            nulla. Di quelli tenuti restano mittente, oggetto, data, identificativo e un breve estratto; gli allegati non si salvano.
          </p>
          {run.status === 'failed' && (
            <p className="card-note">Lettura non completata: ciò che è stato scritto prima resta valido, perché ogni messaggio si scrive a sé.</p>
          )}
        </Card>

        <Card title="Avvisi" className="span-12">
          <div id="avvisi" />
          {run.warnings.length === 0 ? (
            <EmptyState title="Nessun avviso">La lettura non ha segnalato nulla da controllare.</EmptyState>
          ) : (
            <List label="Avvisi della lettura">
              {run.warnings.map((warning, index) => (
                <ItemRow
                  key={`${warning.code}-${warning.messageRef ?? ''}-${index}`}
                  title={MAIL_WARNING[warning.code] ?? warning.code}
                  detail={
                    <>
                      <span className="mail-text">{warning.message}</span>
                      {warning.messageRef && <> · {messageRefLabel(warning.messageRef)}</>}
                      {isF24Warning(warning.code) && (
                        <>
                          {' · '}
                          <Link href="/f24?stato=draft&origine=email">Bozze da controllare</Link>
                        </>
                      )}
                    </>
                  }
                  trailing={
                    isInfoWarning(warning.code) ? <Pill tone="neutral">Informativo</Pill> : <Pill tone="warning">{warning.code}</Pill>
                  }
                />
              ))}
            </List>
          )}
        </Card>
      </div>
    </WorkPage>
  );
}
