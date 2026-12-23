import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { checkMigrationsAtStartup, createDatabase, type Database, sql } from '@iconweave/database';
import {
  FattureInCloudProvider,
  GmailProvider,
  GoogleCalendarProvider,
  ModelGateway,
  TelegramProvider,
  ToolGateway,
} from '@iconweave/integrations';
import { PgBoss } from 'pg-boss';
import { sendAgentReportInTransaction, startAgentReportWorkers } from './agent-reports/queue.js';
import { AgentReportRunner } from './agent-reports/runner.js';
import { AgentReportScheduler, startAgentReportScheduleWorkers } from './agent-reports/scheduler.js';
import { AgentTaskHeartbeat, startAgentTaskHeartbeatWorkers } from './agent-reports/heartbeat.js';
import { sendModelComparisonInTransaction, startModelComparisonWorkers } from './model-comparisons/queue.js';
import { ModelComparisonRunner } from './model-comparisons/runner.js';
import { ApprovalExecutor } from './approvals/executor.js';
import { startApprovalWorkers } from './approvals/queue.js';
import { type CalendarWorkerConfig, readCalendarConfig } from './calendar/config.js';
import { calendarSyncEnabled, enqueueCalendarSync, startCalendarWorkers } from './calendar/queue.js';
import { CalendarSync } from './calendar/sync.js';
import { type FicWorkerConfig, readFicConfig } from './fic/config.js';
import { FicImporter } from './fic/importer.js';
import { startFicWorkers } from './fic/queue.js';
import { type MailWorkerConfig, readMailConfig, readMailSendCredentials } from './mail/config.js';
import { MailImporter } from './mail/importer.js';
import { declareChatGptState, declareModelRoutes, inspectChatGptRoute, modelProvidersSetup, readModelConfig } from './models/config.js';
import { startMailWorkers } from './mail/queue.js';
import { mailSendSetup } from './mail/send.js';
import { ficWriteSetup, readFicWriteCredentials } from './fic/write.js';
import { describeNotificationConfig, readNotificationConfig } from './notifications/config.js';
import { Notifier } from './notifications/notifier.js';
import { startNotificationWorkers } from './notifications/queue.js';
import { startVerificationWorkers } from './reconciliation/queue.js';
import { LedgerVerifier } from './reconciliation/verifier.js';
import { runStartupStep } from './safe-steps.js';
import { describeBackupConfig, inspectBackupConfig, readBackupConfig } from './backups/config.js';
import { BackupScheduler, declareBackupConfig, sendBackupInTransaction, startBackupWorkers } from './backups/queue.js';
import { BackupRunner } from './backups/runner.js';
import { RetentionScheduler, sendRetentionInTransaction, startRetentionWorkers } from './retention/queue.js';
import { RetentionRunner } from './retention/runner.js';
import { type ReadSchedules, retireOldSchedules, ScheduledReads, scheduledReadSenders, startScheduledReads } from './scheduled-reads/queue.js';
import { SystemPresence } from './system-presence.js';
import { WorkerInstanceMonitor } from './worker-instance.js';

export const WORKER_OPTIONS = Symbol('WORKER_OPTIONS');

export interface WorkerOptions {
  databaseUrl: string;
  /** Variabili d'ambiente da cui leggere la configurazione (predefinito `process.env`). */
  env?: NodeJS.ProcessEnv;
  /** Solo per le prove: `fetch` del servizio finto al posto della rete. */
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  /** Cartella del progetto: il file delle credenziali di ChatGPT non può starci (predefinita: la radice del repository). */
  projectRoot?: string;
  /** Solo per le prove: minuti di veglia del computer prima dei lavori pianificati (predefinito 3, puntata 107). */
  awakeMinMinutes?: number;
}

