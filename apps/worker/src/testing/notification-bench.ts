import { NOTIFICATION_OPERATION, NOTIFIER_AGENT_KEY, TELEGRAM_CHAT_RESOURCE } from '@iconweave/contracts';
import { type Database, type readConnectionNotices, sql } from '@iconweave/database';
import { changePolicy, currentPolicy, TelegramProvider, ToolGateway, type ToolProvider } from '@iconweave/integrations';
import { FAKE_TELEGRAM_CHAT_ID, FAKE_TELEGRAM_TOKEN, FakeProvider, FakeTelegram } from '@iconweave/integrations/testing';
import { Notifier } from '../notifications/notifier.js';

// Banco di prova delle notifiche: PostgreSQL reale (database usa e getta del banco FiC), Telegram finto (fetch
// iniettato, nessuna rete). Si sostituiscono solo il servizio e l'orologio, mai il Governor né il Gateway.
// Escluso dalla compilazione (tsconfig.build.json): serve solo alle prove.

export const TELEGRAM_CREDENTIALS = { botToken: FAKE_TELEGRAM_TOKEN, chatId: FAKE_TELEGRAM_CHAT_ID };

type Owner = { db: Database; clock: { now(): Date } };

async function grant(
  bench: Owner,
  organizationId: string,
  userId: string,
  agentKey: string,
  operationType: string,
  maxLevel: 'L0' | 'L1' | 'L2',
  allowedResources: string[] | null = null,
) {
  const { version } = await currentPolicy(bench.db, organizationId);
  await changePolicy(bench.db, {
    organizationId,
    actor: { kind: 'owner', userId },
    expectedVersion: version,
    command: {
      kind: 'grant',
      capability: {
        agentKey,
        operationType,
        maxLevel,
        allowedResources,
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

/** Il proprietario concede al `notifier` l'invio delle notifiche sulla risorsa `telegram:proprietario` (come da Impostazioni). */
export const grantNotifier = (bench: Owner, organizationId: string, userId: string) =>
  grant(bench, organizationId, userId, NOTIFIER_AGENT_KEY, NOTIFICATION_OPERATION, 'L0', [TELEGRAM_CHAT_RESOURCE]);

/** Il `cmo` può chiedere il consenso per una email (L2) e il `cfo` scrivere sul calendario (L1): servono le richieste. */
export async function grantOthers(bench: Owner, organizationId: string, userId: string): Promise<void> {
  await grant(bench, organizationId, userId, 'cmo', 'mail.message.send', 'L2');
  await grant(bench, organizationId, userId, 'cfo', 'calendar.event.create', 'L1');
}

export interface NotificationSetup {
  service: FakeTelegram;
  provider: TelegramProvider;
  others: { gmail: FakeProvider; calendar: FakeProvider };
  gateway: ToolGateway;
  notifier: Notifier;
  logs: string[];
}

export function notifierFor(
  bench: Owner,
  options: {
    service?: FakeTelegram;
    linkBase?: string | null;
    executorId?: string;
    configured?: boolean;
    timeoutMs?: number;
    countSignals?: (organizationId: string, now: Date) => Promise<number>;
    readConnections?: typeof readConnectionNotices;
  } = {},
): NotificationSetup {
  const service = options.service ?? new FakeTelegram();
  const provider = new TelegramProvider({ credentials: TELEGRAM_CREDENTIALS, fetch: service.fetch, timeoutMs: options.timeoutMs ?? 300 });
  const gmail = new FakeProvider({ name: 'gmail', operations: ['mail.message.send'] });
  const calendar = new FakeProvider({ name: 'google-calendar', operations: ['calendar.event.create'] });
  const configured = options.configured ?? true;
  const providers: ToolProvider[] = [gmail, calendar, ...(configured ? [provider] : [])];
  const gateway = new ToolGateway({
    db: bench.db,
    providers,
    executorId: options.executorId ?? 'worker-notifiche',
    clock: bench.clock,
    timeoutMs: 2000,
  });
  const logs: string[] = [];
  const notifier = new Notifier({
    db: bench.db,
    gateway,
    configured,
    linkBase: options.linkBase === undefined ? 'https://os.example.it' : options.linkBase,
    logger: { log: (m) => void logs.push(m), warn: (m) => void logs.push(m) },
    ...(options.countSignals ? { countSignals: options.countSignals } : {}),
    ...(options.readConnections ? { readConnections: options.readConnections } : {}),
  });
  return { service, provider, others: { gmail, calendar }, gateway, notifier, logs };
}

/** Preferenze dell'azienda (sostituite): per le prove che non riguardano gli orari, nessun silenzio e nessun riepilogo. */
export async function setSettings(
  db: Database,
  organizationId: string,
  userId: string,
  fields: Partial<{
    approvals: boolean;
    uncertain: boolean;
    failures: boolean;
    digest: boolean;
    modelBudget: boolean;
    agentReports: boolean;
    modelOverrides: boolean;
    backups: boolean;
    agentTasks: boolean;
    quietStart: number;
    quietEnd: number;
    digestAt: number;
  }> = {},
): Promise<void> {
  const row = {
    approvals: fields.approvals ?? true,
    uncertain: fields.uncertain ?? true,
    failures: fields.failures ?? true,
    digest: fields.digest ?? false,
    modelBudget: fields.modelBudget ?? true,
    agentReports: fields.agentReports ?? true,
    modelOverrides: fields.modelOverrides ?? true,
    backups: fields.backups ?? true,
    agentTasks: fields.agentTasks ?? true,
    quietStart: fields.quietStart ?? 0,
    quietEnd: fields.quietEnd ?? 0,
    digestAt: fields.digestAt ?? 450,
  };
  await db.execute(sql`
    insert into notification_settings (organization_id, approvals_enabled, uncertain_enabled, failures_enabled, digest_enabled,
      model_budget_enabled, agent_reports_enabled, model_overrides_enabled, backups_enabled, agent_tasks_enabled, quiet_start_minute, quiet_end_minute, digest_minute, version, updated_by)
    values (${organizationId}, ${row.approvals}, ${row.uncertain}, ${row.failures}, ${row.digest}, ${row.modelBudget}, ${row.agentReports}, ${row.modelOverrides}, ${row.backups}, ${row.agentTasks}, ${row.quietStart},
      ${row.quietEnd}, ${row.digestAt}, 1, ${userId})
    on conflict (organization_id) do update set approvals_enabled = excluded.approvals_enabled,
      uncertain_enabled = excluded.uncertain_enabled, failures_enabled = excluded.failures_enabled,
      digest_enabled = excluded.digest_enabled, model_budget_enabled = excluded.model_budget_enabled,
      agent_reports_enabled = excluded.agent_reports_enabled, model_overrides_enabled = excluded.model_overrides_enabled,
      backups_enabled = excluded.backups_enabled, agent_tasks_enabled = excluded.agent_tasks_enabled,
      quiet_start_minute = excluded.quiet_start_minute,
      quiet_end_minute = excluded.quiet_end_minute, digest_minute = excluded.digest_minute,
      version = notification_settings.version + 1, updated_by = excluded.updated_by`);
}

/** Un'esecuzione fallita (importazione, lettura della posta, sincronizzazione), come la chiude il worker. */
export async function failedRun(
  db: Database,
  organizationId: string,
  kind: 'import' | 'mail' | 'calendar',
  outcomeCode = 'NETWORK',
  trigger: 'manual' | 'schedule' = 'manual',
): Promise<string> {
  // Chiesta a mano se non si dice altro: una pianificata con un errore passeggero avvisa solo a tentativi finiti.
  const by = trigger === 'manual' ? sql`(select id from users where organization_id = ${organizationId} limit 1)` : sql`null`;
  const insert =
    kind === 'import'
      ? sql`insert into import_runs (organization_id, source, trigger, requested_by) values (${organizationId}, 'fatture_in_cloud', ${trigger}, ${by}) returning id`
      : kind === 'mail'
        ? sql`insert into mail_runs (organization_id, purpose, trigger, requested_by) values (${organizationId}, 'leads', ${trigger}, ${by}) returning id`
        : sql`insert into calendar_sync_runs (organization_id, trigger, requested_by) values (${organizationId}, ${trigger}, ${by}) returning id`;
  const [row] = await db.execute<{ id: string }>(insert);
  const id = row?.id as string;
  const table = kind === 'import' ? 'import_runs' : kind === 'mail' ? 'mail_runs' : 'calendar_sync_runs';
  await db.execute(sql`update ${sql.identifier(table)} set status = 'failed', outcome_code = ${outcomeCode},
    message = 'Servizio non raggiungibile', finished_at = now() where id = ${id}`);
  return id;
}

/** Un'esecuzione riuscita, che prova le credenziali (la sincronizzazione ha guardato almeno una scadenza). */
export async function completedRun(db: Database, organizationId: string, kind: 'import' | 'mail' | 'calendar'): Promise<string> {
  const insert =
    kind === 'import'
      ? sql`insert into import_runs (organization_id, source, trigger) values (${organizationId}, 'fatture_in_cloud', 'schedule') returning id`
      : kind === 'mail'
        ? sql`insert into mail_runs (organization_id, purpose, trigger) values (${organizationId}, 'f24', 'schedule') returning id`
        : sql`insert into calendar_sync_runs (organization_id, trigger) values (${organizationId}, 'schedule') returning id`;
  const [row] = await db.execute<{ id: string }>(insert);
  const id = row?.id as string;
  const table = kind === 'import' ? 'import_runs' : kind === 'mail' ? 'mail_runs' : 'calendar_sync_runs';
  const window =
    kind === 'import' ? sql`, window_from = current_date` : kind === 'mail' ? sql`, window_from = now() - interval '1 day', window_to = now(), scan_before = now()` : sql``;
  await db.execute(sql`update ${sql.identifier(table)} set status = 'running', started_at = now()${window} where id = ${id}`);
  await db.execute(sql`update ${sql.identifier(table)} set status = 'completed', finished_at = now()
    ${kind === 'calendar' ? sql`, deadlines_examined = 1` : sql``} where id = ${id}`);
  return id;
}
