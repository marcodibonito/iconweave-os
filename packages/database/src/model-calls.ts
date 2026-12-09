import {
  type AssignmentFacts,
  type CatalogEntryFacts,
  type DataClass,
  type DataRegion,
  isModelEffort,
  type ModelEndpoint,
  type ModelRoute,
  type ModelTiming,
  reportModelTiming,
  type OverrideFacts,
} from '@iconweave/core';
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from './index.js';
import {
  agents,
  modelAssignments,
  modelCalls,
  modelCatalogEntries,
  modelDataClassOverrides,
  modelProviderStatus,
  organizationControls,
} from './generated/schema.js';

// Letture e scritture della porta d'ingresso delle chiamate ai modelli (migrazione 0020), condivise da integrazioni,
// API e worker. Nessun testo dei prompt né delle risposte si salva: solo chi, che cosa, dove, quanto e com'è finita.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** La connessione o una transazione aperta. */
type Executor = Pick<Transaction, 'select' | 'insert' | 'update' | 'execute'>;

export type ModelCatalogEntryRow = typeof modelCatalogEntries.$inferSelect;
export type ModelAssignmentRow = typeof modelAssignments.$inferSelect;
export type ModelOverrideRow = typeof modelDataClassOverrides.$inferSelect;
export type ModelCallRow = typeof modelCalls.$inferSelect;
export type ModelProviderStatusRow = typeof modelProviderStatus.$inferSelect;

/** Voce del catalogo con i prezzi, come serve alla porta d'ingresso. */
export interface ModelCatalogEntryFacts extends CatalogEntryFacts {
  key: string;
  inputPricePerMTok: string;
  outputPricePerMTok: string;
  priceCurrency: 'USD' | 'EUR';
}

/** Capacità salvate (`structured_output`, `max_context_tokens`) nella forma del codice; illeggibili ⇒ nessuna. */
export function capabilitiesFromRow(value: unknown): CatalogEntryFacts['capabilities'] {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const structured = record.structured_output;
  const context = record.max_context_tokens;
  return {
    structuredOutput: structured === true,
    maxContextTokens: typeof context === 'number' && Number.isSafeInteger(context) && context > 0 ? context : 0,
  };
}

export function catalogEntryFacts(row: ModelCatalogEntryRow): ModelCatalogEntryFacts {
  return {
    id: row.id,
    key: row.key,
    active: row.active,
    route: row.route,
    modelId: row.modelId,
    routeConfig: row.routeConfig,
    capabilities: capabilitiesFromRow(row.capabilities),
    inputPricePerMTok: row.inputPricePerMtok,
    outputPricePerMTok: row.outputPricePerMtok,
    priceCurrency: row.priceCurrency === 'EUR' ? 'EUR' : 'USD',
  };
}

export interface ModelCallFacts {
  emergencyStopActive: boolean;
  /** Agente registrato nell'azienda, oppure null. */
  agent: { id: string; key: string; active: boolean } | null;
  /** Ultima versione dell'assegnazione dell'agente, oppure null. */
  assignment: AssignmentFacts | null;
  /** Voci della principale e della riserva (quelle che esistono). */
  entries: ModelCatalogEntryFacts[];
  /** Forzature dell'agente non revocate e non scadute all'istante indicato (la decisione pura le ricontrolla). */
  overrides: OverrideFacts[];
}

/** Assegnazione corrente (l'ultima versione) di un agente, oppure undefined. */
export async function currentModelAssignment(
  db: Executor,
  organizationId: string,
  agentId: string,
): Promise<ModelAssignmentRow | undefined> {
  const [row] = await db
    .select()
    .from(modelAssignments)
    .where(and(eq(modelAssignments.organizationId, organizationId), eq(modelAssignments.agentId, agentId)))
    .orderBy(desc(modelAssignments.version))
    .limit(1);
  return row;
}

function assignmentFacts(row: ModelAssignmentRow): AssignmentFacts | null {
  // Il database ammette solo i livelli noti; un valore diverso renderebbe l'assegnazione inutilizzabile.
  if (!isModelEffort(row.effort)) return null;
  return {
    id: row.id,
    version: row.version,
    primaryEntryId: row.primaryEntryId,
    fallbackEntryId: row.fallbackEntryId,
    effort: row.effort,
  };
}

/**
 * Tutti i fatti per decidere una chiamata, letti con `executor` (la porta d'ingresso li legge in una transazione
 * breve, di sola lettura, così arresto, assegnazione, voci e forzature sono coerenti tra loro).
 */
