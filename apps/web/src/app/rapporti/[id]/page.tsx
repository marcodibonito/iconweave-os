import type { AgentReportResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { ReportFacts, ReportModel, ReportOutcome, ReportStatusPill, ReportText } from '../../../components/agent-reports';
import { AutoRefresh } from '../../../components/auto-refresh';
import { Card, Notice, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { isActiveReport, reportTask, REPORTS_HREF } from '../../../lib/agent-report-labels';
import { apiGet } from '../../../lib/api-data';
import { formatDateTime } from '../../../lib/format';
import { requireOwner } from '../../../lib/session';
import { segment } from '../../../lib/submit';
import { ServiceUnavailable } from '../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Rapporto · Iconweave OS' };

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `${REPORTS_HREF}/${segment(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<AgentReportResponse>(`/agent-reports/${segment(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind === 'unreachable') return <ServiceUnavailable retryHref={href} />;
  if (result.kind === 'error') {
    return (
      <WorkPage section="rapporti" header={<PageHeader title="Rapporto" back={{ href: REPORTS_HREF, label: 'Rapporti' }} />}>
        <Notice tone="error">{result.message}</Notice>
      </WorkPage>
    );
  }
  const report = result.data;
  return (
    <WorkPage
      section="rapporti"
      header={
        <PageHeader
          eyebrow={`Giornata · Rapporti · ${report.origin === 'scheduled' ? 'pianificato, creato' : 'chiesto'} il ${formatDateTime(report.requestedAt)}`}
          title={reportTask(report.taskKey).title}
          back={{ href: REPORTS_HREF, label: 'Rapporti' }}
          meta={<ReportStatusPill status={report.status} />}
        />
      }
    >
      <AutoRefresh active={isActiveReport(report.status)} />
      <div className="grid">
        <Card title={report.output ? (report.taskKey === 'ceo.briefing' ? 'Briefing' : 'Rapporto') : 'Esito'} className="span-7">
          {report.output ? <ReportText output={report.output} taskKey={report.taskKey} /> : <ReportOutcome report={report} />}
        </Card>
        <Card title="Modello" className="span-5">
          <ReportModel report={report} />
        </Card>
        <Card title="Dati inviati al modello" className="span-12">
          {report.input ? (
            <ReportFacts input={report.input} inputHash={report.inputHash} taskKey={report.taskKey} />
          ) : (
            <p className="card-note">
              {isActiveReport(report.status)
                ? 'Il worker non ha ancora letto i dati: compariranno qui, esattamente come partiranno.'
                : 'Nessun dato è partito verso il modello.'}
            </p>
          )}
        </Card>
      </div>
    </WorkPage>
  );
}
