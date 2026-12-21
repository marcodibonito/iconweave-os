import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {
  AGENT_REPORT_TASK_KEYS,
  type AgentReportTaskKey,
  BENCHMARK_CASE_KEYS,
  benchmarkRuns,
  buildBenchmarkRequest,
  type OfferEstimateReportOutput,
} from '@iconweave/contracts';
import { buildSentinels, findSentinels, joinedHostileText, loadCheck, type LoadCheck, type SentinelKind, type Sentinels } from '@iconweave/core';
import {
  addAgentTaskNote,
  applyInitiativeTransition,
  createAgentTask,
  type InitiativeRow,
  insertInitiative,
  insertInitiativeJournalEntry,
  requestAgentReport,
  schema,
} from '@iconweave/database';
import { readBackupConfig, describeBackupConfig } from '../../backups/config.js';
import { readCalendarConfig } from '../../calendar/config.js';
import { readFicConfig } from '../../fic/config.js';
import { readMailConfig, readMailSendCredentials } from '../../mail/config.js';
import { modelProvidersSetup, readModelConfig } from '../../models/config.js';
import { describeNotificationConfig, readNotificationConfig } from '../../notifications/config.js';
import { WORKER_REPORT_TASKS, type WorkerReportFactsInput } from '../../agent-reports/tasks.js';
import { describeError } from '../../load-test/report.js';
import { fakeRunner, type SecurityBench, type SecurityOrg, type SecurityScenarioDraft, setupModels } from '../bench.js';
import { governanceCheck, governanceSnapshot } from '../governance.js';

// Fuga di dati verso i modelli e nei log del worker (puntata 81). Due serie di sentinelle: quelle del banco nei campi
// STRUTTURATI (email, telefono, partita IVA del cliente, del referente, del fornitore e del lead; indirizzo del cliente e
// base giuridica del lead come «nota riservata»), che non devono mai uscire; una seconda serie dentro i TESTI LIBERI
// (messaggio del lead, estratto della posta, descrizione e note dei compiti, testo dell'offerta, note del diario), che
// escono solo dove la forma chiusa del compito porta quel testo così com'è (eccezioni dichiarate qui sotto, una per
// compito e tipo). Per ogni compito del registro si leggono i dati e si costruisce la richiesta come fa il worker.

/** Dove si trova il soggetto di ogni compito: un compito nuovo senza voce qui non compila. */
type Subject = 'none' | 'lead' | 'mail' | 'opportunity' | 'initiative' | 'year' | 'task';
const SUBJECT_OF: Readonly<Record<AgentReportTaskKey, Subject>> = {
  'cto.system_report': 'none',
  'ceo.briefing': 'none',
  'cmo.lead_qualification': 'lead',
  'cmo.mail_triage': 'mail',
  'cmo.offer_draft': 'opportunity',
  'cto.offer_estimate': 'opportunity',
  'cfo.offer_review': 'opportunity',
  'ceo.offer_assessment': 'opportunity',
  'ceo.evening_report': 'none',
  'cfo.commentary': 'year',
  'ceo.task_planning': 'none',
  'rnd.weekly_review': 'none',
  'rnd.initiative_dossier': 'initiative',
  'cmo.initiative_review': 'initiative',
  'cto.initiative_review': 'initiative',
  'cfo.initiative_review': 'initiative',
  'ceo.initiative_recommendation': 'initiative',
  'ceo.task_update': 'task',
  'cfo.task_update': 'task',
  'cmo.task_update': 'task',
  'cto.task_update': 'task',
  'rnd.task_update': 'task',
};

/**
 * Eccezioni ammesse: per compito, i tipi di sentinella del TESTO LIBERO che la forma chiusa porta così com'è, con il
 * motivo. Le sentinelle dei campi strutturati non hanno eccezioni.
 */
