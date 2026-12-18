// Pianificazione dei rapporti degli agenti in `/rapporti`: per ogni compito lo stato (accesa o spenta), ora e giorni,
// prossima esecuzione e stima del mese in parole, ultimo turno o motivo del salto, blocchi all'accensione e avvisi. Il
// cambio passa da un'anteprima (modulo GET: ora e giorni nell'indirizzo, numeri calcolati dall'API) e poi da un
// salvataggio con la conferma che ripete ora, giorni, prossima esecuzione, modello, regione e stima. Nessun importo è
// ricalcolato qui. Provato in report-schedules.test.tsx.
import type {
  AgentReportPreflightResponse,
  AgentReportSchedulePreviewResponse,
  AgentReportScheduleResponse,
  SchedulableReportTaskKey,
} from '@iconweave/contracts';
import Link from 'next/link';
import { blockerFix, reportHref, reportTask } from '../lib/agent-report-labels';
import type { FormState } from '../lib/form-state';
import { reportTaskCardHref } from '../lib/report-task-card';
import {
  ENABLE_BLOCKER_TEXT,
  ESTIMATE_NOTE,
  estimateText,
  lastTurnText,
  nextRunText,
  REPORT_ORIGIN,
  type ReportSkipText,
  scheduleAnchor,
  scheduleConfirmMessage,
  scheduleModelText,
  warningsTitle,
  WEEKDAY_SHORT,
  WEEKDAY_TEXT,
  weekdaysText,
  WINDOW_NOTE,
} from '../lib/report-schedule-labels';
import { FixLine } from './agent-reports';
import { ActionForm, FormActions, SubmitButton, TextAreaField } from './form';
import { AttentionIcon, ReportIcon } from './icons';
import { DataList, EmptyState, Notice, Pill } from './ui';

