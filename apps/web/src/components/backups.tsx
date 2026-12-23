// Componenti dei backup (Impostazioni · Backup): passi onesti dello stato, copia e prova contro RPO e RTO, comandi
// «Copia adesso» e «Prova il ripristino» (spenti con il motivo), impostazioni a versioni con i valori proposti detti
// tali, elenco delle esecuzioni e scheda di una copia o di una prova. Tutto dall'API: nessuno stato ricavato qui. Chiave,
// cartella e comandi non compaiono mai (solo l'impronta della chiave e il nome del file). Provato in backups.test.tsx e
// mostrato con dati dimostrativi in /anteprima-stile.
import type {
  BackupRestoreCheckResponse,
  BackupRunDetailResponse,
  BackupRunResponse,
  BackupSettingsResponse,
  BackupSettingsVersionResponse,
  BackupSummaryResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import {
  BACKUP_ATTENTION_TEXT,
  BACKUP_BLOCK_TEXT,
  BACKUP_CHECK_TEXT,
  BACKUP_CONFIRM,
  BACKUP_KIND,
  BACKUP_ORIGIN,
  BACKUP_STEP_STATE,
  KEY_NOTE,
  NOT_EXTERNAL_NOTE,
  RESTORE_TEST_CONFIRM,
  RESTORE_TEST_NOTE,
  SETTINGS_CONFIRM,
  SLEEPING_NOTE,
  backupCheckDetail,
  backupErrorText,
  backupHref,
  backupStatusLabel,
  backupSteps,
  durationText,
  lastTurnText,
  nothingToWatchText,
  recoveredText,
  rpoText,
  rtoText,
} from '../lib/backup-labels';
import { fileSizeText } from '../lib/outbound-email-labels';
import { formatDate, formatDateTime } from '../lib/format';
import { ActionForm, CheckboxField, FormActions, type ServerFormAction, SubmitButton, TextAreaField, TextField } from './form';
import { buttonClass, DataList, Notice, Pill, type PillTone } from './ui';
import { isSystemSlept, systemSleptText } from '../lib/system-sleep-labels';

function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

export function BackupStatusPill({ run }: { run: Pick<BackupRunResponse, 'kind' | 'status' | 'passed'> & { errorCode?: string | null } }) {
  const label = backupStatusLabel(run);
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

/** Avviso fisso, sempre in cima: la copia non è ancora esterna. */
export function NotExternalNotice() {
  return (
    <p className="gov-uncertain gov-uncertain-on" role="note">
      <strong>Copia non ancora esterna.</strong> {NOT_EXTERNAL_NOTE}
    </p>
  );
}

/** Passi dello stato: configurazione dichiarata dal worker, poi una copia e una prova riuscite. */
export function BackupSteps({ summary }: { summary: Pick<BackupSummaryResponse, 'connection' | 'lastBackup' | 'lastRestorePassed'> }) {
  const steps = backupSteps(summary);
  return (
    <>
      <ol className="ntf-steps">
        {steps.map((step) => (
          <li key={step.key} className={cx('ntf-step', step.state === 'missing' && step.todo.length > 0 && 'ntf-step-alert')}>
            <p className="ntf-step-head">
              <span className="ntf-step-title">{step.title}</span>
              <Pill tone={BACKUP_STEP_STATE[step.state].tone}>{BACKUP_STEP_STATE[step.state].label}</Pill>
            </p>
            <p className="ntf-step-text">{step.text}</p>
            {step.todo.length > 0 && (
              <ul className="em-steps">
                {step.todo.map((todo) => (
                  <li key={todo}>{todo}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      {summary.connection.configured === null && (
        <p className="card-note">Il worker non ha ancora dichiarato la configurazione dei backup: avvialo, poi ricarica la pagina.</p>
      )}
      {summary.connection.declaredAt && <p className="card-note">Ultima dichiarazione del worker: {formatDateTime(summary.connection.declaredAt)}.</p>}
      <p className="card-note">{KEY_NOTE}</p>
    </>
  );
}

/** Ultima copia e ultima prova contro RPO e RTO proposti, con i punti da guardare. */
export function BackupObjectives({ summary }: { summary: BackupSummaryResponse }) {
  const rpo = rpoText(summary);
  const rto = rtoText(summary);
  const turn = lastTurnText(summary);
  return (
    <>
      <DataList
        items={[
          { label: 'Ultima copia', value: <ObjectiveText {...rpo} /> },
          { label: 'Ultima prova di ripristino', value: <ObjectiveText {...rto} /> },
          {
            label: 'Ultima prova riuscita',
            value: summary.lastRestorePassed
              ? `${formatDateTime(summary.lastRestorePassed.finishedAt)} (${summary.lastRestorePassed.ageDays === 0 ? 'oggi' : `${summary.lastRestorePassed.ageDays} giorni fa`})`
              : 'Mai',
          },
          ...(turn
            ? [
                {
                  label: 'Ultimo turno',
                  value: (
                    <span className="gov-status-cell">
                      <Pill tone={turn.label.tone}>{turn.label.label}</Pill>
                      <span>
                        {turn.text}
                        {summary.lastTurn?.runId && (
                          <>
                            {' '}
                            <Link href={backupHref(summary.lastTurn.runId)}>Apri la scheda</Link>
                          </>
                        )}
                      </span>
                    </span>
                  ),
                },
              ]
            : []),
          {
            label: 'Prossima copia pianificata',
            value: summary.nextBackupAt ? formatDateTime(summary.nextBackupAt) : 'Nessuna: pianificazione spenta',
          },
        ]}
      />
      {summary.lastFailed && (
        <Notice tone="error">
          Ultima esecuzione non riuscita ({BACKUP_KIND[summary.lastFailed.kind].toLowerCase()} del {formatDateTime(summary.lastFailed.finishedAt)}):{' '}
          {backupErrorText(summary.lastFailed.errorCode)} <Link href={backupHref(summary.lastFailed.id)}>Apri la scheda</Link>
        </Notice>
      )}
      {summary.attention.length > 0 ? (
        <ul className="em-steps" aria-label="Da guardare">
          {summary.attention.map((code) => (
            <li key={code}>{BACKUP_ATTENTION_TEXT[code]}</li>
          ))}
        </ul>
      ) : (
        <p className="card-note">{nothingToWatchText(summary)}</p>
      )}
      <p className="card-note">
        RPO ({summary.rpoHours} ore) e RTO ({summary.rtoHours} ore) sono obiettivi proposti, non approvati.
      </p>
    </>
  );
}

const OBJECTIVE_MARK: Record<string, string> = { success: '✓ Entro l’obiettivo', danger: '✗ Da guardare', warning: '? Da guardare' };

function ObjectiveText({ text, tone }: { text: string; tone: PillTone }) {
  return (
    <span className="gov-status-cell">
      <Pill tone={tone}>{OBJECTIVE_MARK[tone] ?? 'Da guardare'}</Pill>
      <span>{text}</span>
    </span>
  );
}

/** «Copia adesso»: con la conferma, oppure spento con il motivo. */
export function BackupRequestPanel({ summary, action }: { summary: Pick<BackupSummaryResponse, 'backupAllowed' | 'backupBlockedBy' | 'active'>; action: ServerFormAction }) {
  return (
    <>
      {summary.active && (
        <p className="card-note" role="status">
          {BACKUP_KIND[summary.active.kind]} {summary.active.status === 'running' ? 'in corso' : 'in coda'} dal {formatDateTime(summary.active.startedAt ?? summary.active.queuedAt)}.{' '}
          <Link href={backupHref(summary.active.id)}>Apri la scheda</Link>
        </p>
      )}
      {summary.backupAllowed ? (
        <ActionForm action={action} spec="backupCreate" confirm={BACKUP_CONFIRM} label="Copia adesso">
          <FormActions>
            <SubmitButton pendingLabel="Attendi…">Copia adesso</SubmitButton>
          </FormActions>
        </ActionForm>
      ) : (
        <>
          <button type="button" className={buttonClass('primary')} disabled aria-describedby="backup-blocked">
            Copia adesso
          </button>
          <p id="backup-blocked" className="card-note">
            {summary.backupBlockedBy ? BACKUP_BLOCK_TEXT[summary.backupBlockedBy] : 'Spento.'}
          </p>
        </>
      )}
    </>
  );
}

/** «Prova il ripristino» di una copia: con la conferma, oppure spento con il motivo. */
export function RestoreTestPanel({ run, action }: { run: Pick<BackupRunDetailResponse, 'restoreTestAllowed' | 'restoreTestBlockedBy'>; action: ServerFormAction }) {
  return (
    <>
      <p className="card-note">{RESTORE_TEST_NOTE}</p>
      {run.restoreTestAllowed ? (
        <ActionForm action={action} spec="backupRestoreTest" confirm={RESTORE_TEST_CONFIRM} label="Prova il ripristino">
          <FormActions>
            <SubmitButton pendingLabel="Attendi…" variant="secondary">
              Prova il ripristino
            </SubmitButton>
          </FormActions>
        </ActionForm>
      ) : (
        <>
          <button type="button" className={buttonClass('secondary')} disabled aria-describedby="restore-blocked">
            Prova il ripristino
          </button>
          <p id="restore-blocked" className="card-note">
            {run.restoreTestBlockedBy ? BACKUP_BLOCK_TEXT[run.restoreTestBlockedBy] : 'Spento.'}
          </p>
        </>
      )}
    </>
  );
}

/** Impostazioni a versioni: senza una versione i campi partono dai valori proposti, detti tali e mai applicati da soli. */
export function BackupSettingsForm({ settings, action }: { settings: BackupSettingsResponse; action: ServerFormAction }) {
  const values = settings.current ?? { enabled: false, ...settings.proposed };
  return (
    <>
      <p className="card-note">
        {settings.current
          ? `Versione ${settings.version}, salvata il ${formatDateTime(settings.current.createdAt)}. Pianificazione ${settings.current.enabled ? 'accesa' : 'spenta'}.`
          : 'Nessuna versione salvata: pianificazione spenta. I campi mostrano i valori proposti (copia alle 03:00, 14 copie, prova ogni 7 giorni): proposti, non approvati, valgono solo se li salvi.'}
      </p>
      <p className="card-note">{SLEEPING_NOTE}</p>
      <ActionForm action={action} spec="backupSettings" confirm={SETTINGS_CONFIRM} label="Impostazioni dei backup">
        <input type="hidden" name="expectedVersion" value={settings.version} />
        <div className="ui-form-grid">
          <CheckboxField name="enabled" label="Pianificazione accesa" defaultChecked={values.enabled} hint="Spenta: solo copie e prove chieste a mano." />
          <TextField name="dailyTime" label="Ora della copia giornaliera" type="time" required defaultValue={values.dailyTime} hint={`Fuso di Roma. Proposta: ${settings.proposed.dailyTime}.`} />
          <TextField
            name="keepCount"
            label="Copie da tenere"
            inputMode="numeric"
            required
            defaultValue={String(values.keepCount)}
            hint={`Da 1 a 90; le più vecchie si tolgono. Proposte: ${settings.proposed.keepCount}.`}
          />
          <TextField
            name="restoreTestEveryDays"
            label="Prova di ripristino ogni quanti giorni"
            inputMode="numeric"
            required
            defaultValue={String(values.restoreTestEveryDays)}
            hint={`Da 1 a 90, dopo la copia del giorno. Proposti: ${settings.proposed.restoreTestEveryDays}.`}
          />
        </div>
        <TextAreaField name="reason" label="Motivo (facoltativo)" rows={2} maxLength={500} counter={{ maxChars: 500 }} hint="Resta nella storia delle versioni e nell’audit." />
        <FormActions>
          <SubmitButton pendingLabel="Salvataggio…">Salva una versione nuova</SubmitButton>
        </FormActions>
      </ActionForm>
    </>
  );
}

export function BackupSettingsVersions({ versions }: { versions: readonly BackupSettingsVersionResponse[] }) {
  if (versions.length === 0) return <p className="gov-empty">Nessuna versione salvata.</p>;
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">Versioni delle impostazioni dei backup, dalla più recente</caption>
        <thead>
          <tr>
            <th scope="col">Versione</th>
            <th scope="col">Pianificazione</th>
            <th scope="col">Ora</th>
            <th scope="col" className="ui-num">
              Copie
            </th>
            <th scope="col" className="ui-num">
              Prova ogni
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
              <td data-label="Pianificazione">{version.enabled ? 'Accesa' : 'Spenta'}</td>
              <td data-label="Ora">{version.dailyTime}</td>
              <td data-label="Copie" className="ui-num">
                {version.keepCount}
              </td>
              <td data-label="Prova ogni" className="ui-num">
                {version.restoreTestEveryDays} giorni
              </td>
              <td data-label="Motivo">{version.reason ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Elenco delle esecuzioni: le non riuscite evidenziate. */
export function BackupRunsTable({ items, caption }: { items: readonly BackupRunResponse[]; caption: string }) {
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Quando</th>
            <th scope="col">Tipo</th>
            <th scope="col">Stato</th>
            <th scope="col">Origine</th>
            <th scope="col" className="ui-num">
              Durata
            </th>
            <th scope="col" className="ui-num">
              Dimensione
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((run) => (
            <tr key={run.id} className={run.status === 'failed' || (run.kind === 'restore_test' && run.status === 'completed' && !run.passed) ? 'gov-row-overdue' : undefined}>
              <th scope="row" className="ui-cell-primary">
                <Link href={backupHref(run.id)}>{formatDateTime(run.finishedAt ?? run.startedAt ?? run.queuedAt)}</Link>
              </th>
              <td data-label="Tipo">{BACKUP_KIND[run.kind]}</td>
              <td data-label="Stato">
                <span className="gov-status-cell">
                  <BackupStatusPill run={run} />
                  {run.errorCode && <span className="gov-when-kind">{run.errorCode}</span>}
                  {run.fileRemovedAt && <span className="gov-when-kind">file tolto</span>}
                </span>
              </td>
              <td data-label="Origine">{recoveredText(run) ?? (run.scheduledFor ? `${BACKUP_ORIGIN[run.origin]} (${formatDate(run.scheduledFor)})` : BACKUP_ORIGIN[run.origin])}</td>
              <td data-label="Durata" className="ui-num">
                {durationText(run.durationMs)}
              </td>
              <td data-label="Dimensione" className="ui-num">
                {run.sizeBytes === null ? '—' : fileSizeText(run.sizeBytes)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Controlli della prova: atteso e trovato, in parole; il colore non è l'unico segnale. */
export function BackupChecks({ checks }: { checks: readonly BackupRestoreCheckResponse[] }) {
  if (checks.length === 0) return <p className="gov-empty">Nessun controllo eseguito (la prova si è fermata prima).</p>;
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">Controlli della prova di ripristino</caption>
        <thead>
          <tr>
            <th scope="col">Controllo</th>
            <th scope="col">Esito</th>
            <th scope="col">Dettaglio</th>
          </tr>
        </thead>
        <tbody>
          {checks.map((check) => (
            <tr key={check.code} className={check.ok ? undefined : 'gov-row-overdue'}>
              <th scope="row" className="ui-cell-primary">
                {BACKUP_CHECK_TEXT[check.code] ?? check.code}
              </th>
              <td data-label="Esito">{check.ok ? <Pill tone="success">✓ Superato</Pill> : <Pill tone="danger">✗ Non superato</Pill>}</td>
              <td data-label="Dettaglio">{backupCheckDetail(check)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Scheda di una copia o di una prova. */
export function BackupRunDetailView({ run }: { run: BackupRunDetailResponse }) {
  const error = backupErrorText(run.errorCode);
  const recovered = recoveredText(run);
  return (
    <div className="grid">
      <div className="span-12">
        {error && <Notice tone={isSystemSlept(run.errorCode) ? 'info' : 'error'}>{isSystemSlept(run.errorCode) ? systemSleptText(run.origin) : error}</Notice>}
        <DataList
          items={[
            { label: 'Tipo', value: BACKUP_KIND[run.kind] },
            { label: 'Stato', value: <BackupStatusPill run={run} /> },
            { label: 'Origine', value: run.scheduledFor ? `${BACKUP_ORIGIN[run.origin]}, turno del ${formatDate(run.scheduledFor)}` : BACKUP_ORIGIN[run.origin] },
            ...(recovered ? [{ label: 'Turno', value: `${recovered}. È partita oltre due ore dopo: il computer dormiva, il worker era fermo o occupato, oppure la pianificazione è stata cambiata dopo quell’ora.` }] : []),
            { label: 'In coda dal', value: formatDateTime(run.queuedAt) },
            { label: 'Iniziata', value: run.startedAt ? formatDateTime(run.startedAt) : 'Non ancora' },
            { label: 'Finita', value: run.finishedAt ? formatDateTime(run.finishedAt) : 'Non ancora' },
            { label: 'Durata', value: durationText(run.durationMs) },
            ...(run.kind === 'backup'
              ? [
                  { label: 'File', value: run.fileName ? <code className="gov-code">{run.fileName}</code> : '—' },
                  { label: 'Dimensione', value: run.sizeBytes === null ? '—' : fileSizeText(run.sizeBytes) },
                  { label: 'Impronta del file (SHA-256)', value: run.fileSha256 ? <code className="gov-code">{run.fileSha256}</code> : '—' },
                  { label: 'Impronta della chiave', value: run.keyFingerprint ? <code className="gov-code">{run.keyFingerprint}</code> : '—' },
                  { label: 'Migrazioni e tabelle', value: run.migrationsCount === null ? '—' : `${run.migrationsCount} migrazioni, ${run.tablesCount ?? '—'} tabelle` },
                  { label: 'File nella cartella', value: run.fileRemovedAt ? `Tolto dalla rotazione il ${formatDateTime(run.fileRemovedAt)}` : run.fileName ? 'Presente' : '—' },
                ]
              : [
                  {
                    label: 'Copia provata',
                    value: run.sourceBackup ? (
                      <Link href={backupHref(run.sourceBackup.id)}>Copia del {formatDateTime(run.sourceBackup.finishedAt)}</Link>
                    ) : (
                      '—'
                    ),
                  },
                ]),
          ]}
        />
      </div>
      {run.kind === 'restore_test' && (
        <div className="span-12">
          <h2 className="ui-step-title">Controlli dopo il ripristino</h2>
          <BackupChecks checks={run.checks ?? []} />
        </div>
      )}
      {run.kind === 'backup' && (
        <div className="span-12">
          <h2 className="ui-step-title">Prove di ripristino di questa copia</h2>
          {run.restoreTests.length === 0 ? (
            <p className="gov-empty">Nessuna prova finora: finché non c’è, questa copia non è dimostrata.</p>
          ) : (
            <BackupRunsTable items={run.restoreTests} caption="Prove di ripristino di questa copia, dalla più recente" />
          )}
        </div>
      )}
    </div>
  );
}
