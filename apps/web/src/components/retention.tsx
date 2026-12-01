// Componenti della conservazione dei dati (Impostazioni · Conservazione): stato in parole, che cosa si toglie e che cosa
// non si tocca mai, scelta dei giorni in due passi (anteprima dall'API, poi conferma con il numero di eventi che oggi si
// toglierebbero), «Pulisci adesso» con la conferma (spento con il motivo), versioni ed elenco delle pulizie. Tutto
// dall'API: nessuno stato ricavato qui. Provato in retention.test.tsx e mostrato con dati dimostrativi in /anteprima-stile.
import type {
  RetentionPreviewResponse,
  RetentionRunResponse,
  RetentionSettingsResponse,
  RetentionSettingsVersionResponse,
  RetentionSummaryResponse,
} from '@iconweave/contracts';
import {
  RETENTION_BLOCK_TEXT,
  RETENTION_HREF,
  RETENTION_NEVER,
  RETENTION_NOTE,
  RETENTION_ORIGIN,
  RETENTION_REMOVES,
  RETENTION_STATUS,
  RETENTION_STREAM_NOTE,
  bytesText,
  retentionDeletedText,
  retentionErrorText,
  retentionRunConfirm,
  retentionSettingsConfirm,
  retentionSettingsText,
} from '../lib/retention-labels';
import { countLabel, formatDate, formatDateTime } from '../lib/format';
import { ActionForm, FormActions, type ServerFormAction, SubmitButton, TextAreaField } from './form';
import { buttonClass, DataList, Notice, Pill } from './ui';

