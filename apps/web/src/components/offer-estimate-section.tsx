// Sezione «Stima del CTO e margine» nella scheda di una trattativa: che cosa partirebbe e chi la scriverebbe (verifica
// preventiva dell'API per questa trattativa), «Chiedi una stima al CTO» con la conferma (modello, regione, dati in
// parole, costo massimo) o spento con il motivo e il rimando che lo risolve, l'ultima stima come testo semplice con
// l'avvertenza, i controlli e la tabella delle fasi, l'aggiornamento automatico mentre è in coda o in preparazione, una
// breve storia e il margine di ogni versione dell'offerta calcolato dall'API. Il CTO non cambia l'offerta, la trattativa
// o i prezzi; il margine lo calcola il codice e non si salva.
import {
  type AgentReportListItem,
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  isOfferEstimateOutput,
  type ListResponse,
  type OpportunityMarginResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { requestOfferEstimate } from '../app/crm/trattative/offer-estimate-actions';
import { isActiveReport, reportHref, shortOutcome } from '../lib/agent-report-labels';
import { apiGet } from '../lib/api-data';
import { formatDateTime } from '../lib/format';
import { INTERNAL_COST_HREF } from '../lib/margin-labels';
import { ESTIMATE_LIMITS_NOTE, ESTIMATE_TASK } from '../lib/offer-estimate-labels';
import { ReportFacts, ReportOutcome, ReportPreflight, ReportRequestButton, ReportStatusPill } from './agent-reports';
import { AutoRefresh } from './auto-refresh';
import { OfferEstimateText } from './offer-estimate';
import { OpportunityMarginView } from './opportunity-margin';
import { Notice } from './ui';

/** Quante stime passate si mostrano nella scheda della trattativa. */
export const OFFER_ESTIMATE_HISTORY = 5;

export async function OfferEstimateSection({ opportunityId, open }: { opportunityId: string; open: boolean }) {
  const opportunity = encodeURIComponent(opportunityId);
  const [preflight, history, margin] = await Promise.all([
    open ? apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${ESTIMATE_TASK}&opportunityId=${opportunity}`) : Promise.resolve(null),
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${ESTIMATE_TASK}&opportunityId=${opportunity}&limit=${OFFER_ESTIMATE_HISTORY}`),
    apiGet<OpportunityMarginResponse>(`/opportunities/${opportunity}/margin`),
  ]);
  const items = history.kind === 'ok' ? history.data.items : [];
  const latestItem = items[0] ?? null;
  const latest = latestItem ? await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(latestItem.id)}`) : null;
  const refreshing = (preflight?.kind === 'ok' && preflight.data.pending !== null) || (latestItem !== null && isActiveReport(latestItem.status));
  const action = requestOfferEstimate.bind(null, opportunityId);

  return (
    <div className="report-text">
      <AutoRefresh active={refreshing} />
      <p className="card-note">
        {ESTIMATE_LIMITS_NOTE} Il costo giornaliero si dichiara in <Link href={INTERNAL_COST_HREF}>Costo interno</Link>.
      </p>

      <h3 className="report-subtitle">Margine delle versioni</h3>
      {margin.kind === 'ok' ? (
        <OpportunityMarginView margin={margin.data} />
      ) : (
        <Notice tone="error">Non riesco a calcolare ora il margine: riprova più tardi.</Notice>
      )}

      <h3 className="report-subtitle">Chiedi una stima</h3>
      {preflight === null ? (
        <p className="card-note">La trattativa è chiusa: il CTO non stima più.</p>
      ) : preflight.kind === 'ok' ? (
        <>
          <ReportPreflight preflight={preflight.data} />
          {preflight.data.facts !== null && (
            <details className="approval-raw">
              <summary>Dati che partirebbero adesso, campo per campo</summary>
              <ReportFacts input={preflight.data.facts} inputHash={null} taskKey={ESTIMATE_TASK} />
            </details>
          )}
          <div className="report-request">
            <ReportRequestButton preflight={preflight.data} action={action} />
          </div>
        </>
      ) : (
        <Notice tone="error">Non riesco a sapere ora chi scriverebbe la stima: riprova più tardi.</Notice>
      )}

      <h3 className="report-subtitle">Ultima stima</h3>
      {latestItem === null ? (
        <p className="card-note">Nessuna stima chiesta finora per questa trattativa.</p>
      ) : latest?.kind === 'ok' ? (
        <>
          <p className="report-level">
            <ReportStatusPill status={latest.data.status} />{' '}
            <span className="ui-item-detail">chiesta il {formatDateTime(latest.data.requestedAt)}</span>{' '}
            <Link href={reportHref(latest.data.id)} className="ui-row-link">
              Apri il rapporto completo
            </Link>
          </p>
          {latest.data.output && isOfferEstimateOutput(latest.data.output) ? (
            <OfferEstimateText output={latest.data.output} checks={latest.data.checks} />
          ) : (
            <ReportOutcome report={latest.data} />
          )}
        </>
      ) : (
        <Notice tone="error">Non riesco a leggere ora l’ultima stima: riprova più tardi.</Notice>
      )}

      {items.length > 1 && (
        <>
          <h3 className="report-subtitle">Stime precedenti</h3>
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
            <Link href={`/rapporti?compito=${ESTIMATE_TASK}`} className="ui-row-link">
              Tutte le stime del CTO
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