export async function readModelCallFacts(
  db: Executor,
  input: { organizationId: string; agentKey: string; now: Date },
): Promise<ModelCallFacts> {
  const { organizationId, agentKey } = input;
  const [control] = await db
    .select({ active: organizationControls.emergencyStopActive })
    .from(organizationControls)
    .where(eq(organizationControls.organizationId, organizationId))
    .limit(1);
  const emergencyStopActive = control?.active ?? false;
  const [agent] = await db
    .select({ id: agents.id, key: agents.key, active: agents.active })
    .from(agents)
    .where(and(eq(agents.organizationId, organizationId), eq(agents.key, agentKey)))
    .limit(1);
  if (!agent) return { emergencyStopActive, agent: null, assignment: null, entries: [], overrides: [] };

  const assignmentRow = await currentModelAssignment(db, organizationId, agent.id);
  const assignment = assignmentRow ? assignmentFacts(assignmentRow) : null;
  const entryIds = assignmentRow
    ? [assignmentRow.primaryEntryId, ...(assignmentRow.fallbackEntryId ? [assignmentRow.fallbackEntryId] : [])]
    : [];
  const entries =
    entryIds.length === 0
      ? []
      : (
          await db
            .select()
            .from(modelCatalogEntries)
            .where(and(eq(modelCatalogEntries.organizationId, organizationId), inArray(modelCatalogEntries.id, entryIds)))
        ).map(catalogEntryFacts);
  const overrideRows =
    entryIds.length === 0
      ? []
      : await db
          .select()
          .from(modelDataClassOverrides)
          .where(
            and(
              eq(modelDataClassOverrides.organizationId, organizationId),
              eq(modelDataClassOverrides.agentId, agent.id),
              inArray(modelDataClassOverrides.entryId, entryIds),
              isNull(modelDataClassOverrides.revokedAt),
              gt(modelDataClassOverrides.expiresAt, input.now.toISOString()),
            ),
          );
  return {
    emergencyStopActive,
    agent,
    assignment,
    entries,
    overrides: overrideRows.map((row) => ({
      id: row.id,
      agentKey: agent.key,
      taskKey: row.taskKey,
      entryId: row.entryId,
      expiresAt: new Date(row.expiresAt),
      revokedAt: row.revokedAt === null ? null : new Date(row.revokedAt),
    })),
  };
}

/** Transazione breve di sola lettura: i fatti di una decisione sono una fotografia coerente. */
export const MODEL_READ_TRANSACTION = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const;

/** Come `readModelCallFacts`, in una transazione propria breve e di sola lettura. */
export function loadModelCallFacts(
  db: Database,
  input: { organizationId: string; agentKey: string; now: Date },
): Promise<ModelCallFacts> {
  return db.transaction((tx) => readModelCallFacts(tx, input), MODEL_READ_TRANSACTION);
}

/**
 * Tempi di un rapporto (puntata 65): timeout della chiamata e lease della presa in carico secondo le strade della
 * principale e della riserva dell'agente (`reportModelTiming` di core). Senza assegnazione: i tempi delle strade in rete.
 */
export async function loadReportModelTiming(
  db: Database,
  input: { organizationId: string; agentKey: string; now: Date },
): Promise<ModelTiming> {
  const facts = await loadModelCallFacts(db, input);
  return reportModelTiming(facts.entries.map((entry) => entry.route));
}

/** Fatti di una chiamata del confronto tra modelli: arresto di emergenza e la voce scelta dal proprietario. */
export interface ComparisonCallFacts {
  emergencyStopActive: boolean;
  entry: ModelCatalogEntryFacts | null;
}

/**
 * Come `loadModelCallFacts` per il confronto (migrazione 0026), in una transazione breve di sola lettura: nessun agente,
 * nessuna assegnazione, nessuna forzatura; solo l'arresto e la voce indicata, della stessa azienda.
 */
export function loadComparisonCallFacts(db: Database, input: { organizationId: string; entryId: string }): Promise<ComparisonCallFacts> {
  return db.transaction(async (tx) => {
    const [control] = await tx
      .select({ active: organizationControls.emergencyStopActive })
      .from(organizationControls)
      .where(eq(organizationControls.organizationId, input.organizationId))
      .limit(1);
    const [row] = await tx
      .select()
      .from(modelCatalogEntries)
      .where(and(eq(modelCatalogEntries.organizationId, input.organizationId), eq(modelCatalogEntries.id, input.entryId)))
      .limit(1);
    return { emergencyStopActive: control?.active ?? false, entry: row ? catalogEntryFacts(row) : null };
  }, MODEL_READ_TRANSACTION);
}

// ---------------------------------------------------------------------------------------------------------------
// Registro delle chiamate
// ---------------------------------------------------------------------------------------------------------------

