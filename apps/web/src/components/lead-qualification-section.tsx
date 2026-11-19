// Sezione «Qualificazione del CMO» nella scheda di un lead: che cosa partirebbe e chi la scriverebbe (verifica
// preventiva dell'API per questo lead), «Chiedi al CMO» con la conferma (modello, regione, dati in parole, costo
// massimo) o spento con il motivo e il rimando che lo risolve, l'ultimo esito come testo semplice con l'avvertenza e i
// controlli, l'aggiornamento automatico mentre è in coda o in preparazione e una breve storia. Il CMO non cambia lo
// stato del lead e non invia nulla.
import type { AgentReportListItem, AgentReportPreflightResponse, AgentReportResponse, ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { requestLeadQualification } from '../app/crm/lead/qualification-actions';
import { isActiveReport, reportHref, shortOutcome } from '../lib/agent-report-labels';
import { apiGet } from '../lib/api-data';
import { formatDateTime } from '../lib/format';
import { LEAD_QUALIFICATION_LIMITS_NOTE, LEAD_TASK } from '../lib/lead-qualification-labels';
import { ReportFacts, ReportOutcome, ReportPreflight, ReportRequestButton, ReportStatusPill, ReportText } from './agent-reports';
import { AutoRefresh } from './auto-refresh';
import { Notice } from './ui';

/** Quante qualificazioni passate si mostrano nella scheda del lead. */
export const LEAD_QUALIFICATION_HISTORY = 5;

export async function LeadQualificationSection({ leadId }: { leadId: string }) {
  const lead = encodeURIComponent(leadId);
  const [preflight, history] = await Promise.all([
    apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${LEAD_TASK}&leadId=${lead}`),
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${LEAD_TASK}&leadId=${lead}&limit=${LEAD_QUALIFICATION_HISTORY}`),
  ]);
  const items = history.kind === 'ok' ? history.data.items : [];
  const latestItem = items[0] ?? null;
  const latest = latestItem ? await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(latestItem.id)}`) : null;
  const refreshing = (preflight.kind === 'ok' && preflight.data.pending !== null) || (latestItem !== null && isActiveReport(latestItem.status));
  const action = requestLeadQualification.bind(null, leadId);

  return (
    <div className="report-text">
      <AutoRefresh active={refreshing} />
      <p className="card-note">{LEAD_QUALIFICATION_LIMITS_NOTE}</p>
      {preflight.kind === 'ok' ? (
        <>
          <ReportPreflight preflight={preflight.data} />
          {preflight.data.facts !== null && (
            <details className="approval-raw">
              <summary>Dati che partirebbero adesso, campo per campo</summary>
              <ReportFacts input={preflight.data.facts} inputHash={null} taskKey={LEAD_TASK} />
            </details>
          )}
          <div className="report-request">
            <ReportRequestButton preflight={preflight.data} action={action} />
          </div>
        </>
      ) : (
        <Notice tone="error">Non riesco a sapere ora chi scriverebbe la qualificazione: riprova più tardi.</Notice>
      )}

      <h3 className="report-subtitle">Ultima qualificazione</h3>
      {latestItem === null ? (
        <p className="card-note">Nessuna qualificazione chiesta finora per questo lead.</p>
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
            <ReportText output={latest.data.output} taskKey={LEAD_TASK} report={latest.data} />
          ) : (
            <ReportOutcome report={latest.data} />
          )}
        </>
      ) : (
        <Notice tone="error">Non riesco a leggere ora l’ultima qualificazione: riprova più tardi.</Notice>
      )}

      {items.length > 1 && (
        <>
          <h3 className="report-subtitle">Qualificazioni precedenti</h3>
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
            <Link href={`/rapporti?compito=${LEAD_TASK}`} className="ui-row-link">
              Tutte le qualificazioni dei lead
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