type ScheduleAction = (form: FormData) => Promise<FormState | undefined>;

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** Etichetta d'origine di un rapporto, con la parola (mai solo il colore). */
export function ReportOriginPill({ origin }: { origin: string }) {
  const label = origin === 'scheduled' ? REPORT_ORIGIN.scheduled : REPORT_ORIGIN.manual;
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

function EnableBlockers({ schedule }: { schedule: Pick<AgentReportScheduleResponse, 'enableBlockers' | 'taskKey'> }) {
  if (schedule.enableBlockers.length === 0) return null;
  return (
    <div className="report-blockers" role="status">
      <p className="report-blockers-title">
        <AttentionIcon size={16} /> La pianificazione non si accende adesso:
      </p>
      <ul className="report-blockers-list">
        {schedule.enableBlockers.map((code) => (
          <li key={code}>
            <FixLine fix={ENABLE_BLOCKER_TEXT[code]} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Warnings({ codes, preflight }: { codes: AgentReportScheduleResponse['warnings']; preflight: AgentReportPreflightResponse | null }) {
  if (codes.length === 0 || !preflight) return null;
  return (
    <div className="report-blockers" role="status">
      <p className="report-blockers-title">
        <AttentionIcon size={16} /> {warningsTitle(codes)}
      </p>
      <ul className="report-blockers-list">
        {codes.map((code) => (
          <li key={code}>
            <FixLine fix={blockerFix(code, preflight)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Che cosa fare per un turno saltato, con i rimandi alle pagine dove si fa. */
function SkipAdvice({ skip }: { skip: ReportSkipText }) {
  return (
    <p className="card-note report-skip-advice">
      {skip.text}
      {skip.links.map((link) => (
        <span key={link.href}>
          {' '}
          <Link href={link.href}>{link.label}</Link>
        </span>
      ))}
    </p>
  );
}

/**
 * Nella Home, al posto del rapporto di oggi che non c'è: se il turno pianificato di oggi è saltato lo dice col motivo e
 * porta alla sua pianificazione; altrimenti il rimando per chiederlo.
 */
export function NoReportToday({
  title,
  text,
  askLabel,
  skipped,
}: {
  title: string;
  text: string;
  askLabel: string;
  skipped: { taskKey: SchedulableReportTaskKey; skip: ReportSkipText } | null;
}) {
  return (
    <EmptyState icon={skipped ? <AttentionIcon size={24} /> : <ReportIcon size={24} />} title={title}>
      {skipped ? (
        <>
          Il turno pianificato di oggi è saltato: {skipped.skip.reason}. <Link href={reportTaskCardHref(skipped.taskKey)}>Guarda la pianificazione</Link>
        </>
      ) : (
        <>
          {text} <Link href="/rapporti">{askLabel}</Link>
        </>
      )}
    </EmptyState>
  );
}

/** Modulo GET dell'anteprima: ora e giorni finiscono nell'indirizzo, la pagina chiede all'API i numeri. */
function PreviewForm({ schedule }: { schedule: AgentReportScheduleResponse }) {
  const task = reportTask(schedule.taskKey);
  const id = scheduleAnchor(schedule.taskKey);
  const time = schedule.time ?? schedule.proposed.time;
  const days = schedule.version > 0 && schedule.weekdays.length > 0 ? schedule.weekdays : schedule.proposed.weekdays;
  return (
    <form method="get" action={`/rapporti#${id}`} className="ui-form" aria-label={`Ora e giorni del ${task.title.toLowerCase()}`}>
      <input type="hidden" name="pianifica" value={schedule.taskKey} />
      {schedule.version === 0 && (
        <p className="ui-hint">
          Mai pianificato: ora e giorni sono quelli <strong>proposti</strong> ({schedule.proposed.time}, {weekdaysText(schedule.proposed.weekdays)}), non
          applicati finché non confermi.
        </p>
      )}
      <div className="ui-form-grid">
        <div className="ui-field">
          <label htmlFor={`${id}-ora`} className="ui-label">
            Ora (Roma)
          </label>
          <input id={`${id}-ora`} name="ora" type="time" step={60} className="ui-input" defaultValue={time} required />
        </div>
      </div>
      <fieldset className="ui-fieldset">
        <legend className="ui-legend">Giorni</legend>
        <div className="report-schedule-days">
          {DAYS.map((day) => (
            <span key={day} className="ui-checkbox">
              <input id={`${id}-giorno-${day}`} type="checkbox" name="giorno" value={day} defaultChecked={days.includes(day)} />
              <label htmlFor={`${id}-giorno-${day}`}>
                <abbr title={WEEKDAY_TEXT[day]}>{WEEKDAY_SHORT[day]}</abbr>
              </label>
            </span>
          ))}
        </div>
      </fieldset>
      <FormActions>
        <button type="submit" className="ui-button ui-button-secondary">
          {schedule.enabled ? 'Rivedi il cambio' : 'Rivedi prima di accendere'}
        </button>
      </FormActions>
    </form>
  );
}

/** Spegnimento: versione nuova con la pianificazione spenta, stessi ora e giorni, con conferma. */
function DisableForm({ schedule, action }: { schedule: AgentReportScheduleResponse; action: ScheduleAction }) {
  const task = reportTask(schedule.taskKey);
  return (
    <ActionForm
      action={action}
      label={`Spegni la pianificazione del ${task.title.toLowerCase()}`}
      confirm={{
        title: 'Spegnere la pianificazione?',
        message: `${task.title}: non partirà più da solo finché non riaccendi la pianificazione. Un rapporto già in coda o in preparazione resta com'è; puoi sempre chiederlo a mano.`,
        confirmLabel: 'Spegni',
      }}
    >
      <input type="hidden" name="expectedVersion" value={schedule.version} />
      <input type="hidden" name="enabled" value="false" />
      <input type="hidden" name="time" value={schedule.time ?? schedule.proposed.time} />
      {schedule.weekdays.map((day) => (
        <input key={day} type="hidden" name="weekdays" value={day} />
      ))}
      <SubmitButton variant="ghost" pendingLabel="Spegnimento…">
        Spegni la pianificazione
      </SubmitButton>
    </ActionForm>
  );
}

/** Conferma dell'anteprima: i numeri dell'API e il salvataggio con la seconda conferma che li ripete. */
function PreviewConfirm({
  schedule,
  preview,
  action,
}: {
  schedule: AgentReportScheduleResponse;
  preview: AgentReportSchedulePreviewResponse;
  action: ScheduleAction;
}) {
  const task = reportTask(schedule.taskKey);
  const blocked = preview.enableBlockers.length > 0;
  return (
    <div className="report-schedule-preview" role="region" aria-label="Conferma della pianificazione">
      <h3 className="report-schedule-title">Controlla prima di accendere</h3>
      <DataList
        items={[
          { label: 'Ora', value: `${preview.time} (ora di Roma)` },
          { label: 'Giorni', value: weekdaysText(preview.weekdays) },
          { label: 'Prossima esecuzione', value: nextRunText(preview.nextRun, true) },
          { label: 'Modello e regione', value: scheduleModelText(preview.model) },
          { label: 'Stima del mese', value: estimateText(preview.estimate) },
        ]}
      />
      <p className="card-note">{ESTIMATE_NOTE}</p>
      <EnableBlockers schedule={{ taskKey: schedule.taskKey, enableBlockers: preview.enableBlockers }} />
      {blocked ? (
        <p className="card-note">Sistema prima ciò che manca, poi rivedi la pianificazione.</p>
      ) : (
        <ActionForm
          action={action}
          label={`Accendi la pianificazione del ${task.title.toLowerCase()}`}
          confirm={{
            title: 'Accendere la pianificazione?',
            message: scheduleConfirmMessage({
              taskTitle: task.title,
              time: preview.time,
              weekdays: preview.weekdays,
              nextRun: preview.nextRun,
              model: preview.model,
              estimate: preview.estimate,
              windowMinutes: schedule.windowMinutes,
            }),
            confirmLabel: 'Accendi',
          }}
        >
          <input type="hidden" name="expectedVersion" value={schedule.version} />
          <input type="hidden" name="enabled" value="true" />
          <input type="hidden" name="time" value={preview.time} />
          {preview.weekdays.map((day) => (
            <input key={day} type="hidden" name="weekdays" value={day} />
          ))}
          <TextAreaField name="reason" label="Motivo (facoltativo)" rows={2} maxLength={500} hint="Finisce nell'audit con la versione nuova." />
          <FormActions>
            <SubmitButton pendingLabel="Salvataggio…">{schedule.enabled ? 'Salva il cambio' : 'Accendi la pianificazione'}</SubmitButton>
            <Link href={reportTaskCardHref(schedule.taskKey)} className="ui-button ui-button-ghost">
              Annulla
            </Link>
          </FormActions>
        </ActionForm>
      )}
    </div>
  );
}

/** Pianificazione di un compito, dentro la sua scheda in `/rapporti`. */
export function ReportSchedulePanel({
  schedule,
  preflight,
  preview,
  previewError,
  action,
}: {
  schedule: AgentReportScheduleResponse;
  preflight: AgentReportPreflightResponse | null;
  preview: AgentReportSchedulePreviewResponse | null;
  previewError: string | null;
  action: ScheduleAction;
}) {
  const turn = lastTurnText(schedule.lastTurn);
  return (
    <section className="report-schedule" id={scheduleAnchor(schedule.taskKey)} aria-label="Pianificazione">
      <h3 className="report-schedule-title">
        Pianificazione{' '}
        <Pill tone={schedule.enabled ? 'success' : 'neutral'}>{schedule.enabled ? 'Accesa' : 'Spenta'}</Pill>
      </h3>
      <DataList
        items={[
          {
            label: 'Quando',
            value: schedule.enabled && schedule.time ? `${schedule.time} (ora di Roma), ${weekdaysText(schedule.weekdays)}` : 'Non parte da solo',
          },
          { label: 'Prossima esecuzione', value: nextRunText(schedule.nextRun, schedule.enabled) },
          { label: 'Stima del mese', value: schedule.enabled ? estimateText(schedule.estimate) : '—' },
          {
            label: 'Ultimo turno',
            value: turn.reportId ? (
              <>
                {turn.text} <Link href={reportHref(turn.reportId)}>Apri il rapporto</Link>
              </>
            ) : (
              turn.text
            ),
          },
        ]}
      />
      {schedule.enabled && turn.skip && <SkipAdvice skip={turn.skip} />}
      <p className="card-note">{WINDOW_NOTE(schedule.windowMinutes)}</p>
      {schedule.enabled && <p className="card-note">{ESTIMATE_NOTE}</p>}
      <EnableBlockers schedule={schedule} />
      <Warnings codes={schedule.warnings} preflight={preflight} />
      {previewError && <Notice tone="error">{previewError}</Notice>}
      {preview ? <PreviewConfirm schedule={schedule} preview={preview} action={action} /> : <PreviewForm schedule={schedule} />}
      {schedule.enabled && !preview && <DisableForm schedule={schedule} action={action} />}
    </section>
  );
}
