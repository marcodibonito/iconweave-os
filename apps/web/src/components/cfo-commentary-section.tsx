// Sezione «Commento del CFO» nel cruscotto dell'amministrazione, per l'anno della pagina: che cosa partirebbe e chi lo
// scriverebbe (verifica preventiva dell'API per l'anno), «Chiedi un commento al CFO» con la conferma (modello, regione,
// dati in parole, costo massimo) o spento con il motivo e i rimandi che lo risolvono (modello del CFO, spesa), l'ultimo
// commento dell'anno come testo semplice con l'avvertenza e i controlli, l'avviso se i numeri chiave sono cambiati da
// allora (`cfoCommentaryStaleness`: confronta stringhe, non ricalcola nulla), l'aggiornamento automatico mentre è in
// coda o in preparazione e una breve storia. Il CFO non cambia nulla; i numeri li calcola il codice.
import {
  type AgentReportListItem,
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  cfoCommentaryFactsFromDashboard,
  cfoCommentaryStaleness,
  type FinanceDashboardResponse,
  isCfoCommentaryOutput,
  type ListResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { requestCfoCommentary } from '../app/amministrazione/cfo-commentary-actions';
import { isActiveReport, reportHref, shortOutcome } from '../lib/agent-report-labels';
import { apiGet } from '../lib/api-data';
import { CFO_MODEL_HREF, COMMENTARY_LIMITS_NOTE, COMMENTARY_TASK, commentaryStalenessText } from '../lib/cfo-commentary-labels';
import { formatDateTime } from '../lib/format';
import { BUDGET_HREF } from '../lib/model-budget-labels';
import { ReportFacts, ReportOutcome, ReportPreflight, ReportRequestButton, ReportStatusPill } from './agent-reports';
import { AutoRefresh } from './auto-refresh';
import { CfoCommentaryText } from './cfo-commentary';
import { Notice } from './ui';

/** Quanti commenti passati dell'anno si mostrano nel cruscotto. */
export const CFO_COMMENTARY_HISTORY = 5;

export async function CfoCommentarySection({ dashboard }: { dashboard: FinanceDashboardResponse }) {
  const year = dashboard.year;
  const [preflight, history] = await Promise.all([
    apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${COMMENTARY_TASK}&year=${year}`),
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${COMMENTARY_TASK}&year=${year}&limit=${CFO_COMMENTARY_HISTORY}`),
  ]);
  const items = history.kind === 'ok' ? history.data.items : [];
  const latestItem = items[0] ?? null;
  const latest = latestItem ? await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(latestItem.id)}`) : null;
  const refreshing = (preflight.kind === 'ok' && preflight.data.pending !== null) || (latestItem !== null && isActiveReport(latestItem.status));
  const action = requestCfoCommentary.bind(null, year);
  const stale =
    latest?.kind === 'ok' && latest.data.status === 'completed'
      ? commentaryStalenessText(cfoCommentaryStaleness(latest.data.input, cfoCommentaryFactsFromDashboard(dashboard)))
      : null;

  return (
    <div className="report-text">
      <AutoRefresh active={refreshing} />
      <p className="card-note">{COMMENTARY_LIMITS_NOTE}</p>

      <h3 className="report-subtitle">Chiedi un commento sul {year}</h3>
      {preflight.kind === 'ok' ? (
        <>
          <ReportPreflight preflight={preflight.data} />
          {preflight.data.facts !== null && (
            <details className="approval-raw">
              <summary>Dati che partirebbero adesso, campo per campo</summary>
              <ReportFacts input={preflight.data.facts} inputHash={null} taskKey={COMMENTARY_TASK} />
            </details>
          )}
          <div className="report-request">
            <ReportRequestButton preflight={preflight.data} action={action} />
          </div>
          <p className="card-note">
            Serve un modello per il CFO che tratti dati riservati in Europa o sui nostri server (<Link href={CFO_MODEL_HREF}>Modello del CFO</Link>) e un
            tetto di spesa (<Link href={BUDGET_HREF}>Spesa dei modelli</Link>). Si chiede solo a mano: non si pianifica.
          </p>
        </>
      ) : (
        <Notice tone="error">Non riesco a sapere ora chi scriverebbe il commento: riprova più tardi.</Notice>
      )}

      <h3 className="report-subtitle">Ultimo commento sul {year}</h3>
      {latestItem === null ? (
        <p className="card-note">Nessun commento chiesto finora per questo anno.</p>
      ) : latest?.kind === 'ok' ? (
        <>
          <p className="report-level">
            <ReportStatusPill status={latest.data.status} />{' '}
            <span className="ui-item-detail">chiesto il {formatDateTime(latest.data.requestedAt)}</span>{' '}
            <Link href={reportHref(latest.data.id)} className="ui-row-link">
              Apri il rapporto completo
            </Link>
          </p>
          {stale !== null && <Notice tone="info">{stale}</Notice>}
          {latest.data.output && isCfoCommentaryOutput(latest.data.output) ? (
            <CfoCommentaryText output={latest.data.output} checks={latest.data.checks} />
          ) : (
            <ReportOutcome report={latest.data} />
          )}
        </>
      ) : (
        <Notice tone="error">Non riesco a leggere ora l’ultimo commento: riprova più tardi.</Notice>
      )}

      {items.length > 1 && (
        <>
          <h3 className="report-subtitle">Commenti precedenti sul {year}</h3>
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
            <Link href={`/rapporti?compito=${COMMENTARY_TASK}`} className="ui-row-link">
              Tutti i commenti del CFO
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