export function RetentionStatusPill({ run }: { run: Pick<RetentionRunResponse, 'status'> }) {
  const label = RETENTION_STATUS[run.status];
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

/** Stato in parole: scelta in uso, eventi conservati, spazio, prossima e ultima pulizia. */
export function RetentionState({ summary }: { summary: RetentionSummaryResponse }) {
  const { domainEvents, workerInstances } = summary;
  return (
    <>
      <p className="card-note">{retentionSettingsText(summary.settings)}</p>
      <DataList
        items={[
          { label: 'Eventi conservati', value: `${domainEvents.count.toLocaleString('it-IT')}${domainEvents.oldestAt ? `, il più vecchio del ${formatDateTime(domainEvents.oldestAt)}` : ''}` },
          {
            label: 'Da togliere oggi',
            value:
              domainEvents.wouldDeleteNow === null
                ? 'Nessuno: giorni da tenere non scelti'
                : `${countLabel(domainEvents.wouldDeleteNow, 'evento', 'eventi')}${domainEvents.cutoffAt ? ` (più vecchi del ${formatDateTime(domainEvents.cutoffAt)})` : ''}`,
          },
          { label: 'Spazio della tabella degli eventi', value: `${bytesText(domainEvents.tableBytes)} (tutte le aziende, indici compresi)` },
          {
            label: 'Avvii del worker registrati',
            value: `${workerInstances.count.toLocaleString('it-IT')}; ${countLabel(workerInstances.deletableNow, 'si toglierebbe', 'si toglierebbero')} oggi (chiusi da oltre ${workerInstances.retentionDays} giorni e non citati)`,
          },
          { label: 'Prossima pulizia', value: summary.nextRunAt ? `${formatDateTime(summary.nextRunAt)} (ogni giorno dopo le ${summary.dailyTime})` : 'Nessuna: giorni da tenere non scelti' },
          { label: 'Ultima pulizia degli eventi', value: summary.lastRun ? <RunLine run={summary.lastRun} /> : 'Mai' },
          { label: 'Ultima pulizia degli avvii del worker', value: summary.lastSystemRun ? <RunLine run={summary.lastSystemRun} /> : 'Mai' },
        ]}
      />
      {summary.lastFailed && (
        <Notice tone="error">
          Ultima pulizia non riuscita il {formatDateTime(summary.lastFailed.finishedAt)}: {retentionErrorText(summary.lastFailed.errorCode)}
        </Notice>
      )}
    </>
  );
}

function RunLine({ run }: { run: RetentionRunResponse }) {
  return (
    <span className="gov-status-cell">
      <RetentionStatusPill run={run} />
      <span>
        {formatDateTime(run.finishedAt ?? run.startedAt ?? run.queuedAt)} · {run.status === 'failed' ? retentionErrorText(run.errorCode) : retentionDeletedText(run)}
      </span>
    </span>
  );
}

/** Che cosa si toglie e che cosa non si tocca mai. */
export function RetentionScope() {
  return (
    <>
      <h3 className="ui-step-title">Che cosa si toglie</h3>
      <ul className="em-steps">
        {RETENTION_REMOVES.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <h3 className="ui-step-title">Che cosa non si tocca mai</h3>
      <ul className="em-steps">
        {RETENTION_NEVER.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="card-note">{RETENTION_NOTE}</p>
      <p className="card-note">{RETENTION_STREAM_NOTE}</p>
    </>
  );
}

/**
 * Scelta dei giorni in due passi. Primo passo: modulo GET (`?giorni=`), precompilato con la scelta in uso o, se non c'è,
 * con il valore proposto detto tale. Secondo passo: l'anteprima dall'API e la conferma che dice quante righe si
 * toglierebbero oggi.
 */
export function RetentionSettingsForm({
  settings,
  preview,
  action,
}: {
  settings: RetentionSettingsResponse;
  preview: RetentionPreviewResponse | null;
  action: ServerFormAction;
}) {
  const current = settings.current?.domainEventsDays ?? null;
  const shown = preview?.days ?? current ?? settings.proposed.domainEventsDays;
  return (
    <>
      <form method="get" action={`${RETENTION_HREF}#giorni`} className="ui-form" aria-label="Giorni da tenere: anteprima">
        {current === null && (
          <p className="ui-hint">
            Nessuna scelta salvata: il campo mostra il valore <strong>proposto</strong> ({settings.proposed.domainEventsDays} giorni), non approvato e
            mai applicato finché non confermi.
          </p>
        )}
        <div className="ui-form-grid">
          <div className="ui-field">
            <label htmlFor="retention-days" className="ui-label">
              Giorni da tenere degli eventi
            </label>
            <input
              id="retention-days"
              name="giorni"
              type="number"
              inputMode="numeric"
              min={settings.limits.min}
              max={settings.limits.max}
              step={1}
              className="ui-input"
              defaultValue={shown}
              required
              aria-describedby="retention-days-hint"
            />
            <p id="retention-days-hint" className="ui-hint">
              Da {settings.limits.min} a {settings.limits.max}. Gli eventi più vecchi si tolgono a ogni pulizia.
            </p>
          </div>
        </div>
        <FormActions>
          <button type="submit" className={buttonClass('secondary')}>
            Rivedi prima di salvare
          </button>
        </FormActions>
      </form>
      {preview && (
        <div className="ui-form" role="region" aria-label="Conferma dei giorni da tenere">
          <p className="card-note" role="status">
            Con {countLabel(preview.days, 'giorno', 'giorni')}, oggi la pulizia toglierebbe <strong>{countLabel(preview.wouldDelete, 'evento', 'eventi')}</strong> su{' '}
            {preview.total.toLocaleString('it-IT')} (più vecchi del {formatDateTime(preview.cutoffAt)}).
          </p>
          <ActionForm action={action} spec="retentionSettings" confirm={retentionSettingsConfirm(preview, current)} label="Giorni da tenere">
            <input type="hidden" name="expectedVersion" value={settings.version} />
            <input type="hidden" name="domainEventsDays" value={preview.days} />
            <TextAreaField name="reason" label="Motivo (facoltativo)" rows={2} maxLength={500} counter={{ maxChars: 500 }} hint="Resta nella storia delle versioni e nell’audit." />
            <FormActions>
              <SubmitButton pendingLabel="Salvataggio…">Salva {countLabel(preview.days, 'giorno', 'giorni')}</SubmitButton>
            </FormActions>
          </ActionForm>
        </div>
      )}
    </>
  );
}

/** «Pulisci adesso»: con la conferma che dice quanti eventi si toglierebbero, oppure spento con il motivo. */
export function RetentionRunPanel({ summary, action }: { summary: RetentionSummaryResponse; action: ServerFormAction }) {
  return (
    <>
      {summary.active && (
        <p className="card-note" role="status">
          Pulizia {summary.active.status === 'running' ? 'in corso' : 'in coda'} dal {formatDateTime(summary.active.startedAt ?? summary.active.queuedAt)}. La pagina si
          aggiorna da sola quando finisce.
        </p>
      )}
      {summary.runAllowed ? (
        <ActionForm action={action} spec="retentionRun" confirm={retentionRunConfirm(summary)} label="Pulisci adesso">
          <FormActions>
            <SubmitButton pendingLabel="Attendi…" variant="secondary">
              Pulisci adesso
            </SubmitButton>
          </FormActions>
        </ActionForm>
      ) : (
        <>
          <button type="button" className={buttonClass('secondary')} disabled aria-describedby="retention-blocked">
            Pulisci adesso
          </button>
          <p id="retention-blocked" className="card-note">
            {summary.runBlockedBy ? RETENTION_BLOCK_TEXT[summary.runBlockedBy] : 'Spento.'}
          </p>
        </>
      )}
      <p className="card-note">Toglie solo gli eventi dell’azienda oltre i giorni scelti; gli avvii del worker li pulisce la pulizia di ogni notte.</p>
    </>
  );
}

export function RetentionSettingsVersions({ versions }: { versions: readonly RetentionSettingsVersionResponse[] }) {
  if (versions.length === 0) return <p className="gov-empty">Nessuna versione salvata.</p>;
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">Versioni delle impostazioni di conservazione, dalla più recente</caption>
        <thead>
          <tr>
            <th scope="col">Versione</th>
            <th scope="col" className="ui-num">
              Giorni
            </th>
            <th scope="col">Motivo</th>
          </tr>
        </thead>
        <tbody>
          {versions.map((version) => (
            <tr key={version.id}>
              <th scope="row" className="ui-cell-primary">
                {version.version} · {formatDateTime(version.createdAt)}
              </th>
              <td data-label="Giorni" className="ui-num">
                {version.domainEventsDays}
              </td>
              <td data-label="Motivo">{version.reason ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Elenco delle pulizie dell'azienda: le non riuscite evidenziate, con il motivo in parole. */
export function RetentionRunsTable({ items, caption }: { items: readonly RetentionRunResponse[]; caption: string }) {
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Quando</th>
            <th scope="col">Stato</th>
            <th scope="col">Origine</th>
            <th scope="col">Esito</th>
            <th scope="col">Data limite</th>
          </tr>
        </thead>
        <tbody>
          {items.map((run) => (
            <tr key={run.id} className={run.status === 'failed' ? 'gov-row-overdue' : undefined}>
              <th scope="row" className="ui-cell-primary">
                {formatDateTime(run.finishedAt ?? run.startedAt ?? run.queuedAt)}
              </th>
              <td data-label="Stato">
                <RetentionStatusPill run={run} />
              </td>
              <td data-label="Origine">{run.scheduledFor ? `${RETENTION_ORIGIN[run.origin]} (${formatDate(run.scheduledFor)})` : RETENTION_ORIGIN[run.origin]}</td>
              <td data-label="Esito">{run.status === 'failed' ? retentionErrorText(run.errorCode) : run.status === 'completed' ? retentionDeletedText(run) : '—'}</td>
              <td data-label="Data limite">
                {run.cutoffAt ? formatDateTime(run.cutoffAt) : '—'}
                {run.settingsVersion !== null && <span className="gov-when-kind"> · versione {run.settingsVersion}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