/** Radice del repository, da `apps/worker/dist/worker.service.js` (o da `src/` nelle prove). */
const DEFAULT_PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/**
 * Worker senza server HTTP: code pg-boss delle importazioni da Fatture in Cloud, della lettura della posta, della
 * sincronizzazione del calendario delle scadenze (con le letture pianificate), delle azioni approvate dal
 * proprietario (invio di email compreso, con la scadenza periodica dei consensi), della verifica delle azioni incerte e del
 * controllo periodico delle notifiche Telegram al proprietario (solo invio: il bot non legge nulla). Le credenziali di Fatture in
 * Cloud, Gmail, Google Calendar e Telegram le legge solo lui, e le passa solo ai fornitori dentro il Tool Gateway; quelle dei
 * modelli (Anthropic, Bedrock, OpenAI, OpenRouter, LM Studio, ChatGPT con l'abbonamento) solo agli adattatori della porta d'ingresso dei modelli,
 * usata dai rapporti degli agenti (oggi il rapporto tecnico del CTO, chiesto dal proprietario: coda `agent-report`).
 */
@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Worker');
  private connection?: { db: Database; close: () => Promise<void> };
  private boss?: PgBoss;
  /** Porta d'ingresso delle chiamate ai modelli: la usano i rapporti degli agenti. */
  private modelGateway?: ModelGateway;
  /** Istanza del worker (migrazione 0063): battito, giro di controllo e chiusura del lavoro in corso all'arresto. */
  private instance?: WorkerInstanceMonitor;
  /** Presenza del computer (puntata 107): una sola per tutto il worker, un campione ogni 15 s. */
  private presence?: SystemPresence;
  private readonly executorId = `worker-${hostname().slice(0, 40)}-${process.pid}-${randomBytes(4).toString('hex')}`;

  constructor(@Inject(WORKER_OPTIONS) private readonly options: WorkerOptions) {}

  async onApplicationBootstrap(): Promise<void> {
    const env = this.options.env ?? process.env;
    const config: FicWorkerConfig = readFicConfig(env);
    const mailConfig: MailWorkerConfig = readMailConfig(env);
    const calendarConfig: CalendarWorkerConfig = readCalendarConfig(env);
    const sendCredentials = readMailSendCredentials(env);
    const notificationConfig = readNotificationConfig(env);
    const modelConfig = readModelConfig(env);
    // Collegamento al database all'avvio: se fallisce, il worker non parte.
    this.connection = createDatabase(this.options.databaseUrl, { max: 4 });
    try {
      await this.connection.db.execute(sql`select 1`);
    } catch (error) {
      await this.connection.close();
      this.connection = undefined;
      this.logger.error('Database non raggiungibile: worker non avviato');
      throw error;
    }
    const { db } = this.connection;
    // Migrazioni del repository non ancora applicate: una riga d'avviso, mai un'applicazione (solo pnpm db:migrate).
    await checkMigrationsAtStartup(db, (message) => this.logger.warn(message));
    // Istanza di questo avvio: le esecuzioni prese la portano con sé, così un arresto o un crash le chiude subito.
    this.instance = new WorkerInstanceMonitor({ db, logger: this.logger });
    const workerInstanceId = await this.instance.register();
    // Presenza del computer: i lavori pianificati partono solo col computer sveglio da qualche minuto, e un errore
    // passeggero durante un sonno non conta tra i tentativi (puntata 107). Il conto parte adesso.
    const presence = new SystemPresence(this.options.awakeMinMinutes === undefined ? {} : { awakeMinMinutes: this.options.awakeMinMinutes });
    presence.start();
    this.presence = presence;
    const provider = new FattureInCloudProvider({
      credentials: config.credentials,
      ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
    });
    const gmail = new GmailProvider({
      credentials: mailConfig.credentials,
      ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
    });
    const calendar = new GoogleCalendarProvider({
      credentials: calendarConfig.credentials,
      ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
    });
    // Invio di email: solo con il permesso d'invio; la verifica di un invio incerto usa la lettura della stessa casella.
    const mailSend = mailSendSetup({
      sendCredentials,
      db,
      readCredentials: mailConfig.credentials,
      ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
    });
    // Scrittura delle rate su Fatture in Cloud: solo con il token di scrittura, distinto da quello della lettura.
    const ficWrite = ficWriteSetup({
      credentials: readFicWriteCredentials(env),
      ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
    });
    // Notifiche Telegram al proprietario: il fornitore è registrato solo con token e conversazione validi.
    const telegram = notificationConfig.credentials
      ? new TelegramProvider({
          credentials: notificationConfig.credentials,
          ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
        })
      : null;
    // Una lettura di Gmail legge fino a 50 messaggi con richieste da 10 s ciascuna: 60 s di tempo per azione.
    const gateway = new ToolGateway({
      db,
      providers: [
        provider,
        gmail,
        calendar,
        ...(mailSend.provider ? [mailSend.provider] : []),
        ...(ficWrite.provider ? [ficWrite.provider] : []),
        ...(telegram ? [telegram] : []),
      ],
      executorId: this.executorId,
      timeoutMs: 60_000,
      preconditions: { ...mailSend.preconditions, ...ficWrite.preconditions },
    });
    const importer = new FicImporter({ db, gateway, importFrom: config.importFrom, executorId: this.executorId, workerInstanceId, presence });
    const mailImporter = new MailImporter({
      db,
      gateway,
      importFrom: mailConfig.importFrom,
      mailbox: mailConfig.credentials?.mailbox ?? null,
      executorId: this.executorId,
      workerInstanceId,
      logger: this.logger,
      presence,
    });
    const calendarSync = new CalendarSync({
      db,
      gateway,
      executorId: this.executorId,
      workerInstanceId,
      configured: calendar.configured,
      logger: this.logger,
      presence,
    });
    // Azioni approvate dal proprietario: stesso Gateway e stessi fornitori. Un'operazione senza fornitore in questo
    // worker (per esempio l'invio di email senza GMAIL_SEND_REFRESH_TOKEN) non consuma il consenso: l'esito resta
    // nell'audit.
    const approvalExecutor = new ApprovalExecutor({ db, gateway });
    // Verifica delle azioni incerte chiesta dal proprietario: stesso Gateway e stessi fornitori (una lettura presso il
    // servizio, mai una nuova esecuzione). Un'operazione senza fornitore o senza verifica ⇒ «non verificabile».
    const verifier = new LedgerVerifier({ db, gateway });
    const notifier = new Notifier({ db, gateway, configured: telegram !== null, linkBase: notificationConfig.linkBase, logger: this.logger, presence });
    // Modelli: adattatori registrati solo per le strade configurate; li chiama solo la porta d'ingresso, per i rapporti.
    // ChatGPT con l'abbonamento: file delle credenziali controllato all'avvio (percorso, permessi, contenuto); i cambi di
    // stato osservati dopo (rinnovo terminale, nuovo accesso) si dichiarano subito, senza valori.
    const chatgptInspection = await inspectChatGptRoute(modelConfig, this.options.projectRoot ?? DEFAULT_PROJECT_ROOT);
    const models = modelProvidersSetup(modelConfig, {
      ...(this.options.fetch ? { fetch: this.options.fetch as typeof fetch } : {}),
      chatgpt: {
        inspection: chatgptInspection,
        onStateChange: (state) => {
          declareChatGptState(db, state, new Date()).catch(() =>
            this.logger.warn('Modelli: stato di ChatGPT con l’abbonamento non dichiarato (database)'),
          );
          if (state === 'reauthorization_required') {
            this.logger.warn('Modelli: ChatGPT con l’abbonamento da riautorizzare (esegui pnpm chatgpt:setup --riautorizza nel tuo terminale)');
          }
        },
      },
    });
    this.modelGateway = new ModelGateway({ db, providers: models.providers, logger: this.logger });
    // Rapporti degli agenti: stessa porta d'ingresso, nessun nuovo tentativo automatico.
    const agentReports = new AgentReportRunner({ db, gateway: this.modelGateway, logger: this.logger, workerInstanceId });

    const boss = new PgBoss({
      connectionString: this.options.databaseUrl,
      // Sempre attiva: la scadenza periodica dei consensi la usa comunque.
      schedule: true,
      supervise: true,
      migrate: true,
    });
    // Solo il tipo dell'errore: il testo potrebbe contenere l'indirizzo del database.
    boss.on('error', (error: unknown) => this.logger.error(`Coda: errore ${error instanceof Error ? error.name : 'sconosciuto'}`));
    await boss.start();
    this.boss = boss;
    // Passi di pulizia e di dichiarazione dell'avvio: indipendenti. Uno che non riesce (per esempio una tabella mancante
    // con il database non aggiornato) scrive un avviso col nome e il solo codice; gli altri e le code proseguono.
    const step = (name: string, run: () => Promise<unknown>) => runStartupStep(this.logger, name, run);
    // Lavoro di un worker perso (crash, nessun battito da oltre 60 s): chiuso subito come interrotto, prima di tutto.
    await step('lavoro dei worker persi', () => this.instance!.sweep());
    await step('importazioni da Fatture in Cloud rimaste a metà', () => importer.closeAbandoned(null));
    await step('letture della posta rimaste a metà', () => mailImporter.closeAbandoned(null));
    await step('sincronizzazioni del calendario rimaste a metà', () => calendarSync.closeAbandoned(null));
    await startFicWorkers({
      boss,
      importer,
      logger: this.logger,
      // Le rate importate creano o chiudono scadenze: il calendario si riallinea, solo se configurato e già in uso.
      afterImport: async (organizationId) => {
        if (!calendar.configured || !(await calendarSyncEnabled(db, organizationId))) return;
        await enqueueCalendarSync(db, boss, organizationId, 'import', new Date());
      },
    });
    await startMailWorkers({ boss, importer: mailImporter, logger: this.logger });
    await startCalendarWorkers({ boss, db, sync: calendarSync, logger: this.logger });
    // Letture pianificate: un giro ogni minuto recupera l'ultimo turno rimasto indietro (computer addormentato, worker
    // spento). Prima si tolgono le tre pianificazioni all'ora esatta di cui prende il posto.
    await step('vecchie pianificazioni delle letture', () => retireOldSchedules(boss));
    const schedules: ReadSchedules = {
      fatture_in_cloud: config.schedule,
      mail: mailConfig.schedule,
      calendar: calendar.configured ? calendarConfig.schedule : null,
    };
    const reads = new ScheduledReads({
      db,
      schedules,
      send: scheduledReadSenders(boss),
      logger: this.logger,
      presence,
      closeSleptRuns: {
        fatture_in_cloud: () => importer.closeSleptRuns(),
        mail: () => mailImporter.closeSleptRuns(),
        calendar: () => calendarSync.closeSleptRuns(),
      },
    });
    await startScheduledReads({ boss, reads, schedules, logger: this.logger });
    await startApprovalWorkers({ boss, executor: approvalExecutor, logger: this.logger });
    await startVerificationWorkers({ boss, verifier, logger: this.logger });
    // Dichiarazione per azienda (una riga alla prima volta, poi solo se cambia), poi il controllo periodico se
    // configurato. Nessun consumatore di aggiornamenti di Telegram: il bot non ascolta.
    await step('dichiarazione del canale delle notifiche', () => notifier.declare(new Date()));
    await startNotificationWorkers({ boss, notifier, schedule: notificationConfig.schedule, logger: this.logger });
    await step('dichiarazione delle strade dei modelli', () => declareModelRoutes(db, models.declarations, new Date()));
    await step('rapporti degli agenti rimasti a metà', () => agentReports.expire());
    await startAgentReportWorkers({ boss, runner: agentReports, logger: this.logger });
    // Rapporti pianificati: giro ogni minuto; accendere o spegnere lo decide il proprietario dalla dashboard.
    const scheduler = new AgentReportScheduler({ db, send: sendAgentReportInTransaction(boss), logger: this.logger, presence });
    await startAgentReportScheduleWorkers({ boss, scheduler, logger: this.logger });
    // Battito dei compiti: giro ogni minuto; acceso o spento lo decide il proprietario dalla dashboard.
    const heartbeat = new AgentTaskHeartbeat({ db, send: sendAgentReportInTransaction(boss), logger: this.logger, presence });
    await startAgentTaskHeartbeatWorkers({ boss, heartbeat, logger: this.logger });
    // Confronto tra modelli (D03): stessa porta d'ingresso, la voce scelta e nessun nuovo tentativo automatico.
    const comparisons = new ModelComparisonRunner({
      db,
      gateway: this.modelGateway,
      send: sendModelComparisonInTransaction(boss),
      logger: this.logger,
      workerInstanceId,
    });
    await step('confronti tra modelli rimasti a metà', () => comparisons.expire());
    await startModelComparisonWorkers({ boss, runner: comparisons, logger: this.logger });
    // Backup cifrati e prova di ripristino (T12): chiave, cartella e comandi li legge solo il worker; nel database solo
    // «configurato sì o no», i problemi a codici chiusi e l'impronta della chiave. L'arresto di emergenza non li ferma.
    const backupConfig = await inspectBackupConfig(readBackupConfig(env, this.options.projectRoot ?? DEFAULT_PROJECT_ROOT));
    const backupRunner = new BackupRunner({ db, databaseUrl: this.options.databaseUrl, config: backupConfig, logger: this.logger, workerInstanceId, presence });
    await step('dichiarazione dei backup', () => declareBackupConfig(db, backupConfig, new Date()));
    await step('backup rimasti a metà', () => backupRunner.expire());
    const backupScheduler = new BackupScheduler({ db, runner: backupRunner, send: sendBackupInTransaction(boss), logger: this.logger, presence });
    await startBackupWorkers({ boss, runner: backupRunner, scheduler: backupScheduler, logger: this.logger });
    // Conservazione dei dati: eventi di dominio oltre i giorni scelti dal proprietario (solo con le impostazioni) e istanze
    // del worker chiuse, vecchie e non citate. Giro orario, una pulizia al giorno dopo le 03:30; l'arresto non la ferma.
    const retentionRunner = new RetentionRunner({ db, logger: this.logger, workerInstanceId });
    await step('pulizie della conservazione rimaste a metà', () => retentionRunner.expire());
    const retentionScheduler = new RetentionScheduler({ db, runner: retentionRunner, send: sendRetentionInTransaction(boss), logger: this.logger, presence });
    await startRetentionWorkers({ boss, runner: retentionRunner, scheduler: retentionScheduler, logger: this.logger });
    // Battito ogni 15 s e giro di controllo ogni 30 s (timer che non tengono vivo il processo).
    this.instance.start(sendModelComparisonInTransaction(boss));
    // Solo «configurato / non configurato»: mai i valori.
    this.logger.log(
      `Worker avviato: database e coda collegati; Fatture in Cloud ${provider.configured ? 'configurato' : 'non configurato (FIC_ACCESS_TOKEN o FIC_COMPANY_ID mancanti)'}; ` +
        `posta ${gmail.configured ? 'configurata' : 'non configurata (manca una delle variabili GMAIL_*)'}; ` +
        `calendario ${calendar.configured ? 'configurato' : 'non configurato (manca una delle variabili GCAL_*)'}; ` +
        `${mailSend.status}; ${ficWrite.status}; ${describeNotificationConfig(notificationConfig)}; ${models.status}; ${describeBackupConfig(backupConfig)}`,
    );
  }

  async onApplicationShutdown(signal?: string): Promise<void> {
    // Prima di fermare la coda: l'istanza si segna ferma e il suo lavoro in corso si chiude `WORKER_STOPPED` (una
    // transazione). Le chiamate in volo finiscono da sole; i loro esiti tardivi si scartano, mai un nuovo tentativo.
    await this.instance?.stop();
    this.instance = undefined;
    this.presence?.stop();
    this.presence = undefined;
    await this.boss?.stop({ graceful: true, timeout: 30_000 });
    this.boss = undefined;
    this.modelGateway = undefined;
    await this.connection?.close();
    this.connection = undefined;
    this.logger.log(`Worker fermato (${signal ?? 'chiusura'}): coda e connessione al database chiuse`);
  }
}
