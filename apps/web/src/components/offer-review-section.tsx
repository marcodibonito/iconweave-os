// Sezione «Parere del CFO» nella scheda di una trattativa, sotto la stima e il margine: che cosa partirebbe e chi lo
// scriverebbe (verifica preventiva dell'API per questa trattativa), «Chiedi un parere al CFO» con la conferma (modello,
// regione, dati in parole, costo massimo) o spento con il motivo e i rimandi che lo risolvono (modello del CFO, spesa,
// costo interno, stima del CTO), l'ultimo parere come testo semplice con l'avvertenza e i controlli, l'avviso se riguarda
// una versione, una stima o un costo diversi da quelli di adesso, l'aggiornamento automatico mentre è in coda o in
// preparazione e una breve storia. Il CFO non cambia l'offerta né la trattativa; i numeri li calcola il codice.
import {
  type AgentReportListItem,
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  isOfferReviewOutput,
  type ListResponse,
  type OpportunityMarginResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { requestOfferReview } from '../app/crm/trattative/offer-review-actions';
import { isActiveReport, reportHref, shortOutcome } from '../lib/agent-report-labels';
import { apiGet } from '../lib/api-data';
import { formatDateTime } from '../lib/format';
import { BUDGET_HREF } from '../lib/model-budget-labels';
import { CFO_MODEL_HREF, INTERNAL_COST_HREF, marginNotAvailableText, REVIEW_LIMITS_NOTE, REVIEW_TASK, reviewStaleness } from '../lib/offer-review-labels';
import { ReportFacts, ReportOutcome, ReportPreflight, ReportRequestButton, ReportStatusPill } from './agent-reports';
import { AutoRefresh } from './auto-refresh';
import { OfferReviewText } from './offer-review';
import { Notice } from './ui';

/** Quanti pareri passati si mostrano nella scheda della trattativa. */
export const OFFER_REVIEW_HISTORY = 5;

export async function OfferReviewSection({ opportunityId, open }: { opportunityId: string; open: boolean }) {
  const opportunity = encodeURIComponent(opportunityId);
  const [preflight, history, margin] = await Promise.all([
    open ? apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${REVIEW_TASK}&opportunityId=${opportunity}`) : Promise.resolve(null),
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${REVIEW_TASK}&opportunityId=${opportunity}&limit=${OFFER_REVIEW_HISTORY}`),
    apiGet<OpportunityMarginResponse>(`/opportunities/${opportunity}/margin`),
  ]);
  const items = history.kind === 'ok' ? history.data.items : [];
  const latestItem = items[0] ?? null;
  const latest = latestItem ? await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(latestItem.id)}`) : null;
  const refreshing = (preflight?.kind === 'ok' && preflight.data.pending !== null) || (latestItem !== null && isActiveReport(latestItem.status));
  const action = requestOfferReview.bind(null, opportunityId);
  const marginBlocked = preflight?.kind === 'ok' && preflight.data.blockers.includes('MARGIN_NOT_AVAILABLE') ? marginNotAvailableText(preflight.data.margin) : null;
  const stale =
    latest?.kind === 'ok' && latest.data.status === 'completed' ? reviewStaleness(latest.data.input, margin.kind === 'ok' ? margin.data : null) : [];

  return (
    <div className="report-text">
      <AutoRefresh active={refreshing} />
      <p className="card-note">{REVIEW_LIMITS_NOTE}</p>

      <h3 className="report-subtitle">Chiedi un parere</h3>
      {preflight === null ? (
        <p className="card-note">La trattativa è chiusa: il CFO non dà più pareri.</p>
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
              <ReportFacts input={preflight.data.facts} inputHash={null} taskKey={REVIEW_TASK} />
            </details>
          )}
          <div className="report-request">
            <ReportRequestButton preflight={preflight.data} action={action} />
          </div>
          <p className="card-note">
            Serve un modello per il CFO che tratti dati riservati in Europa o sui nostri server (<Link href={CFO_MODEL_HREF}>Modello del CFO</Link>
            ), un tetto di spesa (<Link href={BUDGET_HREF}>Spesa dei modelli</Link>), il costo giornaliero (
            <Link href={INTERNAL_COST_HREF}>Costo interno</Link>) e una stima del CTO senza errori gravi (<Link href="#stima-cto">Stima del CTO</Link>).
          </p>
        </>
      ) : (
        <Notice tone="error">Non riesco a sapere ora chi scriverebbe il parere: riprova più tardi.</Notice>
      )}

      <h3 className="report-subtitle">Ultimo parere</h3>
      {latestItem === null ? (
        <p className="card-note">Nessun parere chiesto finora per questa trattativa.</p>
      ) : latest?.kind === 'ok' ? (
        <>
          <p className="report-level">
            <ReportStatusPill status={latest.data.status} />{' '}
            <span className="ui-item-detail">chiesto il {formatDateTime(latest.data.requestedAt)}</span>{' '}
            <Link href={reportHref(latest.data.id)} className="ui-row-link">
              Apri il rapporto completo
            </Link>
          </p>
          {stale.length > 0 && (
            <Notice tone="info">
              Il parere è stato scritto su dati diversi da quelli di adesso: {stale.join(' ')} Puoi chiederne uno nuovo.
            </Notice>
          )}
          {latest.data.output && isOfferReviewOutput(latest.data.output) ? (
            <OfferReviewText output={latest.data.output} checks={latest.data.checks} />
          ) : (
            <ReportOutcome report={latest.data} />
          )}
        </>
      ) : (
        <Notice tone="error">Non riesco a leggere ora l’ultimo parere: riprova più tardi.</Notice>
      )}

      {items.length > 1 && (
        <>
          <h3 className="report-subtitle">Pareri precedenti</h3>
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
            <Link href={`/rapporti?compito=${REVIEW_TASK}`} className="ui-row-link">
              Tutti i pareri del CFO
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
