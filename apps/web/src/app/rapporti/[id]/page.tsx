import type { AgentReportResponse, CeoClaimReviewResponse, CommercialChainResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { VerdictHistory, VerdictPill } from '../../../components/agent-cost';
import { VerdictForm } from '../../../components/agent-cost-forms';
import { ReportFacts, ReportModel, ReportOutcome, ReportStatusPill, ReportText } from '../../../components/agent-reports';
import { ClaimReviewView } from '../../../components/ceo-claims';
import { InterruptedReportSection } from '../../../components/interrupted-work';
import { LiveTopics } from '../../../components/live-updates';
import { Card, Notice, PageHeader } from '../../../components/ui';
import { AGENT_COSTS_HREF, VERDICT_OUTCOMES, verdictLabel } from '../../../lib/agent-cost-labels';
import { CHAIN_STATUS, CHAINS_HREF, opportunityChainHref } from '../../../lib/commercial-chain-labels';
import { WorkPage } from '../../../components/work-page';
import { EVENING_TASK, isActiveReport, reportTask, REPORTS_HREF, WEEKLY_REVIEW_TASK } from '../../../lib/agent-report-labels';
import { INITIATIVE_BASE, initiativeHref } from '../../../lib/initiative-labels';
import { RESUME_OUTCOMES } from '../../../lib/interrupted-work-labels';
import { DOSSIER_ANCHOR, dossierSubjectText, INITIATIVE_DOSSIER_TASK } from '../../../lib/initiative-dossier-labels';
import { isOpinionTask, opinionAnchor, opinionSubjectText } from '../../../lib/initiative-review-labels';
import { apiGet } from '../../../lib/api-data';
import { COMMENTARY_TASK, commentaryHref } from '../../../lib/cfo-commentary-labels';
import { CLAIM_REVIEW_ANCHOR, claimReviewApiPath, hasClaimReview } from '../../../lib/ceo-claims-labels';
import { formatDateTime } from '../../../lib/format';
import type { SearchParams } from '../../../lib/list-params';
import { readOutcome } from '../../../lib/model-forms';
import { LEAD_TASK, leadHref } from '../../../lib/lead-qualification-labels';
import { candidateHref, MAIL_TASK } from '../../../lib/mail-triage-labels';
import { OFFER_TASK, opportunityHref } from '../../../lib/offer-draft-labels';
import { ESTIMATE_TASK } from '../../../lib/offer-estimate-labels';
import { ASSESSMENT_TASK } from '../../../lib/offer-assessment-labels';
import { REVIEW_TASK } from '../../../lib/offer-review-labels';
import { requireOwner } from '../../../lib/session';
import { segment } from '../../../lib/submit';
import { ServiceUnavailable } from '../../service-unavailable';
import { resumeReport } from '../../impostazioni/ripresa/actions';
import { saveReportVerdict } from '../verdict-actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Rapporto · Iconweave OS' };

/** Titolo della scheda del testo, secondo il compito. */
const OUTPUT_TITLES: Readonly<Record<string, string>> = {
  'ceo.briefing': 'Briefing',
  [EVENING_TASK]: 'Rapporto della sera',
  [LEAD_TASK]: 'Qualificazione',
  [MAIL_TASK]: 'Smistamento',
  [OFFER_TASK]: 'Bozza d’offerta',
  [ESTIMATE_TASK]: 'Stima del lavoro',
  [REVIEW_TASK]: 'Parere del CFO',
  [ASSESSMENT_TASK]: 'Valutazione del CEO',
  [COMMENTARY_TASK]: 'Commento del CFO',
  [WEEKLY_REVIEW_TASK]: 'Rassegna della ricerca',
  [INITIATIVE_DOSSIER_TASK]: 'Dossier dell’iniziativa',
  'cmo.initiative_review': 'Parere del CMO',
  'cto.initiative_review': 'Parere del CTO',
  'cfo.initiative_review': 'Parere del CFO',
  'ceo.initiative_recommendation': 'Raccomandazione del CEO',
};
const outputTitle = (taskKey: string): string => (Object.hasOwn(OUTPUT_TITLES, taskKey) ? (OUTPUT_TITLES[taskKey] as string) : 'Rapporto');

