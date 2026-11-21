// Sezione «Valutazione del CEO» nella scheda di una trattativa, sotto il parere del CFO: che cosa partirebbe e chi la
// scriverebbe (verifica preventiva dell'API per questa trattativa), «Chiedi una valutazione al CEO» con la conferma
// (modello, regione, dati in parole, costo massimo) o spento con il motivo e i rimandi che lo risolvono (modello del CEO,
// spesa, costo interno, stima del CTO, parere del CFO), l'ultima valutazione come testo semplice con l'avvertenza e i
// controlli, l'avviso se riguarda una versione, una stima, un parere o un costo diversi da quelli di adesso,
// l'aggiornamento automatico mentre è in coda o in preparazione e una breve storia. Il CEO non cambia l'offerta né la
// trattativa e non approva nulla; i numeri li calcola il codice.
import {
  type AgentReportListItem,
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  isOfferAssessmentOutput,
  type ListResponse,
  type OpportunityMarginResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { requestOfferAssessment } from '../app/crm/trattative/offer-assessment-actions';
import { isActiveReport, reportHref, shortOutcome } from '../lib/agent-report-labels';
import { apiGet } from '../lib/api-data';
import { formatDateTime } from '../lib/format';
import { BUDGET_HREF } from '../lib/model-budget-labels';
import {
  ASSESSMENT_LIMITS_NOTE,
  ASSESSMENT_TASK,
  assessmentMarginNotAvailableText,
  assessmentStaleness,
  CEO_ASSESSMENT_MODEL_HREF,
  type LatestReviewNow,
} from '../lib/offer-assessment-labels';
import { INTERNAL_COST_HREF } from '../lib/offer-review-labels';
import { ReportFacts, ReportOutcome, ReportPreflight, ReportRequestButton, ReportStatusPill } from './agent-reports';
import { AutoRefresh } from './auto-refresh';
import { OfferAssessmentText } from './offer-assessment';
import { Notice } from './ui';

/** Quante valutazioni passate si mostrano nella scheda della trattativa. */
export const OFFER_ASSESSMENT_HISTORY = 5;

/** Il parere del CFO che entrerebbe adesso nei dati (dalla verifica preventiva): null nessuno, undefined non si sa. */
function reviewNow(preflight: AgentReportPreflightResponse | null): LatestReviewNow | null | undefined {
  if (preflight === null || preflight.facts === null) return undefined;
  const review = (preflight.facts as { cfoReview?: { completedAt?: unknown } | null }).cfoReview;
  if (review === undefined) return undefined;
  if (review === null) return null;
  return typeof review.completedAt === 'string' ? { finishedAt: review.completedAt, passed: true } : undefined;
}

export async function OfferAssessmentSection({ opportunityId, open }: { opportunityId: string; open: boolean }) {
  const opportunity = encodeURIComponent(opportunityId);
  const [preflight, history, margin] = await Promise.all([
    open
      ? apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${ASSESSMENT_TASK}&opportunityId=${opportunity}`)
      : Promise.resolve(null),
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${ASSESSMENT_TASK}&opportunityId=${opportunity}&limit=${OFFER_ASSESSMENT_HISTORY}`),
    apiGet<OpportunityMarginResponse>(`/opportunities/${opportunity}/margin`),
  ]);
  const items = history.kind === 'ok' ? history.data.items : [];
  const latestItem = items[0] ?? null;
  const latest = latestItem ? await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(latestItem.id)}`) : null;
  const refreshing = (preflight?.kind === 'ok' && preflight.data.pending !== null) || (latestItem !== null && isActiveReport(latestItem.status));
  const action = requestOfferAssessment.bind(null, opportunityId);
  const marginBlocked =
    preflight?.kind === 'ok' && preflight.data.blockers.includes('MARGIN_NOT_AVAILABLE') ? assessmentMarginNotAvailableText(preflight.data.margin) : null;
  const stale =
    latest?.kind === 'ok' && latest.data.status === 'completed'
      ? assessmentStaleness(latest.data.input, margin.kind === 'ok' ? margin.data : null, reviewNow(preflight?.kind === 'ok' ? preflight.data : null))
      : [];

  return (
    <div className="report-text">
      <AutoRefresh active={refreshing} />
      <p className="card-note">{ASSESSMENT_LIMITS_NOTE}</p>

      <h3 className="report-subtitle">Chiedi una valutazione</h3>
      {preflight === null ? (
        <p className="card-note">La trattativa è chiusa: il CEO non dà più valutazioni.</p>
      ) : preflight.kind === 'ok' ? (
        <>
          <ReportPreflight preflight={preflight.data} />
          {marginBlocked && (
            <Notice tone="info">
              {marginBlocked.text}{' '}
              {marginBlocked.links.map((link, index) => (
                <span key={link.href}>
                  {index > 0 && ' · '}
                  <Link href={link.href}>{link.label}</Link>
                </span>
              ))}
            </Notice>
          )}
          {preflight.data.facts !== null && (
            <details className="approval-raw">
              <summary>Dati che partirebbero adesso, campo per campo</summary>
              <ReportFacts input={preflight.data.facts} inputHash={null} taskKey={ASSESSMENT_TASK} />
            </details>
          )}
          <div className="report-request">
            <ReportRequestButton preflight={preflight.data} action={action} />
          </div>
          <p className="card-note">
            Serve un modello per il CEO che tratti dati riservati in Europa o sui nostri server (
            <Link href={CEO_ASSESSMENT_MODEL_HREF}>Modello del CEO</Link>), un tetto di spesa (<Link href={BUDGET_HREF}>Spesa dei modelli</Link>), il
            costo giornaliero (<Link href={INTERNAL_COST_HREF}>Costo interno</Link>) e una stima del CTO senza errori gravi (
            <Link href="#stima-cto">Stima del CTO</Link>). Il parere del CFO non è obbligatorio, ma senza la valutazione lo dice (
            <Link href="#parere-cfo">Parere del CFO</Link>).
          </p>
        </>
      ) : (
        <Notice tone="error">Non riesco a sapere ora chi scriverebbe la valutazione: riprova più tardi.</Notice>
      )}

      <h3 className="report-subtitle">Ultima valutazione</h3>
      {latestItem === null ? (
        <p className="card-note">Nessuna valutazione chiesta finora per questa trattativa.</p>
      ) : latest?.kind === 'ok' ? (
        <>
          <p className="report-level">
            <ReportStatusPill status={latest.data.status} />{' '}
            <span className="ui-item-detail">chiesta il {formatDateTime(latest.data.requestedAt)}</span>{' '}
            <Link href={reportHref(latest.data.id)} className="ui-row-link">
              Apri il rapporto completo
            </Link>
          </p>
          {stale.length > 0 && (
            <Notice tone="info">
              La valutazione è stata scritta su dati diversi da quelli di adesso: {stale.join(' ')} Puoi chiederne una nuova.
            </Notice>
          )}
          {latest.data.output && isOfferAssessmentOutput(latest.data.output) ? (
            <OfferAssessmentText output={latest.data.output} checks={latest.data.checks} />
          ) : (
            <ReportOutcome report={latest.data} />
          )}
        </>
      ) : (
        <Notice tone="error">Non riesco a leggere ora l’ultima valutazione: riprova più tardi.</Notice>
      )}

      {items.length > 1 && (
        <>
          <h3 className="report-subtitle">Valutazioni precedenti</h3>
          <ul className="report-suggestions">
            {items.slice(1).map((item) => (
              <li key={item.id}>
                <Link href={reportHref(item.id)} className="ui-row-link">
                  {formatDateTime(item.requestedAt)}
                </Link>{' '}
                · <ReportStatusPill status={item.status} /> <span className="ui-item-detail">{shortOutcome(item)}</span>
              </li>
            ))}
          </ul>
          <p className="card-note">
            <Link href={`/rapporti?compito=${ASSESSMENT_TASK}`} className="ui-row-link">
              Tutte le valutazioni del CEO
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
