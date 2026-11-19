// Smistamento della posta del CMO nelle pagine della posta: il pannello del lotto «Smista con il CMO» in `/posta` (chi
// smisterebbe, dove, quanti candidati, i dati in parole, il costo massimo; spento con il motivo e il rimando che lo
// risolve) e la sezione della scheda di un candidato (verifica preventiva per quel candidato, richiesta con la conferma,
// ultimo esito come testo semplice, aggiornamento automatico mentre è in corso). Nessun comando qui accetta o scarta.
import type { AgentReportPreflightResponse, AgentReportResponse, MailCandidateResponse, MailTriageBatchPreflightResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { requestMailTriage } from '../app/posta/triage-actions';
import { entryLine, plannedCandidates, preflightPlaceText, reportHref, reportTask } from '../lib/agent-report-labels';
import { apiGet } from '../lib/api-data';
import type { FormState } from '../lib/form-state';
import { formatDateTime } from '../lib/format';
import { batchConfirmMessage, batchCostText, batchSkippedText, MAIL_TASK, MAIL_TRIAGE_LIMITS_NOTE, triageOfReport } from '../lib/mail-triage-labels';
import { ReportFacts, ReportOutcome, ReportPreflight, ReportRequestButton, ReportStatusPill } from './agent-reports';
import { AutoRefresh } from './auto-refresh';
import { ActionForm, SubmitButton } from './form';
import { MailTriageText } from './mail-triage';
import { DataList, Notice } from './ui';

const BATCH_LABEL = 'Smista con il CMO';

/**
 * Pannello del lotto: quanti candidati partirebbero e quanti no, il costo massimo, la verifica del compito (modello,
 * regione, strada, riserva, tetto) e il pulsante, spento con il motivo quando non partirebbe.
 */
export function MailTriageBatchPanel({
  batch,
  action,
}: {
  batch: MailTriageBatchPreflightResponse;
  action: (form: FormData) => Promise<FormState | undefined>;
}) {
  const { first } = plannedCandidates(batch.preflight);
  const skipped = batchSkippedText(batch.skipped);
  const preflight: AgentReportPreflightResponse = { ...batch.preflight, blockers: batch.blockers, canStart: batch.canStart };
  return (
    <div className="report-text">
      <p className="card-note">{reportTask(MAIL_TASK).intro}</p>
      <DataList
        items={[
          {
            label: 'Candidati da smistare',
            value:
              batch.eligibleTotal > batch.eligible
                ? `${batch.eligible} adesso (dal più recente), su ${batch.eligibleTotal}: al più ${batch.limit} per volta`
                : String(batch.eligible),
          },
          { label: 'Lasciati fuori', value: skipped || 'Nessuno' },
          { label: 'Costo massimo del lotto', value: batchCostText(batch) },
        ]}
      />
      <ReportPreflight preflight={preflight} />
      <div className="report-request">
        {batch.canStart ? (
          <ActionForm
            action={action}
            label={BATCH_LABEL}
            confirm={{
              title: `Smistare ${batch.eligible === 1 ? 'il candidato' : `${batch.eligible} candidati`} con il CMO?`,
              message: batchConfirmMessage(batch, first?.entry ? entryLine(first.entry) : null, preflightPlaceText(batch.preflight)),
              confirmLabel: BATCH_LABEL,
            }}
          >
            <SubmitButton pendingLabel="Accodamento…">{BATCH_LABEL}</SubmitButton>
          </ActionForm>
        ) : (
          <button type="button" className="ui-button ui-button-primary" disabled aria-describedby={`report-blockers-${MAIL_TASK.replace(/[^a-z0-9_-]/gi, '-')}`}>
            {BATCH_LABEL}
          </button>
        )}
      </div>
      <p className="card-note">{MAIL_TRIAGE_LIMITS_NOTE}</p>
    </div>
  );
}

/** Sezione «Smistamento del CMO» nella scheda di un candidato. */
export async function MailTriageSection({ candidate }: { candidate: MailCandidateResponse }) {
  const id = encodeURIComponent(candidate.id);
  const triage = candidate.triage;
  const [preflight, latest] = await Promise.all([
    candidate.status === 'pending'
      ? apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${MAIL_TASK}&mailCandidateId=${id}`)
      : Promise.resolve(null),
    triage ? apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(triage.reportId)}`) : Promise.resolve(null),
  ]);
  const refreshing = (preflight?.kind === 'ok' && preflight.data.pending !== null) || (triage !== null && (triage.status === 'queued' || triage.status === 'running'));
  const action = requestMailTriage.bind(null, candidate.id);
  const shown = latest?.kind === 'ok' ? triageOfReport(latest.data) : null;

  return (
    <div className="report-text">
      <AutoRefresh active={refreshing} />
      <p className="card-note">{MAIL_TRIAGE_LIMITS_NOTE}</p>
      {preflight === null ? (
        <p className="card-note">Il candidato è già deciso: non si smista più.</p>
      ) : preflight.kind === 'ok' ? (
        <>
          <ReportPreflight preflight={preflight.data} />
          {preflight.data.facts !== null && (
            <details className="approval-raw">
              <summary>Dati che partirebbero adesso, campo per campo</summary>
              <ReportFacts input={preflight.data.facts} inputHash={null} taskKey={MAIL_TASK} />
            </details>
          )}
          <div className="report-request">
            <ReportRequestButton preflight={preflight.data} action={action} />
          </div>
        </>
      ) : (
        <Notice tone="error">Non riesco a sapere ora chi smisterebbe il messaggio: riprova più tardi.</Notice>
      )}

      <h3 className="report-subtitle">Ultimo smistamento</h3>
      {triage === null ? (
        <p className="card-note">Nessuno smistamento chiesto finora per questo messaggio.</p>
      ) : latest?.kind === 'ok' ? (
        <>
          <p className="report-level">
            <ReportStatusPill status={latest.data.status} />{' '}
            <span className="ui-item-detail">chiesto il {formatDateTime(latest.data.requestedAt)}</span>{' '}
            <Link href={reportHref(latest.data.id)} className="ui-row-link">
              Apri il rapporto completo
            </Link>
          </p>
          {shown ? <MailTriageText output={shown.output} checks={shown.checks} /> : <ReportOutcome report={latest.data} />}
        </>
      ) : (
        <Notice tone="error">Non riesco a leggere ora l’ultimo smistamento: riprova più tardi.</Notice>
      )}
      <p className="card-note">
        <Link href={`/rapporti?compito=${MAIL_TASK}`} className="ui-row-link">
          Tutti gli smistamenti della posta
        </Link>
      </p>
    </div>
  );
}
