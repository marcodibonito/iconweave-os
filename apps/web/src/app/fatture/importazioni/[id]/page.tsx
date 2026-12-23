import type { ImportRunResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { LiveTopics } from '../../../../components/live-updates';
import { MissingEmailLinks } from '../../../../components/fic-email';
import { ImportStatusPill } from '../../../../components/invoices';
import { Card, DataList, EmptyState, ItemRow, List, Notice, PageHeader, Pill } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { isMissingEmailWarning } from '../../../../lib/fic-email-labels';
import { formatDate, formatDateTime } from '../../../../lib/format';
import { ruleText } from '../../../../lib/governance-labels';
import { documentRefLabel, IMPORT_COUNT_LABELS, IMPORT_OUTCOME, IMPORT_TRIGGER, IMPORT_WARNING, isActiveImport } from '../../../../lib/invoice-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { isSystemSlept, systemSleptText } from '../../../../lib/system-sleep-labels';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Importazione · Iconweave OS' };

export default async function ImportRunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/fatture/importazioni/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<ImportRunResponse>(`/imports/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const run = result.data;
  const active = isActiveImport(run.status);
  const number = (value: number) => new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(value);

  return (
    <WorkPage
      section="fatture"
      header={
        <PageHeader
          eyebrow="Importazione da Fatture in Cloud"
          title={formatDateTime(run.requestedAt)}
          back={{ href: '/fatture/importazioni', label: 'Importazioni' }}
          meta={
            <>
              <ImportStatusPill run={run} />
              <span>{IMPORT_TRIGGER[run.trigger]}</span>
            </>
          }
        />
      }
    >
      <LiveTopics topics={['imports']} />
      {active && (
        <Notice tone="info">
          {run.status === 'queued'
            ? 'In coda: la esegue il worker appena libero. Se il worker non è avviato, resta in coda.'
            : 'In corso: i conteggi crescono man mano che il worker legge le pagine.'}{' '}
          La pagina si aggiorna da sola.
        </Notice>
      )}
      {run.outcomeCode !== null && isSystemSlept(run.outcomeCode) && <Notice tone="info">{systemSleptText(run.trigger)}</Notice>}
      {run.outcomeCode !== null && !isSystemSlept(run.outcomeCode) && (
        <Notice tone={run.status === 'skipped' ? 'info' : 'error'}>
          {IMPORT_OUTCOME[run.outcomeCode]}
          {run.message && run.message !== IMPORT_OUTCOME[run.outcomeCode] ? ` ${run.message}` : ''}
        </Notice>
      )}
      <div className="grid">
        <Card title="Esecuzione" className="span-5">
          <DataList
            items={[
              { label: 'Stato', value: <ImportStatusPill run={run} /> },
              { label: 'Origine', value: IMPORT_TRIGGER[run.trigger] },
              { label: 'Richiesta', value: formatDateTime(run.requestedAt) },
              { label: 'Iniziata', value: run.startedAt && formatDateTime(run.startedAt) },
              { label: 'Finita', value: run.finishedAt && formatDateTime(run.finishedAt) },
              {
                label: 'Finestra letta',
                value: run.windowFrom || run.windowTo ? `Documenti dal ${formatDate(run.windowFrom, 'long')} al ${formatDate(run.windowTo, 'long')}` : null,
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

        <Card title="Conteggi" className="span-7">
          <dl className="inv-counts">
            {IMPORT_COUNT_LABELS.map((item) => (
              <div key={item.key} className={run.counts[item.key] === 0 ? 'inv-count-zero' : undefined}>
                <dt>{item.label}</dt>
                <dd>{number(run.counts[item.key])}</dd>
              </div>
            ))}
          </dl>
          {run.status === 'failed' && (
            <p className="card-note">
              Importazione non completata: ciò che è stato scritto prima resta valido, perché ogni documento si scrive a sé.
            </p>
          )}
        </Card>

        <Card title="Avvisi" className="span-12">
          <div id="avvisi" />
          {run.warnings.length === 0 ? (
            <EmptyState title="Nessun avviso">L&apos;importazione non ha segnalato nulla da controllare.</EmptyState>
          ) : (
            <List label="Avvisi dell'importazione">
              {run.warnings.map((warning, index) => (
                <ItemRow
                  key={`${warning.code}-${warning.documentRef ?? ''}-${index}`}
                  title={IMPORT_WARNING[warning.code] ?? warning.code}
                  detail={
                    <>
                      {warning.message}
                      {warning.documentRef && <> · Documento {documentRefLabel(warning.documentRef)}</>}
                      {isMissingEmailWarning(warning.code) && <> <MissingEmailLinks /></>}
                    </>
                  }
                  trailing={<Pill tone="warning">{warning.code}</Pill>}
                />
              ))}
            </List>
          )}
        </Card>
      </div>
    </WorkPage>
  );
}
