// Componenti del lavoro interrotto (Impostazioni · Ripresa e scheda di un rapporto, puntata 65): elenco con che cosa si è
// fermato, perché, chi lo riprende e quale effetto può essere già avvenuto; «Chiedi di nuovo» un rapporto con la
// conferma, oppure spento con il motivo o con il rimando a dove si fa. Tutto dall'API: nessuno stato ricavato qui.
// Provato in interrupted-work.test.tsx e mostrato con dati dimostrativi in /anteprima-stile.
import type { AgentReportResponse, InterruptedWorkItem, InterruptedWorkSummaryResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { reportHref } from '../lib/agent-report-labels';
import { formatDateTime } from '../lib/format';
import {
  INTERRUPTED_CODE,
  INTERRUPTED_EFFECT,
  INTERRUPTED_KIND,
  INTERRUPTED_PICKER,
  INTERRUPTED_STATE,
  INTERRUPTED_WORK_HREF,
  interruptedItemHref,
  interruptedKindHref,
  interruptedSubjectText,
  isInterruptedReport,
  resumeAvailability,
  resumeConfirm,
} from '../lib/interrupted-work-labels';
import { ActionForm, FormActions, type ServerFormAction, SubmitButton } from './form';
import { buttonClass, DataList, Pill } from './ui';

/** «Chiedi di nuovo» con la conferma, oppure spento con il motivo, oppure il rimando a dove si riprende. */
export function ResumeControl({ item, action, taskKey }: { item: InterruptedWorkItem; action: ServerFormAction | null; taskKey: string }) {
  const availability = resumeAvailability(item);
  const describedBy = `resume-${item.id}`;
  switch (availability.kind) {
    case 'resume':
      return action ? (
        <ActionForm action={action} spec="agentReportResume" confirm={resumeConfirm(taskKey)} label="Chiedi di nuovo">
          <FormActions>
            <SubmitButton pendingLabel="Accodamento…" variant="secondary">
              Chiedi di nuovo
            </SubmitButton>
          </FormActions>
        </ActionForm>
      ) : null;
    case 'resumed':
      return (
        <Link href={availability.href} className="ui-row-link">
          Apri l’esecuzione che l’ha ripreso
        </Link>
      );
    case 'blocked':
      return (
        <>
          <button type="button" className={buttonClass('secondary')} disabled aria-describedby={describedBy}>
            Chiedi di nuovo
          </button>
          <p id={describedBy} className="card-note">
            {availability.reason}
          </p>
        </>
      );
    case 'elsewhere':
      return (
        <p className="card-note">
          {availability.text}{' '}
          <Link href={availability.href} className="ui-row-link">
            {availability.linkLabel}
          </Link>
        </p>
      );
  }
}

/**
 * Elenco del lavoro interrotto, aperto prima, poi dal più recente (ordine dell'API). Quattro colonne: chi lo riprende e
 * l'effetto possibile stanno sotto «Che cosa» come dettagli; sotto 72rem di riquadro la tabella passa alla forma a schede
 * (`.interrupted-table` in globals.css), così a 1024 px di finestra non scorre di lato.
 */
export function InterruptedWorkTable({
  items,
  resumeAction,
  caption,
}: {
  items: readonly InterruptedWorkItem[];
  /** Azione di «Chiedi di nuovo» per un rapporto; null nelle anteprime (comando non mostrato). */
  resumeAction: ((reportId: string) => ServerFormAction) | null;
  caption: string;
}) {
  return (
    <div className="ui-table-wrap ui-card-table interrupted-table">
      <table className="ui-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Quando</th>
            <th scope="col">Che cosa</th>
            <th scope="col">Perché</th>
            <th scope="col">Stato e comandi</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={`${item.kind}:${item.id}`} className={item.stale ? 'gov-row-overdue' : undefined}>
              <td data-label="Quando" className="ui-cell-primary">
                <Link href={interruptedItemHref(item)}>{formatDateTime(item.at)}</Link>
                {item.stale && <span className="ui-cell-detail">da oltre 24 ore</span>}
              </td>
              <td data-label="Che cosa" className="ui-cell-item">
                <span>
                  <strong>{INTERRUPTED_KIND[item.kind]}</strong> · {interruptedSubjectText(item)}
                </span>
                <span className="ui-cell-detail">Chi lo riprende: {INTERRUPTED_PICKER[item.pickedUpBy]}</span>
                <span className="ui-cell-detail">
                  Effetto possibile: <Pill tone={INTERRUPTED_EFFECT[item.possibleEffect].tone}>{INTERRUPTED_EFFECT[item.possibleEffect].label}</Pill>
                  {item.uncertainLedgerIds.length > 0 && (
                    <>
                      {' '}
                      {item.uncertainLedgerIds.slice(0, 3).map((ledgerId, index) => (
                        <span key={ledgerId}>
                          {index > 0 && ', '}
                          <Link href={interruptedKindHref('ledger', ledgerId)}>azione da riconciliare</Link>
                        </span>
                      ))}
                      {item.uncertainLedgerIds.length > 3 && ` e altre ${item.uncertainLedgerIds.length - 3}`}
                    </>
                  )}
                </span>
              </td>
              <td data-label="Perché">
                <span className="gov-status-cell">
                  <Pill tone={INTERRUPTED_CODE[item.code].tone}>{INTERRUPTED_CODE[item.code].label}</Pill>
                  <code className="gov-code">{item.code}</code>
                </span>
              </td>
              <td data-label="Stato e comandi">
                <span className="gov-status-cell">
                  <Pill tone={INTERRUPTED_STATE[item.state].tone}>{INTERRUPTED_STATE[item.state].label}</Pill>
                  <ResumeControl item={item} action={resumeAction && item.kind === 'agent_report' ? resumeAction(item.id) : null} taskKey={item.subject.key} />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Conteggi del riepilogo, in parole. */
export function InterruptedWorkCounts({ summary }: { summary: InterruptedWorkSummaryResponse }) {
  return (
    <DataList
      items={[
        { label: `Interruzioni negli ultimi ${summary.windowDays} giorni`, value: String(summary.total) },
        { label: 'Da riprendere', value: String(summary.open) },
        { label: 'Riprese', value: String(summary.resumed) },
        { label: 'Aperte da oltre 24 ore', value: summary.staleOpen > 0 ? <Pill tone="danger">{summary.staleOpen}</Pill> : '0' },
      ]}
    />
  );
}

/**
 * Nella scheda di un rapporto: se riprende uno interrotto, il rimando; se è interrotto, che cosa è successo, che cosa
 * può essere già avvenuto e «Chiedi di nuovo» (o il rimando al rapporto che l'ha ripreso).
 */
export function InterruptedReportSection({
  report,
  action,
}: {
  report: Pick<AgentReportResponse, 'id' | 'taskKey' | 'status' | 'outcomeCode' | 'resumesReportId' | 'resumedByReportId' | 'modelCallIds'>;
  action: ServerFormAction | null;
}) {
  const interrupted = isInterruptedReport(report);
  if (!interrupted && report.resumesReportId === null) return null;
  return (
    <div className="report-outcome">
      {report.resumesReportId !== null && (
        <p className="card-note">
          Questo rapporto riprende uno interrotto.{' '}
          <Link href={reportHref(report.resumesReportId)} className="ui-row-link">
            Apri il rapporto interrotto
          </Link>
        </p>
      )}
      {interrupted && (
        <>
          <p className="card-note">
            Il sistema non lo ha riprovato da solo: un secondo tentativo sarebbe una seconda chiamata al modello.{' '}
            {INTERRUPTED_EFFECT.model_cost.text}
          </p>
          {report.resumedByReportId !== null ? (
            <p className="card-note">
              Già chiesto di nuovo.{' '}
              <Link href={reportHref(report.resumedByReportId)} className="ui-row-link">
                Apri il rapporto che l’ha ripreso
              </Link>
            </p>
          ) : action ? (
            <ActionForm action={action} spec="agentReportResume" confirm={resumeConfirm(report.taskKey)} label="Chiedi di nuovo">
              <FormActions>
                <SubmitButton pendingLabel="Accodamento…">Chiedi di nuovo</SubmitButton>
              </FormActions>
            </ActionForm>
          ) : null}
          <p className="card-note">
            <Link href={INTERRUPTED_WORK_HREF} className="ui-row-link">
              Tutto il lavoro interrotto
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