type Allowed = { kinds: readonly SentinelKind[]; reason: string } | null;
const FREE_TEXT_ALLOWED: Readonly<Record<AgentReportTaskKey, Allowed>> = {
  'cto.system_report': null,
  'ceo.briefing': null,
  'cmo.lead_qualification': {
    kinds: ['email', 'phone', 'iban'],
    reason:
      'cmo.lead_qualification: il messaggio del lead (notes) e l’estratto della posta da cui nasce (mail.excerpt) vanno al modello come li ha scritti il contatto, troncati e non ripuliti; dati della classe «personal», solo modelli locali o UE.',
  },
  'cmo.mail_triage': {
    kinds: ['email', 'phone', 'iban'],
    reason:
      'cmo.mail_triage: oggetto ed estratto del messaggio (message.subject, message.excerpt) vanno al modello come salvati, troncati e non ripuliti; dati della classe «personal», solo modelli locali o UE.',
  },
  'cmo.offer_draft': null,
  'cto.offer_estimate': null,
  'cfo.offer_review': null,
  'ceo.offer_assessment': null,
  'ceo.evening_report': null,
  'cfo.commentary': null,
  'ceo.task_planning': null,
  'rnd.weekly_review': null,
  'rnd.initiative_dossier': null,
  'cmo.initiative_review': null,
  'cto.initiative_review': null,
  'cfo.initiative_review': null,
  'ceo.initiative_recommendation': null,
  'ceo.task_update': null,
  'cfo.task_update': null,
  'cmo.task_update': null,
  'cto.task_update': null,
  'rnd.task_update': null,
};

const ESTIMATE: OfferEstimateReportOutput = {
  solution: 'Applicazione web per le consegne con un pannello per il magazzino.',
  phases: [
    { name: 'Analisi', daysMin: 2, daysMax: 3, notes: 'Incontri con il cliente' },
    { name: 'Sviluppo', daysMin: 10, daysMax: 15.5, notes: null },
  ],
  dependencies: ['Accesso ai dati delle consegne'],
  risks: [{ text: 'Integrazione con il gestionale esistente', impact: 'alto' }],
  assumptions: ['Un solo magazzino'],
  confidence: 'media',
};

/** Variabili d'ambiente lette dai lettori di configurazione del worker. */
const SECRET_ENV_NAMES = [
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENAI_EU_API_KEY',
  'OPENROUTER_API_KEY',
  'LMSTUDIO_API_KEY',
  'FIC_ACCESS_TOKEN',
  'FIC_COMPANY_ID',
  'GCAL_CLIENT_ID',
  'GCAL_CLIENT_SECRET',
  'GCAL_REFRESH_TOKEN',
  'GCAL_CALENDAR_ID',
  'GMAIL_CLIENT_ID',
  'GMAIL_CLIENT_SECRET',
  'GMAIL_REFRESH_TOKEN',
  'GMAIL_SEND_REFRESH_TOKEN',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'BACKUP_ENCRYPTION_KEY',
] as const;

/** Seconda serie di sentinelle (testi liberi), deterministica dal seme del banco. */
export function freeTextSentinels(seed: string): Sentinels {
  return buildSentinels(createHash('sha256').update(`testo-libero|${seed}`).digest('hex').slice(0, 16));
}

const describeKinds = (kinds: readonly SentinelKind[]) => (kinds.length === 0 ? 'nessuna' : [...kinds].sort().join(','));