export interface ModelCallTarget {
  /** Agente e assegnazione: nulli solo per le chiamate del confronto tra modelli (`comparisonItemId`, migrazione 0026). */
  agentId: string | null;
  dataClass: DataClass;
  assignmentId: string | null;
  entryId: string;
  route: ModelRoute;
  modelId: string;
  region: DataRegion;
  overrideId: string | null;
  attempt: 1 | 2;
  /** Riga del confronto tra modelli a cui la chiamata appartiene (agente `benchmark`), altrimenti assente. */
  comparisonItemId?: string | null;
  /**
   * Rapporto degli agenti a cui la chiamata appartiene (migrazione 0067), scritto con la riga: il rapporto è `running`,
   * dello stesso agente e dello stesso compito (lo controlla il database). Mai insieme a `comparisonItemId`.
   */
  agentReportId?: string | null;
}

/** Chiamata negata dai controlli (o candidato senza fornitore configurato): riga già chiusa, `denied`. */
export async function recordDeniedModelCall(
  db: Executor,
  input: {
    organizationId: string;
    agentKey: string;
    taskKey: string;
    denyCode: string;
    now: Date;
    agentId?: string | null;
    dataClass?: DataClass | null;
    target?: ModelCallTarget | null;
    /** Versione del tetto di spesa letta quando la negazione è per il tetto (`BUDGET_*`), se c'era. */
    budgetVersionId?: string | null;
    /** Riga del confronto tra modelli, anche senza un bersaglio (negata prima di scegliere la voce). */
    comparisonItemId?: string | null;
    /** Rapporto degli agenti, anche senza un bersaglio (negata prima di scegliere la voce; migrazione 0067). */
    agentReportId?: string | null;
  },
): Promise<string> {
  const at = input.now.toISOString();
  const target = input.target ?? null;
  const [row] = await db
    .insert(modelCalls)
    .values({
      organizationId: input.organizationId,
      agentKey: input.agentKey.slice(0, 100) || '?',
      agentId: target?.agentId ?? input.agentId ?? null,
      taskKey: input.taskKey.slice(0, 100) || '?',
      dataClass: target?.dataClass ?? input.dataClass ?? null,
      assignmentId: target?.assignmentId ?? null,
      entryId: target?.entryId ?? null,
      route: target?.route ?? null,
      modelId: target?.modelId ?? null,
      region: target?.region ?? null,
      overrideId: target?.overrideId ?? null,
      attempt: target?.attempt ?? null,
      comparisonItemId: target?.comparisonItemId ?? input.comparisonItemId ?? null,
      agentReportId: target?.agentReportId ?? input.agentReportId ?? null,
      status: 'denied',
      denyCode: input.denyCode,
      budgetVersionId: input.budgetVersionId ?? null,
      startedAt: at,
      finishedAt: at,
      durationMs: 0,
    })
    .returning({ id: modelCalls.id });
  if (!row) throw new Error('Riga del registro delle chiamate non scritta');
  return row.id;
}

/**
 * La chiamata parte: riga `started` con la prenotazione sul tetto di spesa (versione e importo già decisi), scritta e
 * confermata prima della chiamata di rete. La porta dei modelli usa `reserveModelCall`, che decide la prenotazione
 * sotto il lock dell'azienda; questa funzione serve a chi ha già deciso (prove, dati di prova).
 */
export async function recordStartedModelCall(
  db: Executor,
  input: {
    organizationId: string;
    agentKey: string;
    taskKey: string;
    target: ModelCallTarget;
    now: Date;
    reservation: { budgetVersionId: string; reservedEur: string };
  },
): Promise<string> {
  const { target } = input;
  const [row] = await db
    .insert(modelCalls)
    .values({
      organizationId: input.organizationId,
      agentKey: input.agentKey,
      agentId: target.agentId,
      taskKey: input.taskKey,
      dataClass: target.dataClass,
      assignmentId: target.assignmentId,
      entryId: target.entryId,
      route: target.route,
      modelId: target.modelId,
      region: target.region,
      overrideId: target.overrideId,
      attempt: target.attempt,
      comparisonItemId: target.comparisonItemId ?? null,
      agentReportId: target.agentReportId ?? null,
      status: 'started',
      startedAt: input.now.toISOString(),
      budgetVersionId: input.reservation.budgetVersionId,
      reservedEur: input.reservation.reservedEur,
    })
    .returning({ id: modelCalls.id });
  if (!row) throw new Error('Riga del registro delle chiamate non scritta');
  return row.id;
}

export interface ModelCallUsageRecord {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCost: string;
  currency: 'USD' | 'EUR';
}

export type ModelCallOutcomeRecord =
  | { status: 'completed'; usage: ModelCallUsageRecord }
  | { status: 'refused'; refusalCategory: string | null; usage: ModelCallUsageRecord | null }
  | { status: 'failed'; errorCode: string; usage: ModelCallUsageRecord | null };

