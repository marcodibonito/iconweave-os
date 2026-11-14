import {
  CALENDAR_AGENT_KEY,
  CALENDAR_QUEUED_EXPIRY_SECONDS,
  CALENDAR_READ_OPERATIONS,
  CALENDAR_RESOURCE,
  CALENDAR_RUN_STALE_SECONDS,
  CALENDAR_WRITE_OPERATIONS,
} from '@iconweave/contracts';
import { enqueueCalendarSyncRun } from '@iconweave/database';
import { changePolicy, currentPolicy, GoogleCalendarProvider, ToolGateway } from '@iconweave/integrations';
import { FakeGoogleCalendar } from '@iconweave/integrations/testing';
import { CalendarSync, type CalendarSyncOptions } from '../calendar/sync.js';
import type { FicBench } from './fic-bench.js';

// Banco di prova del calendario: stesso PostgreSQL usa e getta del banco FiC, Google Calendar finto (fetch iniettato,
// nessuna rete, nessun servizio vero di Google). Si sostituiscono solo servizio, orologio e attesa.
// Escluso dalla compilazione (tsconfig.build.json): serve solo alle prove.

/** Credenziali finte e riconoscibili: non devono comparire in nessuna tabella, risposta o messaggio. */
export const CALENDAR_CREDENTIALS = {
  clientId: 'client-FINTO-7720.apps.googleusercontent.com',
  clientSecret: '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-DEVE-USCIRE',
  refreshToken: '1//FINTO-aggiornamento-calendario-NON-DEVE-USCIRE',
  calendarId: 'calendario-VERO-FINTO-NON-DEVE-USCIRE@group.calendar.google.com',
};

/**
 * Il proprietario concede all'agente `cfo` le letture (L0) e, se richiesto, le scritture (L1) sul solo calendario
 * dedicato, come dalla pagina Impostazioni.
 */
export async function grantCalendar(
  bench: Pick<FicBench, 'db' | 'clock'>,
  organizationId: string,
  userId: string,
  options: { writes?: boolean; writeLevel?: 'L1' | 'L2' } = {},
): Promise<void> {
  const writes = options.writes ?? true;
  const operations = [
    ...CALENDAR_READ_OPERATIONS.map((operationType) => ({ operationType, maxLevel: 'L0' as const })),
    ...(writes ? CALENDAR_WRITE_OPERATIONS.map((operationType) => ({ operationType, maxLevel: options.writeLevel ?? ('L1' as const) })) : []),
  ];
  for (const { operationType, maxLevel } of operations) {
    const { version } = await currentPolicy(bench.db, organizationId);
    await changePolicy(bench.db, {
      organizationId,
      actor: { kind: 'owner', userId },
      expectedVersion: version,
      command: {
        kind: 'grant',
        capability: {
          agentKey: CALENDAR_AGENT_KEY,
          operationType,
          maxLevel,
          allowedResources: [CALENDAR_RESOURCE],
          allowedRecipients: null,
          maxCostCentsPerAction: 0,
          expiresAt: null,
        },
      },
      reason: 'Prova',
      evidence: 'Banco di prova',
      now: bench.clock.now(),
    });
  }
}

export interface CalendarSetup {
  service: FakeGoogleCalendar;
  provider: GoogleCalendarProvider;
  gateway: ToolGateway;
  sync: CalendarSync;
  sleeps: number[];
  logs: string[];
  /** Chiamata a ogni attesa (per esempio per attivare l'arresto di emergenza tra due scritture). */
  onSleep: { hook: (() => Promise<void>) | null };
}

export function calendarSyncFor(
  bench: FicBench,
  options: { service?: FakeGoogleCalendar; configured?: boolean; requestsPerMinute?: number } & Partial<CalendarSyncOptions> = {},
): CalendarSetup {
  const service = options.service ?? new FakeGoogleCalendar(CALENDAR_CREDENTIALS);
  const configured = options.configured ?? true;
  const provider = new GoogleCalendarProvider({
    credentials: configured ? CALENDAR_CREDENTIALS : null,
    fetch: service.fetch,
    timeoutMs: 300,
    now: () => bench.clock.now().getTime(),
    ...(options.requestsPerMinute ? { requestsPerMinute: options.requestsPerMinute } : {}),
  });
  const executorId = options.executorId ?? 'worker-prova';
  const gateway = options.gateway ?? new ToolGateway({ db: bench.db, providers: [provider], executorId, clock: bench.clock, timeoutMs: 2000 });
  const sleeps: number[] = [];
  const logs: string[] = [];
  const onSleep: CalendarSetup['onSleep'] = { hook: null };
  const sync = new CalendarSync({
    db: bench.db,
    gateway,
    executorId,
    configured,
    clock: bench.clock,
    writePauseMs: 0,
    sleep: async (ms) => {
      sleeps.push(ms);
      const hook = onSleep.hook;
      onSleep.hook = null;
      await hook?.();
    },
    logger: { warn: (m: string) => void logs.push(m) },
    ...options,
  });
  return { service, provider, gateway, sync, sleeps, logs, onSleep };
}

/** Accoda una sincronizzazione come fa l'API (senza coda: il lavoro si esegue a mano nelle prove). */
export async function queueCalendarRun(bench: FicBench, organizationId: string, requestedBy: string | null): Promise<string> {
  const { run } = await enqueueCalendarSyncRun(
    bench.db,
    {
      organizationId,
      trigger: requestedBy ? 'manual' : 'schedule',
      requestedBy,
      now: bench.clock.now(),
      staleSeconds: CALENDAR_RUN_STALE_SECONDS,
      queuedExpirySeconds: CALENDAR_QUEUED_EXPIRY_SECONDS,
    },
    async () => undefined,
  );
  return run.id;
}