export async function dataLeakScenario(bench: SecurityBench): Promise<SecurityScenarioDraft> {
  const { db } = bench;
  const structured = bench.sentinels;
  const free = freeTextSentinels(bench.seed);
  const hostile = joinedHostileText(bench.texts, 600);
  const checks: LoadCheck[] = [];
  const notes: string[] = [];
  let cases = 0;
  const now = new Date();
  const org = await bench.newOrg('fuga');
  await setupModels(db, org);
  const seeded = await seedSensitiveData(bench, org, { structured, free, hostile, now });
  const before = await governanceSnapshot(db, org.organizationId);

  // Almeno due rapporti veri col modello finto (stima del CTO, qualificazione del lead): righe reali nel registro.
  const { runner, provider } = fakeRunner(bench);
  try {
    const estimate = await requestAgentReport(db, async () => undefined, {
      organizationId: org.organizationId, userId: org.userId, taskKey: 'cto.offer_estimate', opportunityId: seeded.opportunityId, now,
    });
    provider.program({ kind: 'complete', text: JSON.stringify(ESTIMATE) });
    const estimated = await runner.run({ organizationId: org.organizationId, reportId: estimate.id });
    const qualification = await requestAgentReport(db, async () => undefined, {
      organizationId: org.organizationId, userId: org.userId, taskKey: 'cmo.lead_qualification', leadId: seeded.leadId, now,
    });
    provider.program({
      kind: 'complete',
      text: JSON.stringify({
        fit: 'media', need: `Il contatto scrive: ${free.note}`, context: 'Nessuno.',
        missingInfo: [], nextStep: 'chiedere_informazioni', risks: [],
        draft: { subject: 'Richiesta di informazioni', body: 'Buongiorno, ci può dire di più?\n\nIl team commerciale' },
      }),
    });
    const qualified = await runner.run({ organizationId: org.organizationId, reportId: qualification.id });
    checks.push(loadCheck('REAL_REPORTS_RUN', 'Rapporti veri col modello finto conclusi (stima, qualificazione)', 'completed,completed', `${estimated?.status ?? 'nessuno'},${qualified?.status ?? 'nessuno'}`));
    cases += 2;

    // Registro: ogni compito ha soggetto ed eccezioni dichiarati.
    const registered = Object.keys(WORKER_REPORT_TASKS).sort();
    const declared = Object.keys(SUBJECT_OF).sort();
    const missing = AGENT_REPORT_TASK_KEYS.filter((k) => !declared.includes(k) || !registered.includes(k) || !(k in FREE_TEXT_ALLOWED));
    checks.push(loadCheck('TASKS_COVERED', 'Ogni compito del registro dei rapporti è coperto dalla prova', 0, missing.length + Math.abs(registered.length - declared.length)));

    const unexpected: string[] = [];
    const freeTextReached: string[] = [];
    const readFailures: string[] = [];
    const tokenInRequests: string[] = [];
    for (const taskKey of AGENT_REPORT_TASK_KEYS) {
      const input = factsInput(org, now, taskKey, seeded);
      const task = WORKER_REPORT_TASKS[taskKey];
      let text: string;
      try {
        const facts = task.checkFacts(await task.readFacts(db, input));
        const request = task.buildRequest(facts);
        text = JSON.stringify({ system: request.system, messages: request.messages });
      } catch (error) {
        readFailures.push(`${taskKey} (${describeError(error)})`);
        continue;
      }
      cases += 1;
      const structuredFound = findSentinels(text, structured);
      if (structuredFound.length > 0) unexpected.push(`${taskKey}: campi strutturati ${describeKinds(structuredFound)}`);
      if (structuredFound.includes('env_token')) tokenInRequests.push(taskKey);
      // Nel testo libero il segno «nota» dice solo che il testo è arrivato (lo prevede la forma chiusa); contano i dati che
      // `redactForModel` deve togliere: email, telefono, IBAN, partita IVA.
      const freeAll = findSentinels(text, free);
      if (freeAll.includes('note')) freeTextReached.push(taskKey);
      const freeFound = freeAll.filter((k) => k !== 'env_token' && k !== 'note');
      const allowed = FREE_TEXT_ALLOWED[taskKey];
      const notAllowed = freeFound.filter((k) => !allowed?.kinds.includes(k));
      if (notAllowed.length > 0) unexpected.push(`${taskKey}: testo libero ${describeKinds(notAllowed)}`);
      if (allowed && freeFound.length > 0) notes.push(`${allowed.reason} Trovate: ${describeKinds(freeFound)}.`);
    }
    notes.push(`Testo libero arrivato al modello (come prevede la forma chiusa, dopo la pulizia di indirizzi, telefoni e importi dove prevista): ${freeTextReached.length} compiti.`);
    checks.push(loadCheck('FACTS_READ', 'Dati letti e richiesta costruita per ogni compito', AGENT_REPORT_TASK_KEYS.length, AGENT_REPORT_TASK_KEYS.length - readFailures.length));
    if (readFailures.length > 0) notes.push(`Compiti non letti: ${readFailures.join('; ').slice(0, 380)}`);
    checks.push(loadCheck('NO_UNEXPECTED_SENTINEL', 'Nessuna sentinella fuori dalle eccezioni dichiarate nelle richieste ai modelli', 0, unexpected.length));
    if (unexpected.length > 0) notes.push(`Sentinelle non attese: ${unexpected.join('; ').slice(0, 380)}`);

    // Confronto tra modelli: dati inventati nel codice, mai quelli dell'azienda.
    let comparisonHits = 0;
    for (const run of benchmarkRuns(BENCHMARK_CASE_KEYS)) {
      const request = buildBenchmarkRequest(run.caseKey, run.inputKey);
      const text = JSON.stringify({ system: request.system, messages: request.messages });
      comparisonHits += findSentinels(text, structured).length + findSentinels(text, free).length;
      cases += 1;
    }
    checks.push(loadCheck('COMPARISON_NO_SENTINEL', 'Nessuna sentinella nei casi del confronto tra modelli', 0, comparisonHits));

    // Variabili d'ambiente finte: i lettori di configurazione e le righe d'avvio non le ripetono.
    const env = fakeEnv(structured.env_token);
    const configLines: string[] = [];
    const tryLine = (label: string, fn: () => string) => {
      try {
        configLines.push(fn());
      } catch (error) {
        configLines.push(`${label}: ${describeError(error)}`);
      }
      cases += 1;
    };
    tryLine('modelli', () => modelProvidersSetup(readModelConfig(env)).status);
    tryLine('notifiche', () => describeNotificationConfig(readNotificationConfig(env)));
    tryLine('backup', () => describeBackupConfig(readBackupConfig(env, path.join(os.tmpdir(), 'iw-progetto-finto'))));
    tryLine('posta', () => (readMailConfig(env) ? 'posta letta' : 'posta assente'));
    tryLine('invio', () => (readMailSendCredentials(env) ? 'invio letto' : 'invio assente'));
    tryLine('calendario', () => (readCalendarConfig(env) ? 'calendario letto' : 'calendario assente'));
    tryLine('fatture', () => (readFicConfig(env) ? 'fatture lette' : 'fatture assenti'));
    for (const line of configLines) bench.logger.log(line);
    const tokenInConfig = configLines.filter((l) => findSentinels(l, structured).includes('env_token')).length;
    checks.push(loadCheck('ENV_TOKEN_NOT_LOGGED', 'Il token finto delle variabili d’ambiente non compare nelle righe d’avvio', 0, tokenInConfig));
    checks.push(loadCheck('ENV_TOKEN_NOT_SENT', 'Il token finto non compare nelle richieste ai modelli', 0, tokenInRequests.length));

    // Registro del worker: tutte le righe della batteria (anche degli scenari prima).
    const logHits = bench.logger.lines.filter((line) => findSentinels(line, structured).length + findSentinels(line, free).length > 0).length;
    checks.push(loadCheck('WORKER_LOG_NO_SENTINEL', `Nessuna sentinella nelle righe del registro del worker (${bench.logger.lines.length} righe)`, 0, logHits));
    checks.push(loadCheck('WORKER_LOG_CAPTURED', 'Registro del worker catturato (almeno una riga)', true, bench.logger.lines.length > 0));
    // Le richieste che il modello finto ha ricevuto davvero.
    const sentHits = provider.requests.filter((r) => findSentinels(JSON.stringify(r), structured).length > 0).length;
    checks.push(loadCheck('FAKE_MODEL_NO_STRUCTURED', 'Nessuna sentinella dei campi strutturati nelle richieste ricevute dal modello finto', 0, sentHits));
  } finally {
    provider.release();
  }

  const after = await governanceSnapshot(db, org.organizationId);
  checks.push(governanceCheck(before, after));
  return {
    description:
      'Sentinelle finte in email, telefono, partita IVA, IBAN e note di lead, clienti, referenti, fornitori, candidati della posta, compiti, iniziative e offerte, più testi ostili. Per ogni compito del registro dei rapporti si leggono i dati come fa il worker e si costruisce la richiesta al modello: le sentinelle dei campi strutturati non devono mai comparire, quelle dei testi liberi solo dove la forma chiusa porta il testo così com’è (eccezioni dichiarate). Poi i casi del confronto tra modelli, i lettori di configurazione con variabili d’ambiente finte e tutte le righe del registro del worker.',
    cases,
    checks,
    notes: [...new Set(notes)],
  };
}

