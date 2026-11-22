// Scheda comprimibile di un compito in `/rapporti` (briefing, sera, CTO, rassegna della ricerca): chiusa per difetto, con
// il nome del compito e lo stato in breve nella riga chiusa; dentro, nulla cambia (intro, verifica, pulsante con la
// conferma, pianificazione, avvisi). Quando si apre da sola lo decide `taskCardOpen` di `lib/report-task-card.ts`.
import type { AgentReportPreflightResponse, AgentReportScheduleResponse, SchedulableReportTaskKey } from '@iconweave/contracts';
import type { ReactNode } from 'react';
import type { FormState } from '../lib/form-state';
import { reportTask } from '../lib/agent-report-labels';
import { type CardRead, taskCardStatus } from '../lib/report-task-card';
import { ReportPreflight, ReportRequestButton } from './agent-reports';
import { CollapsibleCard } from './collapsible-card';
import { Notice, Pill } from './ui';

export function ReportTaskCard({
  taskKey,
  preflight,
  schedule,
  open,
  action,
  children,
}: {
  taskKey: SchedulableReportTaskKey;
  preflight: CardRead<AgentReportPreflightResponse>;
  schedule: CardRead<AgentReportScheduleResponse>;
  open: boolean;
  action: (form: FormData) => Promise<FormState | undefined>;
  children: ReactNode;
}) {
  const task = reportTask(taskKey);
  const status = taskCardStatus({ preflight, schedule });
  return (
    <CollapsibleCard
      title={task.title}
      defaultOpen={open}
      className="span-12 report-task"
      status={status.map((item) => (
        <Pill key={item.label} tone={item.tone}>
          {item.label}
        </Pill>
      ))}
    >
      <p className="card-note">{task.intro}</p>
      {preflight.kind === 'ok' ? (
        <>
          <ReportPreflight preflight={preflight.data} />
          <div className="report-request">
            <ReportRequestButton preflight={preflight.data} action={action} />
          </div>
        </>
      ) : (
        <Notice tone="error">Non riesco a sapere ora chi scriverebbe {task.the}: riprova più tardi.</Notice>
      )}
      {children}
    </CollapsibleCard>
  );
}
