// Sezione «Bozza d'offerta del CMO» nella scheda di una trattativa: che cosa partirebbe e chi la scriverebbe (verifica
// preventiva dell'API per questa trattativa), «Chiedi la bozza al CMO» con la conferma (modello, regione, dati in
// parole, costo massimo) o spento con il motivo e il rimando che lo risolve (modello del CMO, spesa, listino), l'ultimo
// esito come testo semplice con l'avvertenza e i controlli, l'aggiornamento automatico mentre è in coda o in
// preparazione e una breve storia. «Crea la versione dalla bozza» porta al modulo della nuova versione, che riverifica
// la bozza: il CMO non crea versioni, non invia nulla e non cambia lo stato della trattativa.
import type { AgentReportListItem, AgentReportPreflightResponse, AgentReportResponse, ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { requestOfferDraft } from '../app/crm/trattative/offer-draft-actions';
import { isActiveReport, reportHref, shortOutcome } from '../lib/agent-report-labels';
import { apiGet } from '../lib/api-data';
import { formatDateTime } from '../lib/format';
import { CATALOG_HREF, OFFER_DRAFT_LIMITS_NOTE, OFFER_TASK } from '../lib/offer-draft-labels';
import { ReportFacts, ReportOutcome, ReportPreflight, ReportRequestButton, ReportStatusPill, ReportText } from './agent-reports';
import { AutoRefresh } from './auto-refresh';
import { Notice } from './ui';

/** Quante bozze passate si mostrano nella scheda della trattativa. */
export const OFFER_DRAFT_HISTORY = 5;

export async function OfferDraftSection({ opportunityId, open }: { opportunityId: string; open: boolean }) {
  const opportunity = encodeURIComponent(opportunityId);
  const [preflight, history] = await Promise.all([
    open ? apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${OFFER_TASK}&opportunityId=${opportunity}`) : Promise.resolve(null),
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${OFFER_TASK}&opportunityId=${opportunity}&limit=${OFFER_DRAFT_HISTORY}`),
  ]);
  const items = history.kind === 'ok' ? history.data.items : [];
  const latestItem = items[0] ?? null;
  const latest = latestItem ? await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(latestItem.id)}`) : null;
  const refreshing = (preflight?.kind === 'ok' && preflight.data.pending !== null) || (latestItem !== null && isActiveReport(latestItem.status));
  const action = requestOfferDraft.bind(null, opportunityId);

  return (
    <div className="report-text">
      <AutoRefresh active={refreshing} />
      <p className="card-note">
        {OFFER_DRAFT_LIMITS_NOTE} Le voci vengono dal <Link href={CATALOG_HREF}>listino</Link>.
      </p>
      {preflight === null ? (
        <p className="card-note">La trattativa è chiusa: il CMO non scrive bozze.</p>
      ) : preflight.kind === 'ok' ? (
        <>
          <ReportPreflight preflight={preflight.data} />
          {preflight.data.facts !== null && (
            <details className="approval-raw">
              <summary>Dati che partirebbero adesso, campo per campo</summary>
              <ReportFacts input={preflight.data.facts} inputHash={null} taskKey={OFFER_TASK} />
            </details>
          )}
          <div className="report-request">
            <ReportRequestButton preflight={preflight.data} action={action} />
          </div>
        </>
      ) : (
        <Notice tone="error">Non riesco a sapere ora chi scriverebbe la bozza: riprova più tardi.</Notice>
      )}

      <h3 className="report-subtitle">Ultima bozza</h3>
      {latestItem === null ? (
        <p className="card-note">Nessuna bozza chiesta finora per questa trattativa.</p>
      ) : latest?.kind === 'ok' ? (
        <>
          <p className="report-level">
            <ReportStatusPill status={latest.data.status} />{' '}
            <span className="ui-item-detail">chiesta il {formatDateTime(latest.data.requestedAt)}</span>{' '}
            <Link href={reportHref(latest.data.id)} className="ui-row-link">
              Apri il rapporto completo
            </Link>
          </p>
          {latest.data.output ? (
            <ReportText output={latest.data.output} taskKey={OFFER_TASK} report={latest.data} />
          ) : (
            <ReportOutcome report={latest.data} />
          )}
        </>
      ) : (
        <Notice tone="error">Non riesco a leggere ora l’ultima bozza: riprova più tardi.</Notice>
      )}

      {items.length > 1 && (
        <>
          <h3 className="report-subtitle">Bozze precedenti</h3>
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
            <Link href={`/rapporti?compito=${OFFER_TASK}`} className="ui-row-link">
              Tutte le bozze d’offerta
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