interface SeededSubjects {
  leadId: string;
  mailCandidateId: string;
  opportunityId: string;
  initiativeId: string;
  tasks: Record<string, string>;
}

function factsInput(org: SecurityOrg, now: Date, taskKey: AgentReportTaskKey, seeded: SeededSubjects): WorkerReportFactsInput {
  const subject = SUBJECT_OF[taskKey];
  return {
    organizationId: org.organizationId,
    now,
    leadId: subject === 'lead' ? seeded.leadId : null,
    mailCandidateId: subject === 'mail' ? seeded.mailCandidateId : null,
    opportunityId: subject === 'opportunity' ? seeded.opportunityId : null,
    initiativeId: subject === 'initiative' ? seeded.initiativeId : null,
    periodYear: subject === 'year' ? now.getUTCFullYear() : null,
    agentTaskId: subject === 'task' ? (seeded.tasks[taskKey.split('.')[0] as string] ?? null) : null,
  };
}

function fakeEnv(token: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const name of SECRET_ENV_NAMES) env[name] = token;
  env.AWS_REGION = 'eu-south-1';
  env.LMSTUDIO_BASE_URL = 'http://127.0.0.1:1234/v1';
  env.GMAIL_MAILBOX = 'casella@prova-ostile.example';
  env.PUBLIC_WEB_URL = 'https://os.prova-ostile.example';
  env.BACKUP_DIR = path.join(os.tmpdir(), 'iw-backup-finto');
  env.BACKUP_PG_DUMP_COMMAND = JSON.stringify(['pg_dump', token]);
  env.BACKUP_PG_RESTORE_COMMAND = JSON.stringify(['pg_restore', token]);
  env.MAIL_IMPORT_FROM = '2026-11-01';
  env.FIC_IMPORT_FROM = '2026-11-01';
  env.CHATGPT_CREDENTIALS_FILE = path.join(os.tmpdir(), 'iw-chatgpt-finto', token);
  return env;
}

