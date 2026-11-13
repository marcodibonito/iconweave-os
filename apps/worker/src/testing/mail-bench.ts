import {
  MAIL_AGENT_KEYS,
  MAIL_OPERATIONS,
  MAIL_QUEUED_EXPIRY_SECONDS,
  MAIL_RESOURCE,
  MAIL_RUN_STALE_SECONDS,
  type MailPurpose,
} from '@iconweave/contracts';
import { enqueueMailRun } from '@iconweave/database';
import { changePolicy, currentPolicy, GmailProvider, ToolGateway } from '@iconweave/integrations';
import { FakeGmail } from '@iconweave/integrations/testing';
import { MailImporter, type MailImporterOptions } from '../mail/importer.js';
import type { FicBench } from './fic-bench.js';

// Banco di prova della lettura della posta: stesso PostgreSQL usa e getta del banco FiC, Gmail finto (fetch
// iniettato, nessuna rete, nessun servizio vero di Google). Si sostituiscono solo servizio, orologio e attesa.
// Escluso dalla compilazione (tsconfig.build.json): serve solo alle prove.

/** Credenziali finte e riconoscibili: non devono comparire in nessuna tabella, risposta o messaggio. */
export const MAIL_CREDENTIALS = {
  clientId: 'client-FINTO-4411.apps.googleusercontent.com',
  clientSecret: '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-USCIRE',
  refreshToken: '1//FINTO-aggiornamento-posta-NON-DEVE-USCIRE',
  mailbox: 'amministrazione@ideaware.example',
};

/** Il proprietario concede all'agente dello scopo le sue letture (come dalla pagina Impostazioni). */
export async function grantMailReads(
  bench: Pick<FicBench, 'db' | 'clock'>,
  organizationId: string,
  userId: string,
  purposes: readonly MailPurpose[] = ['leads', 'f24'],
): Promise<void> {
  for (const purpose of purposes) {
    for (const operationType of MAIL_OPERATIONS[purpose]) {
      const { version } = await currentPolicy(bench.db, organizationId);
      await changePolicy(bench.db, {
        organizationId,
        actor: { kind: 'owner', userId },
        expectedVersion: version,
        command: {
          kind: 'grant',
          capability: {
            agentKey: MAIL_AGENT_KEYS[purpose],
            operationType,
            maxLevel: 'L0',
            allowedResources: [MAIL_RESOURCE],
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
}

export interface MailSetup {
  service: FakeGmail;
  importer: MailImporter;
  sleeps: number[];
  logs: string[];
}

export function mailImporterFor(
  bench: FicBench,
  options: { service?: FakeGmail; configured?: boolean; unitsPerMinute?: number } & Partial<MailImporterOptions> = {},
): MailSetup {
  const service = options.service ?? new FakeGmail(MAIL_CREDENTIALS);
  const provider = new GmailProvider({
    credentials: options.configured === false ? null : MAIL_CREDENTIALS,
    fetch: service.fetch,
    timeoutMs: 300,
    now: () => bench.clock.now().getTime(),
    ...(options.unitsPerMinute ? { unitsPerMinute: options.unitsPerMinute } : {}),
  });
  const executorId = options.executorId ?? 'worker-prova';
  const gateway = options.gateway ?? new ToolGateway({ db: bench.db, providers: [provider], executorId, clock: bench.clock, timeoutMs: 2000 });
  const sleeps: number[] = [];
  const logs: string[] = [];
  const importer = new MailImporter({
    db: bench.db,
    gateway,
    importFrom: '2026-11-01',
    mailbox: options.configured === false ? null : MAIL_CREDENTIALS.mailbox,
    executorId,
    clock: bench.clock,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    logger: { log: (m: string) => void logs.push(m), warn: (m: string) => void logs.push(m) },
    ...options,
  });
  return { service, importer, sleeps, logs };
}

/** Accoda una lettura come fa l'API (senza coda: il lavoro si esegue a mano nelle prove). */
export async function queueMailRun(bench: FicBench, organizationId: string, purpose: MailPurpose, requestedBy: string | null): Promise<string> {
  const { run } = await enqueueMailRun(
    bench.db,
    {
      organizationId,
      purpose,
      trigger: requestedBy ? 'manual' : 'schedule',
      requestedBy,
      now: bench.clock.now(),
      staleSeconds: MAIL_RUN_STALE_SECONDS,
      queuedExpirySeconds: MAIL_QUEUED_EXPIRY_SECONDS,
    },
    async () => undefined,
  );
  return run.id;
}
