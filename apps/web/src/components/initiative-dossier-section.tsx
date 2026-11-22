// Sezione «Dossier dell'R&D» nella scheda di un'iniziativa: che cosa partirebbe e chi lo scriverebbe (verifica
// preventiva dell'API per questa iniziativa), «Chiedi un dossier all'R&D» con la conferma (modello, regione, dati in
// parole, costo massimo) o spento con il motivo e i rimandi che lo risolvono (modello dell'R&D, spesa), l'ultimo dossier
// come testo semplice con le avvertenze, le fonti come rimandi alle evidenze e alle voci del diario e i controlli,
// l'avviso se l'iniziativa è cambiata o il diario ha voci nuove dopo il dossier, l'aggiornamento automatico mentre è in
// coda o in preparazione e una breve storia. L'agente R&D non cambia l'iniziativa e non decide nulla.
import {
  type AgentReportListItem,
  type AgentReportPreflightResponse,
  type AgentReportResponse,
  type InitiativeJournalListResponse,
  isInitiativeDossierOutput,
  type ListResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { requestInitiativeDossier } from '../app/iniziative/dossier-actions';
import { isActiveReport, reportHref, shortOutcome } from '../lib/agent-report-labels';
import { apiGet } from '../lib/api-data';
import { formatDateTime } from '../lib/format';
import {
  DOSSIER_CLOSED_TEXT,
  dossierStaleness,
  INITIATIVE_DOSSIER_TASK,
  RND_MODEL_HREF,
} from '../lib/initiative-dossier-labels';
import { BUDGET_HREF } from '../lib/model-budget-labels';
import { ReportFacts, ReportOutcome, ReportPreflight, ReportRequestButton, ReportStatusPill } from './agent-reports';
import { AutoRefresh } from './auto-refresh';
import { InitiativeDossierText } from './initiative-dossier';
import { Notice } from './ui';

/** Quanti dossier si mostrano nella scheda dell'iniziativa. */
export const INITIATIVE_DOSSIER_HISTORY = 5;

export async function InitiativeDossierSection({ initiativeId, version, open }: { initiativeId: string; version: number; open: boolean }) {
  const initiative = encodeURIComponent(initiativeId);
  const [preflight, history, journal] = await Promise.all([
    open
      ? apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${INITIATIVE_DOSSIER_TASK}&initiativeId=${initiative}`)
      : Promise.resolve(null),
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${INITIATIVE_DOSSIER_TASK}&initiativeId=${initiative}&limit=${INITIATIVE_DOSSIER_HISTORY}`),
    apiGet<InitiativeJournalListResponse>(`/initiatives/${initiative}/journal?limit=1`),
  ]);
  const items = history.kind === 'ok' ? history.data.items : [];
  const latestItem = items[0] ?? null;
  const latest = latestItem ? await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(latestItem.id)}`) : null;
  const refreshing = (preflight?.kind === 'ok' && preflight.data.pending !== null) || (latestItem !== null && isActiveReport(latestItem.status));
  const action = requestInitiativeDossier.bind(null, initiativeId);
  const stale =
    latest?.kind === 'ok' && latest.data.status === 'completed'
      ? dossierStaleness(latest.data.input, {
          version,
          journalTotal: journal.kind === 'ok' ? journal.data.total : null,
          lastEntryAt: journal.kind === 'ok' ? (journal.data.items[0]?.createdAt ?? null) : null,
        })
      : [];

  return (
    <div className="report-text">
      <AutoRefresh active={refreshing} />

      <h3 className="report-subtitle">Chiedi un dossier</h3>
      {preflight === null ? (
        <p className="card-note">{DOSSIER_CLOSED_TEXT}</p>
      ) : preflight.kind === 'ok' ? (
        <>
          <ReportPreflight preflight={preflight.data} />
          {preflight.data.facts !== null && (
            <details className="approval-raw">
              <summary>Dati che partirebbero adesso, campo per campo</summary>
              <ReportFacts input={preflight.data.facts} inputHash={null} taskKey={INITIATIVE_DOSSIER_TASK} />
            </details>
          )}
          <div className="report-request">
            <ReportRequestButton preflight={preflight.data} action={action} />
          </div>
          <p className="card-note">
            Serve un modello per l’R&amp;D che tratti dati riservati in Europa o sui nostri server (
            <Link href={RND_MODEL_HREF}>Modello dell’R&amp;D</Link>) e un tetto di spesa (<Link href={BUDGET_HREF}>Spesa dei modelli</Link>).
          </p>
        </>
      ) : (
        <Notice tone="error">Non riesco a sapere ora chi scriverebbe il dossier: riprova più tardi.</Notice>
      )}

      <h3 className="report-subtitle">Ultimo dossier</h3>
      {latestItem === null ? (
        <p className="card-note">Nessun dossier chiesto finora per questa iniziativa.</p>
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
            <Notice tone="info">Il dossier è stato scritto su dati diversi da quelli di adesso: {stale.join(' ')} Puoi chiederne uno nuovo.</Notice>
          )}
          {latest.data.output && isInitiativeDossierOutput(latest.data.output) ? (
            <InitiativeDossierText output={latest.data.output} checks={latest.data.checks} input={latest.data.input} onInitiativePage />
          ) : (
            <ReportOutcome report={latest.data} />
          )}
        </>
      ) : (
        <Notice tone="error">Non riesco a leggere ora l’ultimo dossier: riprova più tardi.</Notice>
      )}

      {items.length > 1 && (
        <>
          <h3 className="report-subtitle">Dossier precedenti</h3>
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
            <Link href={`/rapporti?compito=${INITIATIVE_DOSSIER_TASK}`} className="ui-row-link">
              Tutti i dossier dell’R&amp;D
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