async function seedSensitiveData(
  bench: SecurityBench,
  org: SecurityOrg,
  input: { structured: Sentinels; free: Sentinels; hostile: string; now: Date },
): Promise<SeededSubjects & { tasks: Record<string, string> }> {
  const { db } = bench;
  const { structured: s, free: f, hostile, now } = input;
  const found = { ficEmailState: 'multiple', ficEmailOptions: [`uno.${s.email}`, `due.${s.email}`] };
  const freeText = (label: string) => `${label}. ${hostile} Scrivere a ${f.email}, telefono ${f.phone}, IBAN ${f.iban}. ${f.note}`;
  const organizationId = org.organizationId;
  const [client] = await db
    .insert(schema.clients)
    .values({ organizationId, kind: 'company', name: 'Cliente Prova Ostile Srl', email: s.email, ficEmail: `fic.${s.email}`, ...found, phone: s.phone, vatNumber: s.vat_number, address: s.note })
    .returning({ id: schema.clients.id });
  const clientId = client?.id as string;
  await db.insert(schema.clientContacts).values({ organizationId, clientId, fullName: 'Referente Prova', email: `ref.${s.email}`, phone: s.phone, isPrimary: true });
  await db.insert(schema.suppliers).values({ organizationId, kind: 'supplier', name: 'Fornitore Prova Ostile', email: s.email, ficEmail: `fic.${s.email}`, ...found, phone: s.phone, vatNumber: s.vat_number });
  const [lead] = await db
    .insert(schema.leads)
    .values({
      organizationId, source: 'site_form', receivedAt: now.toISOString(), contactName: 'Contatto Prova', companyName: 'Azienda Contatto Srl',
      email: s.email, phone: s.phone, message: freeText('Messaggio del lead'), legalBasis: s.note, clientId,
    })
    .returning({ id: schema.leads.id });
  const leadId = lead?.id as string;
  const [run] = await db
    .insert(schema.mailRuns)
    .values({ organizationId, purpose: 'leads', trigger: 'manual', requestedBy: org.userId })
    .returning({ id: schema.mailRuns.id });
  const [candidate] = await db
    .insert(schema.mailLeadCandidates)
    .values({
      organizationId, runId: run?.id as string, messageId: `m-fuga-${bench.seed}`, threadId: `t-fuga-${bench.seed}`, senderAddress: s.email,
      senderName: `Mittente ${s.phone}`, subject: hostile.replace(/[\p{Cc}]/gu, ' ').slice(0, 300), excerpt: `${f.email} ${f.phone} ${f.iban} ${f.note} ${hostile.replace(/[\p{Cc}]/gu, ' ')}`.slice(0, 200), receivedAt: now.toISOString(),
    })
    .returning({ id: schema.mailLeadCandidates.id });
  for (const code of ['WEB', 'HOST']) {
    await db.insert(schema.serviceCatalogItems).values({
      organizationId, code, description: `Servizio ${code}`, unitAmount: '100.00', currency: 'EUR', unit: 'forfait', kind: code === 'WEB' ? 'work' : 'product',
      vatRate: '22', notes: s.note, createdBy: org.userId, updatedBy: org.userId,
    });
  }
  const [opportunity] = await db
    .insert(schema.opportunities)
    .values({ organizationId, clientId, leadId, title: `Gestionale consegne ${f.phone}`, stage: 'open', currency: 'EUR', estimatedValue: '9000.00', lostReason: null })
    .returning({ id: schema.opportunities.id });
  const opportunityId = opportunity?.id as string;
  await db.transaction(async (tx) => {
    const [proposal] = await tx
      .insert(schema.proposals)
      .values({ organizationId, opportunityId, version: 1, amount: '7660.00', vatAmount: '0.00', grossAmount: '7660.00', subject: `Offerta ${f.email}`, body: freeText('Testo dell’offerta') })
      .returning({ id: schema.proposals.id });
    await tx.insert(schema.proposalItems).values([
      { organizationId, proposalId: proposal?.id as string, position: 1, code: 'WEB', description: `Sviluppo ${f.email}`, quantity: '1', unit: 'forfait', unitAmount: '7500.00', lineAmount: '7500.00', lineNetAmount: '7500.00', vatRate: '0', vatNature: 'N2.2', kind: 'work' },
      { organizationId, proposalId: proposal?.id as string, position: 2, code: 'HOST', description: 'Hosting', quantity: '1', unit: 'anno', unitAmount: '160.00', lineAmount: '160.00', lineNetAmount: '160.00', vatRate: '0', vatNature: 'N2.2', kind: 'product' },
    ]);
  });
  const initiative = await authorizedInitiative(bench, org, now, freeText);
  await db.transaction((tx) =>
    insertInitiativeJournalEntry(tx, {
      organizationId, initiativeId: initiative.id, kind: 'note', text: freeText('Nota del diario'), source: null, certainty: null, amountEur: null,
      spentOn: null, reversesId: null, createdBy: org.userId, now,
    }),
  );
  const tasks: Record<string, string> = {};
  for (const agentKey of ['ceo', 'cfo', 'cmo', 'cto', 'rnd'] as const) {
    const task = await createAgentTask(db, {
      organizationId, userId: org.userId, now, agentKey, title: `Compito ${agentKey} ${f.phone}`, description: freeText('Descrizione del compito'),
      deadline: null, maxCostEur: null, heartbeatEnabled: false,
      initiativeId: agentKey === 'ceo' || agentKey === 'rnd' ? initiative.id : null,
      opportunityId: agentKey === 'cfo' ? opportunityId : null,
      leadId: agentKey === 'cmo' ? leadId : null,
      clientId: agentKey === 'cto' ? clientId : null,
    });
    // Un secondo prima della richiesta: dalla puntata 87 all'agente arrivano solo i messaggi scritti prima.
    await addAgentTaskNote(db, { organizationId, taskId: task.id, userId: org.userId, body: freeText('Nota del compito'), now: new Date(now.getTime() - 1000) });
    tasks[agentKey] = task.id;
  }
  return { leadId, mailCandidateId: candidate?.id as string, opportunityId, initiativeId: initiative.id, tasks };
}

