// Dati dimostrativi della ripresa del lavoro interrotto (anteprima dello stile, solo in sviluppo): un rapporto chiuso
// dall'arresto ordinato del worker, da chiedere di nuovo; un briefing chiuso da un worker perso e già ripreso; una
// sincronizzazione del calendario interrotta con un'azione rimasta incerta; un'azione esterna incerta da oltre 24 ore.
// Nessuna chiamata all'API.
import type { InterruptedWorkItem, InterruptedWorkSummaryResponse } from '@iconweave/contracts';

const item = (overrides: Partial<InterruptedWorkItem> & Pick<InterruptedWorkItem, 'kind' | 'id' | 'code'>): InterruptedWorkItem => ({
  subject: { key: 'cto.system_report', subjectKind: null, subjectId: null },
  at: '2026-11-30T08:12:00.000Z',
  startedAt: '2026-11-30T08:10:30.000Z',
  pickedUpBy: 'owner',
  possibleEffect: 'model_cost',
  state: 'open',
  resumedBy: null,
  resumable: false,
  ledgerId: null,
  uncertainLedgerIds: [],
  stale: false,
  ...overrides,
});

export const DEMO_INTERRUPTED_ITEMS: InterruptedWorkItem[] = [
  item({
    kind: 'ledger',
    id: '00000000-0000-4000-8000-00000000f104',
    code: 'UNKNOWN',
    subject: { key: 'mail.message.send', subjectKind: null, subjectId: null },
    at: '2026-11-28T16:40:00.000Z',
    startedAt: null,
    possibleEffect: 'external_uncertain',
    ledgerId: '00000000-0000-4000-8000-00000000f104',
    stale: true,
  }),
  item({ kind: 'agent_report', id: '00000000-0000-4000-8000-00000000f101', code: 'WORKER_STOPPED', resumable: true }),
  item({
    kind: 'calendar',
    id: '00000000-0000-4000-8000-00000000f103',
    code: 'WORKER_LOST',
    subject: { key: 'calendar', subjectKind: null, subjectId: null },
    at: '2026-11-30T07:02:00.000Z',
    startedAt: '2026-11-30T07:00:00.000Z',
    pickedUpBy: 'schedule',
    possibleEffect: 'external_uncertain',
    uncertainLedgerIds: ['00000000-0000-4000-8000-00000000f105'],
  }),
  item({
    kind: 'agent_report',
    id: '00000000-0000-4000-8000-00000000f102',
    code: 'WORKER_LOST',
    subject: { key: 'ceo.task_planning', subjectKind: null, subjectId: null },
    at: '2026-11-29T08:08:00.000Z',
    startedAt: '2026-11-29T08:00:05.000Z',
    pickedUpBy: 'schedule',
    state: 'resumed',
    resumedBy: { kind: 'agent_report', id: '00000000-0000-4000-8000-00000000f106', at: '2026-11-29T08:20:00.000Z' },
  }),
];

export const DEMO_INTERRUPTED_SUMMARY: InterruptedWorkSummaryResponse = {
  windowDays: 30,
  total: 4,
  open: 3,
  resumed: 1,
  staleOpen: 1,
  byKind: {
    agent_report: { open: 1, resumed: 1 },
    model_comparison: { open: 0, resumed: 0 },
    backup: { open: 0, resumed: 0 },
    import: { open: 0, resumed: 0 },
    mail: { open: 0, resumed: 0 },
    calendar: { open: 1, resumed: 0 },
    ledger: { open: 1, resumed: 0 },
  },
};

/** Scheda di un rapporto interrotto dall'arresto del worker (solo i campi che servono alla sezione). */
export const DEMO_INTERRUPTED_REPORT = {
  id: '00000000-0000-4000-8000-00000000f101',
  taskKey: 'cto.system_report',
  status: 'failed' as const,
  outcomeCode: 'WORKER_STOPPED',
  resumesReportId: null,
  resumedByReportId: null,
  modelCallIds: ['00000000-0000-4000-8000-00000000f107'],
};