export default async function ReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const search = await searchParams;
  const outcome = readOutcome(VERDICT_OUTCOMES, search.esito);
  // Esito di «Chiedi di nuovo» (puntata 65), sulla scheda del rapporto nuovo o di quello interrotto.
  const resumeOutcome = readOutcome(RESUME_OUTCOMES, search.esito);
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
  // Lettura a parte: se non riesce, la scheda resta e la sezione lo dice.
  const claims = hasClaimReview(report) ? await apiGet<CeoClaimReviewResponse>(claimReviewApiPath(report.id)) : null;
  // Passo di una catena commerciale (puntata 82): la catena si guarda nella scheda della sua trattativa.
  const chain = report.commercialChainId !== null ? await apiGet<CommercialChainResponse>(`/commercial-chains/${segment(report.commercialChainId)}`) : null;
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
      <LiveTopics topics={['reports']} />
      {outcome && <Notice tone={VERDICT_OUTCOMES[outcome].tone}>{VERDICT_OUTCOMES[outcome].text}</Notice>}
      {resumeOutcome && <Notice tone={RESUME_OUTCOMES[resumeOutcome].tone}>{RESUME_OUTCOMES[resumeOutcome].text}</Notice>}
      <div className="grid">
        <Card title={report.output ? outputTitle(report.taskKey) : 'Esito'} className="span-7">
          {report.output ? <ReportText output={report.output} taskKey={report.taskKey} report={report} /> : <ReportOutcome report={report} />}
          <InterruptedReportSection report={report} action={resumeReport.bind(null, report.id, 'rapporto')} />
          {report.leadId !== null && (
            <p className="card-note">
              <Link href={leadHref(report.leadId)} className="ui-row-link">
                Apri la scheda del lead
              </Link>
            </p>
          )}
          {report.commercialChainId !== null && (
            <p className="card-note">
              È un passo di una catena commerciale ({chain?.kind === 'ok' ? CHAIN_STATUS[chain.data.status].label.toLowerCase() : 'stato non letto'}).{' '}
              <Link href={chain?.kind === 'ok' ? opportunityChainHref(chain.data.opportunityId) : CHAINS_HREF} className="ui-row-link">
                Apri la catena
              </Link>
            </p>
          )}
          {report.opportunityId !== null && (
            <p className="card-note">
              <Link href={opportunityHref(report.opportunityId)} className="ui-row-link">
                Apri la scheda della trattativa
              </Link>
            </p>
          )}
          {report.periodYear !== null && (
            <p className="card-note">
              <Link href={commentaryHref(report.periodYear)} className="ui-row-link">
                Apri il cruscotto del {report.periodYear}
              </Link>
            </p>
          )}
          {report.taskKey === WEEKLY_REVIEW_TASK && (
            <p className="card-note">
              <Link href={INITIATIVE_BASE} className="ui-row-link">
                Apri le iniziative
              </Link>
            </p>
          )}
          {report.initiativeId !== null && (
            <p className="card-note">
              <Link
                href={`${initiativeHref(report.initiativeId)}#${isOpinionTask(report.taskKey) ? opinionAnchor(report.taskKey) : DOSSIER_ANCHOR}`}
                className="ui-row-link"
              >
                {(() => {
                  // Titolo dai dati inviati, mai dal modello.
                  const subject = isOpinionTask(report.taskKey) ? opinionSubjectText(report.taskKey, report.input) : dossierSubjectText(report.input);
                  return subject === null ? 'Apri la scheda dell’iniziativa' : `Apri l’iniziativa «${subject.title}»`;
                })()}
              </Link>
            </p>
          )}
          {report.mailCandidateId !== null && (
            <p className="card-note">
              <Link href={candidateHref(report.mailCandidateId)} className="ui-row-link">
                Apri il messaggio nella posta
              </Link>
            </p>
          )}
        </Card>
        <Card title="Modello" className="span-5">
          <ReportModel report={report} />
        </Card>
        {claims !== null && (
          <Card title="Riscontro dell’audit" id={CLAIM_REVIEW_ANCHOR} className="span-12">
            <ClaimReviewView review={claims.kind === 'ok' ? claims.data : null} />
          </Card>
        )}
        {report.status === 'completed' && (
          <Card title="Il tuo giudizio" id="giudizio" className="span-12" action={<VerdictPill verdict={report.verdict} />}>
            <p className="card-note">
              {report.verdict === null
                ? 'Non ancora giudicato. Il giudizio serve agli indicatori del '
                : `${verdictLabel(report.verdict.verdict).text} Vale l’ultimo giudizio; entra negli indicatori del `}
              <Link href={AGENT_COSTS_HREF}>costo degli agenti</Link>. Non cambia il rapporto né avvia nulla.
            </p>
            <VerdictForm current={report.verdict} version={report.verdict?.version ?? 0} action={saveReportVerdict.bind(null, report.id)} />
            <h3 className="report-subtitle">Storia del giudizio</h3>
            <VerdictHistory history={report.verdictHistory} />
          </Card>
        )}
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