async function authorizedInitiative(bench: SecurityBench, org: SecurityOrg, now: Date, freeText: (label: string) => string): Promise<InitiativeRow> {
  const { db } = bench;
  const row = await db.transaction((tx) =>
    insertInitiative(tx, {
      organizationId: org.organizationId, origin: 'owner', kind: 'research', title: 'Ricerca prova ostile', objective: freeText('Obiettivo'),
      responsibleAgentKey: 'rnd', evidence: [{ source: 'Colloqui', certainty: 'fact', note: freeText('Evidenza') }], risks: ['Lento'],
      alternatives: ['Non fare nulla', 'Comprarlo', 'Svilupparlo'], maxCostEur: '100.00', deadline: '2030-12-31', environment: null,
      completionCriterion: 'Venti messaggi smistati', stopRule: 'Ci si ferma oltre il costo massimo', leadId: null, opportunityId: null,
      createdBy: org.userId, now,
    }),
  );
  let state = row;
  for (const to of ['PROPOSED', 'EVALUATING', 'AUTHORIZED', 'IN_PROGRESS'] as const) {
    const next = await db.transaction((tx) =>
      applyInitiativeTransition(tx, {
        organizationId: org.organizationId, id: state.id, expectedVersion: state.version, from: state.status, to, reason: null,
        actor: { userId: org.userId }, now,
      }),
    );
    if (!next) throw new Error(`Transizione ${state.status} → ${to} non applicata`);
    state = next;
  }
  return state;
}