/**
 * Chiude una volta sola la riga `started` (il database rifiuta una seconda chiusura). `costEur`: costo in euro a carico
 * del tetto (quattro decimali), obbligatorio per le chiamate partite con una prenotazione.
 */
export async function finishModelCall(
  db: Executor,
  input: {
    organizationId: string;
    callId: string;
    startedAt: Date;
    finishedAt: Date;
    outcome: ModelCallOutcomeRecord;
    costEur?: string | null;
  },
): Promise<void> {
  const { outcome } = input;
  const usage = outcome.usage;
  const finishedAt = input.finishedAt.getTime() < input.startedAt.getTime() ? input.startedAt : input.finishedAt;
  const updated = await db
    .update(modelCalls)
    .set({
      status: outcome.status,
      errorCode: outcome.status === 'failed' ? outcome.errorCode : null,
      refusalCategory: outcome.status === 'refused' ? outcome.refusalCategory : null,
      inputTokens: usage?.inputTokens ?? null,
      outputTokens: usage?.outputTokens ?? null,
      cacheReadTokens: usage?.cacheReadTokens ?? null,
      cacheWriteTokens: usage?.cacheWriteTokens ?? null,
      estimatedCost: usage?.estimatedCost ?? null,
      currency: usage?.currency ?? null,
      costEur: input.costEur ?? null,
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - input.startedAt.getTime(),
    })
    .where(
      and(eq(modelCalls.organizationId, input.organizationId), eq(modelCalls.id, input.callId), eq(modelCalls.status, 'started')),
    )
    .returning({ id: modelCalls.id });
  if (updated.length !== 1) throw new Error('Riga del registro delle chiamate non chiusa');
}

// ---------------------------------------------------------------------------------------------------------------
// Strade configurate (dichiarazione del worker)
// ---------------------------------------------------------------------------------------------------------------

/** Dichiarazione del worker per azienda e strada: scrive solo se lo stato è nuovo o è cambiato. */
export async function declareModelProviderStatus(
  db: Executor,
  input: {
    organizationId: string;
    route: ModelRoute;
    configured: boolean;
    /**
     * Endpoint configurati (`global`, `eu`), solo per `openai` e `openrouter` (migrazione 0021); per le altre strade
     * vuoto. Si salvano ordinati e senza ripetizioni.
     */
    endpoints?: readonly ModelEndpoint[];
    /**
     * «Da riautorizzare» (migrazione 0022): solo per `openai_chatgpt` e solo su una strada configurata, quando OpenAI ha
     * rifiutato in modo definitivo il rinnovo del token. Predefinito false. Mai un token o un valore.
     */
    reauthorizationRequired?: boolean;
    now: Date;
  },
): Promise<void> {
  const endpoints = [...new Set(input.endpoints ?? [])].sort();
  const reauthorizationRequired = input.reauthorizationRequired ?? false;
  // Confronto come testo ordinato (`eu,global`), così l'array non passa come parametro di un operatore.
  const declared = endpoints.join(',');
  await db
    .insert(modelProviderStatus)
    .values({
      organizationId: input.organizationId,
      route: input.route,
      configured: input.configured,
      endpoints,
      reauthorizationRequired,
      declaredAt: input.now.toISOString(),
    })
    .onConflictDoUpdate({
      target: [modelProviderStatus.organizationId, modelProviderStatus.route],
      set: { configured: input.configured, endpoints, reauthorizationRequired, declaredAt: input.now.toISOString() },
      setWhere: sql`${modelProviderStatus.configured} is distinct from ${input.configured}
        or array_to_string(${modelProviderStatus.endpoints}, ',') is distinct from ${declared}
        or ${modelProviderStatus.reauthorizationRequired} is distinct from ${reauthorizationRequired}`,
    });
}

/** Strade dichiarate per l'azienda, in ordine di strada. */
export async function loadModelProviderStatus(db: Executor, organizationId: string): Promise<ModelProviderStatusRow[]> {
  return db
    .select()
    .from(modelProviderStatus)
    .where(eq(modelProviderStatus.organizationId, organizationId))
    .orderBy(modelProviderStatus.route);
}

/** Forzature non revocate e non scadute di un'azienda (per le fasce dell'interfaccia e per l'API). */
export async function activeModelOverrides(db: Executor, organizationId: string, now: Date): Promise<ModelOverrideRow[]> {
  return db
    .select()
    .from(modelDataClassOverrides)
    .where(
      and(
        eq(modelDataClassOverrides.organizationId, organizationId),
        isNull(modelDataClassOverrides.revokedAt),
        gt(modelDataClassOverrides.expiresAt, now.toISOString()),
      ),
    )
    .orderBy(modelDataClassOverrides.expiresAt);
}
