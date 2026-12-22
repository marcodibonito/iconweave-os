import { Inject, Injectable } from '@nestjs/common';
import type {
  ListResponse,
  ModelAgentAssignmentResponse,
  ModelAgentKeyValue,
  ModelAssignmentHistoryItem,
  ModelAssignmentHistoryQuery,
  ModelAssignmentsResponse,
  ModelAssignmentUpdateRequest,
  ModelAssignmentUpdateResponse,
  ModelAssignmentVersionResponse,
  ModelCallAttribution,
  ModelCallListQuery,
  ModelCallResponse,
  ModelCallStatus,
  ModelCandidateRejection,
  ModelCatalogCreateRequest,
  ModelCatalogEntryResponse,
  ModelCatalogListQuery,
  ModelCatalogUpdateRequest,
  ModelCatalogUpdateResponse,
  ModelConnectionResponse,
  ModelDataClass,
  ModelDataRegion,
  ModelDenyCodeValue,
  ModelEffortValue,
  ModelEntryBrief,
  ModelOverrideBrief,
  ModelOverrideListQuery,
  ModelOverrideResponse,
  ModelOverrideStatus,
  ModelPriceCurrencyValue,
  ModelRetentionValue,
  ModelRole,
  ModelRouteValue,
  ModelSummaryResponse,
  ModelTaskCandidateState,
  ModelTaskKeyValue,
  ModelTaskResponse,
  ModelTaskState,
  ModelViolationResponse,
} from '@iconweave/contracts';
import { entryConnectionState, MODEL_CALL_INTERRUPTED_ERROR_CODE, type ModelRouteConnection, OVERRIDE_RENEW_WINDOW_DAYS } from '@iconweave/contracts';
import {
  ALLOWED_REGIONS,
  type AssignmentViolation,
  assignmentViolations,
  checkRouteConfig,
  decideModelCall,
  findModelTask,
  isModelEffort,
  MODEL_AGENT_KEYS,
  MODEL_TASKS,
  type ModelTaskKey,
  type OverrideFacts,
  overrideExpiresAt,
  tasksOfAgent,
} from '@iconweave/core';
import {
  and,
  catalogEntryFacts,
  count,
  currentModelAssignment,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  loadModelProviderStatus,
  type ModelAssignmentRow,
  type ModelCatalogEntryRow,
  type ModelOverrideRow,
  ne,
  or,
  schema,
  type SQL,
  sql,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, invalidReference, notFound } from '../common/domain-error.js';
import { type Executor, iso, isoOrNull, isUuid, type Transaction } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';
import { AgentBudgetService } from './agent-budget.service.js';
import { ModelBudgetService } from './model-budget.service.js';
import {
  capabilitiesIn,
  capabilitiesOut,
  entryEndpoint,
  type EntryRef,
  fieldInvalid,
  formatPrice,
  regionInfo,
  RENEW_BLOCK_TEXT,
  renewalBlock,
  routeConfigOut,
  routeConnections,
} from './model-view.js';

const {
  agents,
  auditEvents,
  modelAssignments: assignments,
  modelCalls: calls,
  modelCatalogEntries: catalog,
  modelComparisonItems: comparisonItems,
  modelDataClassOverrides: overrides,
  organizationControls,
} = schema;

const ENTRY_NOT_FOUND = 'Voce del catalogo non trovata.';
const AGENT_NOT_FOUND = 'Agente non trovato (o senza compiti che usano un modello).';
const OVERRIDE_NOT_FOUND = 'Forzatura non trovata.';
const CALL_NOT_FOUND = 'Chiamata non trovata.';

const TASK_KEYS = (Object.keys(MODEL_TASKS) as ModelTaskKey[]).sort();

/** Fatti dell'azienda per comporre lo stato delle assegnazioni: letti una volta per richiesta. */
interface OrganizationFacts {
  now: Date;
  emergencyStopActive: boolean;
  agents: { id: string; key: string; name: string; active: boolean }[];
  /** Assegnazione corrente per id dell'agente. */
  current: Map<string, ModelAssignmentRow>;
  entries: Map<string, ModelCatalogEntryRow>;
  /** Tutte le forzature dell'azienda, con lo stato calcolato. */
  overrides: (ModelOverrideRow & { status: ModelOverrideStatus })[];
}

/**
 * Stato di una forzatura calcolato dal database, mai salvato (contratto: `MODEL_OVERRIDE_STATUSES`): revocata, scaduta,
 * superata (l'assegnazione corrente dell'agente non usa più la voce), attiva. Un'unica espressione per elenco, scheda e
 * stato delle assegnazioni. Le colonne sono scritte con il nome della tabella: dentro la sottoquery Drizzle le
 * renderebbe senza, e varrebbero quelle di `model_assignments`.
 */
const overrideStatusSql = (now: Date): SQL<ModelOverrideStatus> => sql<ModelOverrideStatus>`case
  when model_data_class_overrides.revoked_at is not null then 'revoked'
  when model_data_class_overrides.expires_at <= ${now.toISOString()}::timestamptz then 'expired'
  when exists (
    select 1 from (
      select m.primary_entry_id, m.fallback_entry_id from model_assignments m
      where m.organization_id = model_data_class_overrides.organization_id
        and m.agent_id = model_data_class_overrides.agent_id
      order by m.version desc limit 1
    ) c
    where model_data_class_overrides.entry_id in (c.primary_entry_id, c.fallback_entry_id)
  ) then 'active'
  else 'superseded'
end`;

/** Forzatura letta con agente, voce e versione dell'assegnazione con cui è nata. */
interface OverrideItem {
  row: ModelOverrideRow;
  status: ModelOverrideStatus;
  agentKey: string;
  agentName: string;
  entry: ModelCatalogEntryRow;
  assignmentVersion: number;
}

/** Fatti per decidere il rinnovo: assegnazioni correnti, voci, forzature non revocate. */
interface RenewalContext {
  current: Map<string, ModelAssignmentRow>;
  entries: Map<string, ModelCatalogEntryRow>;
  siblings: { id: string; agentId: string; taskKey: string; entryId: string; expiresAt: string; revokedAt: string | null }[];
}

const ternaKey = (agentId: string, taskKey: string, entryId: string) => `${agentId}|${taskKey}|${entryId}`;

function entryBrief(row: ModelCatalogEntryRow): ModelEntryBrief {
  return {
    id: row.id,
    key: row.key,
    label: row.label,
    route: row.route as ModelRouteValue,
    modelId: row.modelId,
    endpoint: entryEndpoint(row.route, row.routeConfig),
    region: regionInfo(row.route, row.modelId, row.routeConfig).region,
    active: row.active,
  };
}

const entryRef = (row: ModelCatalogEntryRow): EntryRef => ({ id: row.id, route: row.route, modelId: row.modelId, routeConfig: row.routeConfig });

function overrideBrief(row: ModelOverrideRow & { status: ModelOverrideStatus }): ModelOverrideBrief {
  return {
    id: row.id,
    reason: row.reason,
    createdBy: row.createdBy,
    createdAt: iso(row.createdAt),
    expiresAt: iso(row.expiresAt),
    revokedAt: isoOrNull(row.revokedAt),
    status: row.status,
  };
}

const overrideFacts = (row: ModelOverrideRow, agentKey: string): OverrideFacts => ({
  id: row.id,
  agentKey,
  taskKey: row.taskKey,
  entryId: row.entryId,
  expiresAt: new Date(row.expiresAt),
  revokedAt: row.revokedAt === null ? null : new Date(row.revokedAt),
});

function taskResponse(key: ModelTaskKey): ModelTaskResponse {
  const task = MODEL_TASKS[key];
  return {
    key: key as ModelTaskKeyValue,
    agentKey: task.agentKey as ModelAgentKeyValue,
    label: task.label,
    dataClass: task.dataClass,
    allowedRegions: [...ALLOWED_REGIONS[task.dataClass]],
    needs: { ...task.needs },
  };
}

/**
 * Un modello per agente, visto dal proprietario: compiti, catalogo, assegnazioni a versioni con le forzature della
 * classe dei dati, registro delle chiamate e strade configurate. La classe dei dati, la regione di una voce e la
 * decisione su una chiamata le calcolano le funzioni pure di `@iconweave/core`: qui non si ricalcolano. Le modifiche del
 * proprietario restano ammesse con l'arresto di emergenza attivo (come la policy); le risposte di stato lo dicono.
 */
@Injectable()
export class ModelsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ModelBudgetService) private readonly budgetService: ModelBudgetService,
    @Inject(AgentBudgetService) private readonly agentBudgetService: AgentBudgetService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Letture comuni
  // -------------------------------------------------------------------------------------------------------------

  private async emergencyStopActive(db: Executor, organizationId: string): Promise<boolean> {
    const [row] = await db
      .select({ active: organizationControls.emergencyStopActive })
      .from(organizationControls)
      .where(eq(organizationControls.organizationId, organizationId));
    return row?.active ?? false;
  }

  private async currentAssignments(db: Pick<Transaction, 'selectDistinctOn'>, organizationId: string): Promise<Map<string, ModelAssignmentRow>> {
    const rows = await db
      .selectDistinctOn([assignments.agentId])
      .from(assignments)
      .where(eq(assignments.organizationId, organizationId))
      .orderBy(assignments.agentId, desc(assignments.version));
    return new Map(rows.map((row) => [row.agentId, row]));
  }

  private async organizationFacts(organizationId: string): Promise<OrganizationFacts> {
    const now = this.clock.now();
    const [emergencyStopActive, agentRows, current, entryRows, overrideRows] = await Promise.all([
      this.emergencyStopActive(this.db, organizationId),
      this.db
        .select({ id: agents.id, key: agents.key, name: agents.name, active: agents.active })
        .from(agents)
        .where(and(eq(agents.organizationId, organizationId), inArray(agents.key, [...MODEL_AGENT_KEYS])))
        .orderBy(agents.key),
      this.currentAssignments(this.db, organizationId),
      this.db.select().from(catalog).where(eq(catalog.organizationId, organizationId)),
      this.db
        .select({ row: overrides, status: overrideStatusSql(now) })
        .from(overrides)
        .where(eq(overrides.organizationId, organizationId))
        .orderBy(desc(overrides.createdAt), desc(overrides.id)),
    ]);
    return {
      now,
      emergencyStopActive,
      agents: agentRows,
      current,
      entries: new Map(entryRows.map((row) => [row.id, row])),
      overrides: overrideRows.map(({ row, status }) => ({ ...row, status })),
    };
  }

  private versionResponse(row: ModelAssignmentRow, entries: Map<string, ModelCatalogEntryRow>): ModelAssignmentVersionResponse {
    const primary = entries.get(row.primaryEntryId);
    const fallback = row.fallbackEntryId ? entries.get(row.fallbackEntryId) : undefined;
    if (!primary || (row.fallbackEntryId && !fallback)) throw new Error('Voce dell\'assegnazione non letta');
    return {
      id: row.id,
      version: row.version,
      primary: entryBrief(primary),
      fallback: fallback ? entryBrief(fallback) : null,
      effort: row.effort as ModelEffortValue,
      createdBy: row.createdBy,
      createdAt: iso(row.createdAt),
    };
  }

  /**
   * Stato di un agente: assegnazione corrente e, per ogni suo compito, l'esito della principale e della riserva dalla
   * decisione pura (`decideModelCall` con arresto spento e agente attivo, così si vede l'esito di ogni voce), più la
   * decisione vera su una chiamata adesso.
   */
  private agentState(facts: OrganizationFacts, agent: OrganizationFacts['agents'][number]): ModelAgentAssignmentResponse {
    const row = facts.current.get(agent.id);
    const assignment =
      row && isModelEffort(row.effort)
        ? { id: row.id, version: row.version, primaryEntryId: row.primaryEntryId, fallbackEntryId: row.fallbackEntryId, effort: row.effort }
        : null;
    const entryRows = row ? [row.primaryEntryId, row.fallbackEntryId].flatMap((id) => (id && facts.entries.get(id)) || []) : [];
    const entries = entryRows.map(catalogEntryFacts);
    const agentOverrides = facts.overrides.filter((o) => o.agentId === agent.id);
    const overrideInput = agentOverrides.filter((o) => o.revokedAt === null).map((o) => overrideFacts(o, agent.key));
    const byId = new Map(agentOverrides.map((o) => [o.id, o]));

    const tasks: ModelTaskState[] = tasksOfAgent(agent.key).map((task) => {
      const base = { agentKey: agent.key, taskKey: task.key, assignment, entries, overrides: overrideInput, now: facts.now };
      const perEntry = decideModelCall({ ...base, emergencyStopActive: false, agent: { active: true } });
      const real = decideModelCall({ ...base, emergencyStopActive: facts.emergencyStopActive, agent: { active: agent.active } });
      const slots: { role: ModelRole; entryId: string }[] = row
        ? [{ role: 'primary', entryId: row.primaryEntryId }, ...(row.fallbackEntryId ? [{ role: 'fallback' as const, entryId: row.fallbackEntryId }] : [])]
        : [];
      const candidates: ModelTaskCandidateState[] = slots.map(({ role, entryId }) => {
        const entry = facts.entries.get(entryId);
        const region = entry ? regionInfo(entry.route, entry.modelId, entry.routeConfig).region : null;
        const chosen = perEntry.allowed ? perEntry.candidates.find((c) => c.role === role) : undefined;
        if (chosen) {
          const forced = chosen.forcedBy ? byId.get(chosen.forcedBy) : undefined;
          return {
            role,
            entryId,
            region,
            status: forced ? 'forced' : 'allowed',
            denyCode: null,
            override: forced ? overrideBrief(forced) : null,
            expiredOverride: null,
          };
        }
        const rejected = perEntry.rejected.find((r) => r.role === role);
        const denyCode = (rejected?.code ?? 'MODEL_INACTIVE') as ModelCandidateRejection;
        const expired =
          denyCode === 'MODEL_DATA_CLASS_DENIED'
            ? agentOverrides.find((o) => o.taskKey === task.key && o.entryId === entryId && o.status === 'expired')
            : undefined;
        return {
          role,
          entryId,
          region,
          status: 'denied',
          denyCode,
          override: null,
          expiredOverride: expired ? overrideBrief(expired) : null,
        };
      });
      return {
        taskKey: task.key as ModelTaskKeyValue,
        label: task.label,
        dataClass: task.dataClass,
        allowedRegions: [...ALLOWED_REGIONS[task.dataClass]],
        needs: { ...task.needs },
        candidates,
        decision: { allowed: real.allowed, denyCode: real.allowed ? null : (real.code as ModelDenyCodeValue) },
      };
    });

    return {
      agent: { key: agent.key as ModelAgentKeyValue, name: agent.name, active: agent.active },
      current: row ? this.versionResponse(row, facts.entries) : null,
      version: row?.version ?? 0,
      tasks,
    };
  }

  /** Conteggi riassuntivi dallo stato degli agenti (una sola regola per assegnazioni e riepilogo). */
  private counts(facts: OrganizationFacts, items: ModelAgentAssignmentResponse[]) {
    const activeTerne = new Map<string, number>();
    for (const o of facts.overrides) {
      if (o.status !== 'active') continue;
      const key = ternaKey(o.agentId, o.taskKey, o.entryId);
      activeTerne.set(key, Math.max(activeTerne.get(key) ?? 0, Date.parse(o.expiresAt)));
    }
    const soonLimit = facts.now.getTime() + OVERRIDE_RENEW_WINDOW_DAYS * 86_400_000;
    const candidates = items.flatMap((item) => item.tasks.flatMap((task) => task.candidates));
    const deniedByClass = candidates.filter((c) => c.status === 'denied' && c.denyCode === 'MODEL_DATA_CLASS_DENIED');
    return {
      forcedActive: activeTerne.size,
      expiringSoon: [...activeTerne.values()].filter((expiresAt) => expiresAt <= soonLimit).length,
      blockedByExpiry: deniedByClass.filter((c) => c.expiredOverride !== null).length,
      deniedByDataClass: deniedByClass.length,
      agentsWithoutModel: items.filter((item) => item.current === null).length,
    };
  }

  // -------------------------------------------------------------------------------------------------------------
  // Compiti
  // -------------------------------------------------------------------------------------------------------------

  listTasks(): ListResponse<ModelTaskResponse> {
    const items = TASK_KEYS.map(taskResponse);
    return { items, total: items.length, limit: items.length, offset: 0 };
  }

  // -------------------------------------------------------------------------------------------------------------
  // Catalogo
  // -------------------------------------------------------------------------------------------------------------

  private async usedBy(db: Executor & Pick<Transaction, 'selectDistinctOn'>, organizationId: string, entryIds: string[]): Promise<Map<string, { agentKey: string; role: ModelRole }[]>> {
    const result = new Map<string, { agentKey: string; role: ModelRole }[]>();
    if (entryIds.length === 0) return result;
    const current = await this.currentAssignments(db, organizationId);
    const agentRows = await db.select({ id: agents.id, key: agents.key }).from(agents).where(eq(agents.organizationId, organizationId));
    const keyOf = new Map(agentRows.map((a) => [a.id, a.key]));
    const wanted = new Set(entryIds);
    for (const row of current.values()) {
      const agentKey = keyOf.get(row.agentId) ?? '?';
      for (const [role, entryId] of [['primary', row.primaryEntryId], ['fallback', row.fallbackEntryId]] as const) {
        if (!entryId || !wanted.has(entryId)) continue;
        const list = result.get(entryId) ?? [];
        list.push({ agentKey, role });
        result.set(entryId, list);
      }
    }
    for (const list of result.values()) list.sort((a, b) => a.agentKey.localeCompare(b.agentKey) || a.role.localeCompare(b.role));
    return result;
  }

  /** Stato dichiarato delle strade dell'azienda, una riga per strada nota. */
  private async routeStatus(db: Executor, organizationId: string): Promise<ModelRouteConnection[]> {
    return routeConnections(await loadModelProviderStatus(db, organizationId), isoOrNull);
  }

  private catalogResponse(
    row: ModelCatalogEntryRow,
    usedBy: { agentKey: string; role: ModelRole }[],
    routes: readonly ModelRouteConnection[],
  ): ModelCatalogEntryResponse {
    const endpoint = entryEndpoint(row.route, row.routeConfig);
    return {
      id: row.id,
      key: row.key,
      label: row.label,
      route: row.route as ModelRouteValue,
      modelId: row.modelId,
      routeConfig: routeConfigOut(row.routeConfig),
      endpoint,
      ...regionInfo(row.route, row.modelId, row.routeConfig),
      connection: entryConnectionState({ route: row.route, endpoint }, routes.find((r) => r.route === row.route)),
      retention: row.retention as ModelRetentionValue,
      dpa: row.dpa,
      inputPricePerMTok: formatPrice(row.inputPricePerMtok),
      outputPricePerMTok: formatPrice(row.outputPricePerMtok),
      priceCurrency: row.priceCurrency as ModelPriceCurrencyValue,
      pricesAsOf: row.pricesAsOf,
      capabilities: capabilitiesOut(row.capabilities),
      active: row.active,
      version: row.version,
      createdBy: row.createdBy,
      createdAt: iso(row.createdAt),
      updatedAt: iso(row.updatedAt),
      usedBy,
    };
  }

  async listCatalog(owner: OwnerContext, query: ModelCatalogListQuery): Promise<ListResponse<ModelCatalogEntryResponse>> {
    const where = and(eq(catalog.organizationId, owner.organizationId), query.active === undefined ? undefined : eq(catalog.active, query.active));
    const [rows, [total], routes] = await Promise.all([
      this.db.select().from(catalog).where(where).orderBy(desc(catalog.active), catalog.key).limit(query.limit).offset(query.offset),
      this.db.select({ n: count() }).from(catalog).where(where),
      this.routeStatus(this.db, owner.organizationId),
    ]);
    const used = await this.usedBy(this.db, owner.organizationId, rows.map((row) => row.id));
    return {
      items: rows.map((row) => this.catalogResponse(row, used.get(row.id) ?? [], routes)),
      total: total?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  private async findEntry(db: Executor, organizationId: string, id: string, lock = false): Promise<ModelCatalogEntryRow> {
    if (!isUuid(id)) throw notFound(ENTRY_NOT_FOUND);
    const query = db.select().from(catalog).where(and(eq(catalog.organizationId, organizationId), eq(catalog.id, id)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound(ENTRY_NOT_FOUND);
    return row;
  }

  async getCatalogEntry(owner: OwnerContext, id: string): Promise<ModelCatalogEntryResponse> {
    const row = await this.findEntry(this.db, owner.organizationId, id);
    const [used, routes] = await Promise.all([this.usedBy(this.db, owner.organizationId, [row.id]), this.routeStatus(this.db, owner.organizationId)]);
    return this.catalogResponse(row, used.get(row.id) ?? [], routes);
  }

  private async audit(
    tx: Executor,
    owner: OwnerContext,
    kind: 'model_catalog_changed' | 'model_assignment_changed' | 'model_override_created' | 'model_override_revoked',
    values: { agentKey?: string | null; reason?: string | null; details: Record<string, unknown> },
  ): Promise<void> {
    await tx.insert(auditEvents).values({
      organizationId: owner.organizationId,
      kind,
      actorKind: 'owner',
      actorUserId: owner.userId,
      agentKey: values.agentKey ?? null,
      reason: values.reason ?? null,
      details: values.details,
    });
  }

  /** Nuova voce: configurazione controllata con `checkRouteConfig` (400 col campo); chiave doppia ⇒ 409 su `key`. */
  async createCatalogEntry(owner: OwnerContext, body: ModelCatalogCreateRequest): Promise<ModelCatalogEntryResponse> {
    const config = checkRouteConfig(body.route, body.routeConfig);
    if (!config.ok) throw fieldInvalid(config.field, config.message);
    const now = this.clock.now().toISOString();
    const row = await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: catalog.id })
        .from(catalog)
        .where(and(eq(catalog.organizationId, owner.organizationId), eq(catalog.key, body.key)));
      if (existing) throw new DomainError('DUPLICATE', 'Esiste già una voce del catalogo con questa chiave.', 'key');
      const [created] = await tx
        .insert(catalog)
        .values({
          organizationId: owner.organizationId,
          key: body.key,
          label: body.label,
          route: body.route,
          modelId: body.modelId,
          routeConfig: config.config,
          retention: body.retention,
          dpa: body.dpa,
          inputPricePerMtok: body.inputPricePerMTok,
          outputPricePerMtok: body.outputPricePerMTok,
          priceCurrency: body.priceCurrency,
          pricesAsOf: body.pricesAsOf,
          capabilities: capabilitiesIn(body.capabilities),
          version: 1,
          createdBy: owner.userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!created) throw new Error('Voce del catalogo non scritta');
      await this.audit(tx, owner, 'model_catalog_changed', {
        details: { change: 'created', entryId: created.id, key: created.key, version: 1, route: created.route, modelId: created.modelId },
      });
      return created;
    });
    return this.catalogResponse(row, [], await this.routeStatus(this.db, owner.organizationId));
  }

  /**
   * Modifica dei soli campi ammessi con compare-and-set sulla versione (riga bloccata). Disattivare una voce usata da
   * un'assegnazione corrente è ammesso: le chiamate su quella voce saranno negate (`MODEL_INACTIVE`) e la risposta dice
   * per quali agenti (`deactivatedInUseBy`).
   */
  async updateCatalogEntry(owner: OwnerContext, id: string, body: ModelCatalogUpdateRequest): Promise<ModelCatalogUpdateResponse> {
    const now = this.clock.now().toISOString();
    const { row, before } = await this.db.transaction(async (tx) => {
      const current = await this.findEntry(tx, owner.organizationId, id, true);
      if (current.version !== body.expectedVersion) {
        throw new DomainError(
          'MODEL_CATALOG_VERSION_CONFLICT',
          `La voce è alla versione ${current.version}, non ${body.expectedVersion}: rileggila prima di salvare.`,
          'expectedVersion',
        );
      }
      const changes = {
        ...(body.label === undefined ? {} : { label: body.label }),
        ...(body.inputPricePerMTok === undefined ? {} : { inputPricePerMtok: body.inputPricePerMTok }),
        ...(body.outputPricePerMTok === undefined ? {} : { outputPricePerMtok: body.outputPricePerMTok }),
        ...(body.priceCurrency === undefined ? {} : { priceCurrency: body.priceCurrency }),
        ...(body.pricesAsOf === undefined ? {} : { pricesAsOf: body.pricesAsOf }),
        ...(body.retention === undefined ? {} : { retention: body.retention }),
        ...(body.dpa === undefined ? {} : { dpa: body.dpa }),
        ...(body.capabilities === undefined ? {} : { capabilities: capabilitiesIn(body.capabilities) }),
        ...(body.active === undefined ? {} : { active: body.active }),
      };
      const [updated] = await tx
        .update(catalog)
        .set({ ...changes, version: current.version + 1, updatedAt: now })
        .where(and(eq(catalog.organizationId, owner.organizationId), eq(catalog.id, current.id), eq(catalog.version, current.version)))
        .returning();
      if (!updated) throw new Error('Voce del catalogo non aggiornata');
      await this.audit(tx, owner, 'model_catalog_changed', {
        details: { change: 'updated', entryId: updated.id, key: updated.key, version: updated.version, fields: Object.keys(changes).sort() },
      });
      return { row: updated, before: current };
    });
    const [usedMap, routes] = await Promise.all([this.usedBy(this.db, owner.organizationId, [row.id]), this.routeStatus(this.db, owner.organizationId)]);
    const used = usedMap.get(row.id) ?? [];
    const deactivated = before.active && !row.active ? [...new Set(used.map((u) => u.agentKey))] : [];
    return { ...this.catalogResponse(row, used, routes), deactivatedInUseBy: deactivated };
  }

  // -------------------------------------------------------------------------------------------------------------
  // Assegnazioni
  // -------------------------------------------------------------------------------------------------------------

  async listAssignments(owner: OwnerContext): Promise<ModelAssignmentsResponse> {
    const facts = await this.organizationFacts(owner.organizationId);
    const items = facts.agents.map((agent) => this.agentState(facts, agent));
    const counts = this.counts(facts, items);
    return { emergencyStopActive: facts.emergencyStopActive, items, forcedActive: counts.forcedActive, blockedByExpiry: counts.blockedByExpiry };
  }

  async summary(owner: OwnerContext): Promise<ModelSummaryResponse> {
    const facts = await this.organizationFacts(owner.organizationId);
    const items = facts.agents.map((agent) => this.agentState(facts, agent));
    const [general, agentBudgets] = await Promise.all([this.budgetService.summary(owner), this.agentBudgetService.agents(owner)]);
    // Solo gli agenti con un tetto proprio, e la chiave solo se ce n'è almeno uno (puntata 86).
    const withLimit = agentBudgets.agents
      .filter((row) => row.limitEur !== null)
      .map((row) => ({ agentKey: row.agentKey, limitEur: row.limitEur, percent: row.percent, blocked: row.blocked }));
    const budget = withLimit.length > 0 ? { ...general, agentBudgets: withLimit } : general;
    return { emergencyStopActive: facts.emergencyStopActive, ...this.counts(facts, items), budget };
  }

  private async findAgent(db: Executor, organizationId: string, agentKey: string, lock = false) {
    if (!MODEL_AGENT_KEYS.includes(agentKey)) throw notFound(AGENT_NOT_FOUND);
    const query = db
      .select({ id: agents.id, key: agents.key, name: agents.name, active: agents.active })
      .from(agents)
      .where(and(eq(agents.organizationId, organizationId), eq(agents.key, agentKey)));
    const [agent] = lock ? await query.for('update') : await query;
    if (!agent) throw notFound(AGENT_NOT_FOUND);
    return agent;
  }

  private async agentAssignment(owner: OwnerContext, agentKey: string): Promise<ModelAgentAssignmentResponse> {
    const facts = await this.organizationFacts(owner.organizationId);
    const agent = facts.agents.find((a) => a.key === agentKey);
    if (!agent) throw notFound(AGENT_NOT_FOUND);
    return this.agentState(facts, agent);
  }

  async history(owner: OwnerContext, agentKey: string, query: ModelAssignmentHistoryQuery): Promise<ListResponse<ModelAssignmentHistoryItem>> {
    const agent = await this.findAgent(this.db, owner.organizationId, agentKey);
    const now = this.clock.now();
    const where = and(eq(assignments.organizationId, owner.organizationId), eq(assignments.agentId, agent.id));
    const [rows, [total]] = await Promise.all([
      this.db.select().from(assignments).where(where).orderBy(desc(assignments.version)).limit(query.limit).offset(query.offset),
      this.db.select({ n: count() }).from(assignments).where(where),
    ]);
    const ids = rows.map((row) => row.id);
    const entryIds = [...new Set(rows.flatMap((row) => [row.primaryEntryId, ...(row.fallbackEntryId ? [row.fallbackEntryId] : [])]))];
    const [entryRows, overrideRows] = await Promise.all([
      entryIds.length === 0
        ? []
        : this.db.select().from(catalog).where(and(eq(catalog.organizationId, owner.organizationId), inArray(catalog.id, entryIds))),
      ids.length === 0
        ? []
        : this.db
            .select({ row: overrides, status: overrideStatusSql(now) })
            .from(overrides)
            .where(and(eq(overrides.organizationId, owner.organizationId), inArray(overrides.assignmentId, ids)))
            .orderBy(overrides.taskKey, overrides.createdAt),
    ]);
    const entries = new Map(entryRows.map((row) => [row.id, row]));
    return {
      items: rows.map((row) => ({
        ...this.versionResponse(row, entries),
        overrides: overrideRows
          .filter(({ row: o }) => o.assignmentId === row.id)
          .map(({ row: o, status }) => ({ ...overrideBrief({ ...o, status }), taskKey: o.taskKey, entryId: o.entryId })),
      })),
      total: total?.n ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  }

  private violationResponses(violations: AssignmentViolation[], entries: Map<string, ModelCatalogEntryRow>): ModelViolationResponse[] {
    return violations.map((v) => {
      const entry = entries.get(v.entryId);
      return {
        taskKey: v.taskKey as ModelTaskKeyValue,
        taskLabel: MODEL_TASKS[v.taskKey].label,
        dataClass: v.dataClass,
        entryId: v.entryId,
        entryKey: entry?.key ?? '',
        entryLabel: entry?.label ?? '',
        region: v.region,
        role: v.role,
      };
    });
  }

  private async checkedEntry(
    tx: Transaction,
    organizationId: string,
    id: string,
    field: 'primaryEntryId' | 'fallbackEntryId',
    agentKey: string,
  ): Promise<ModelCatalogEntryRow> {
    const [row] = await tx
      .select()
      .from(catalog)
      .where(and(eq(catalog.organizationId, organizationId), eq(catalog.id, id)))
      .for('share');
    if (!row) throw invalidReference(field, 'La voce del catalogo indicata non esiste.');
    if (!row.active) throw new DomainError('MODEL_INACTIVE', `La voce «${row.label}» è disattivata: riattivala o scegline un'altra.`, field);
    if (regionInfo(row.route, row.modelId, row.routeConfig).region === null) {
      throw new DomainError('MODEL_REGION_UNKNOWN', `La regione della voce «${row.label}» non si calcola: la voce non è utilizzabile.`, field);
    }
    const capabilities = capabilitiesOut(row.capabilities);
    const missing = tasksOfAgent(agentKey).filter((task) => task.needs.structuredOutput && !capabilities.structuredOutput);
    if (missing.length > 0) {
      throw new DomainError(
        'MODEL_CAPABILITY_MISSING',
        `La voce «${row.label}» non ha l'uscita strutturata che serve a: ${missing.map((task) => task.label).join(', ')}.`,
        field,
      );
    }
    return row;
  }

  /**
   * Nuova versione dell'assegnazione di un agente, con compare-and-set (riga dell'agente bloccata: fra scritture
   * concorrenti con la stessa versione ne passa una sola). Le violazioni della classe dei dati le calcola
   * `assignmentViolations`; senza `force` ⇒ 409 con l'elenco e nulla cambia; con `force` l'elenco confermato deve
   * coincidere (come insieme) con quello calcolato. Versione, forzature e audit nella stessa transazione; una forzatura
   * ancora valida della stessa terna si riusa invece di duplicarla.
   */
  async updateAssignment(owner: OwnerContext, agentKey: string, body: ModelAssignmentUpdateRequest): Promise<ModelAssignmentUpdateResponse> {
    const organizationId = owner.organizationId;
    const now = this.clock.now();
    const at = now.toISOString();
    const outcome = await this.db.transaction(async (tx) => {
      const agent = await this.findAgent(tx, organizationId, agentKey, true);
      const current = await currentModelAssignment(tx, organizationId, agent.id);
      const version = current?.version ?? 0;
      if (version !== body.expectedVersion) {
        throw new DomainError(
          'MODEL_ASSIGNMENT_VERSION_CONFLICT',
          `L'assegnazione di questo agente è alla versione ${version}, non ${body.expectedVersion}: rileggila prima di salvare.`,
          'expectedVersion',
        );
      }
      if (body.fallbackEntryId !== null && body.fallbackEntryId === body.primaryEntryId) {
        throw new DomainError('DATA_INVALID', 'La riserva deve essere diversa dalla principale.', 'fallbackEntryId');
      }
      const primary = await this.checkedEntry(tx, organizationId, body.primaryEntryId, 'primaryEntryId', agent.key);
      const fallback = body.fallbackEntryId ? await this.checkedEntry(tx, organizationId, body.fallbackEntryId, 'fallbackEntryId', agent.key) : null;
      const entries = new Map([primary, ...(fallback ? [fallback] : [])].map((row) => [row.id, row]));
      const violations = assignmentViolations(agent.key, entryRef(primary), fallback ? entryRef(fallback) : null);
      const responses = this.violationResponses(violations, entries);

      if (violations.length === 0 && body.force) {
        throw new DomainError('MODEL_FORCE_NOT_NEEDED', 'Non c\'è nulla da forzare: la classe dei dati ammette le voci scelte.', 'force');
      }
      if (violations.length > 0 && !body.force) {
        throw new DomainError(
          'MODEL_DATA_CLASS_VIOLATION',
          'La classe dei dati di alcuni compiti non ammette le voci scelte: per usarle serve la tua forzatura, con il motivo.',
          'force',
          undefined,
          undefined,
          { violations: responses },
        );
      }
      if (body.force) {
        const sig = (v: { taskKey: string; entryId: string; role: string }) => `${v.taskKey}|${v.entryId}|${v.role}`;
        const expected = new Set(violations.map(sig));
        const confirmed = new Set(body.force.violations.map(sig));
        const same = expected.size === confirmed.size && [...expected].every((s) => confirmed.has(s));
        if (!same) {
          throw new DomainError(
            'MODEL_FORCE_MISMATCH',
            'Le violazioni confermate non coincidono con quelle di adesso: rileggi l\'elenco e conferma quello.',
            'force.violations',
            undefined,
            undefined,
            { violations: responses },
          );
        }
      }

      const [created] = await tx
        .insert(assignments)
        .values({
          organizationId,
          agentId: agent.id,
          version: version + 1,
          primaryEntryId: primary.id,
          fallbackEntryId: fallback?.id ?? null,
          effort: body.effort,
          createdBy: owner.userId,
          createdAt: at,
        })
        .returning();
      if (!created) throw new Error('Assegnazione non scritta');

      const createdOverrides: string[] = [];
      const reusedOverrides: string[] = [];
      if (body.force) {
        const valid = await tx
          .select()
          .from(overrides)
          .where(and(eq(overrides.organizationId, organizationId), eq(overrides.agentId, agent.id), isNull(overrides.revokedAt)));
        const terne = [...new Map(violations.map((v) => [`${v.taskKey}|${v.entryId}`, v])).values()];
        for (const v of terne) {
          const reusable = valid
            .filter((o) => o.taskKey === v.taskKey && o.entryId === v.entryId && Date.parse(o.expiresAt) > now.getTime())
            .sort((a, b) => Date.parse(b.expiresAt) - Date.parse(a.expiresAt))[0];
          if (reusable) {
            reusedOverrides.push(reusable.id);
            continue;
          }
          const id = await this.insertOverride(tx, owner, {
            agentId: agent.id,
            agentKey: agent.key,
            taskKey: v.taskKey,
            entryId: v.entryId,
            assignmentId: created.id,
            reason: body.force.reason,
            now,
            renewedFrom: null,
          });
          createdOverrides.push(id);
        }
      }
      await this.audit(tx, owner, 'model_assignment_changed', {
        agentKey: agent.key,
        reason: body.force?.reason ?? null,
        details: {
          assignmentId: created.id,
          version: created.version,
          previousVersion: version,
          primaryEntryId: primary.id,
          fallbackEntryId: fallback?.id ?? null,
          effort: created.effort,
          createdOverrides,
          reusedOverrides,
        },
      });
      return { createdOverrides, reusedOverrides };
    });
    return { assignment: await this.agentAssignment(owner, agentKey), ...outcome };
  }

  private async insertOverride(
    tx: Executor,
    owner: OwnerContext,
    input: {
      agentId: string;
      agentKey: string;
      taskKey: string;
      entryId: string;
      assignmentId: string;
      reason: string;
      now: Date;
      renewedFrom: string | null;
    },
  ): Promise<string> {
    const [row] = await tx
      .insert(overrides)
      .values({
        organizationId: owner.organizationId,
        agentId: input.agentId,
        taskKey: input.taskKey,
        entryId: input.entryId,
        assignmentId: input.assignmentId,
        reason: input.reason,
        createdBy: owner.userId,
        createdAt: input.now.toISOString(),
        expiresAt: overrideExpiresAt(input.now).toISOString(),
      })
      .returning({ id: overrides.id, expiresAt: overrides.expiresAt });
    if (!row) throw new Error('Forzatura non scritta');
    await this.audit(tx, owner, 'model_override_created', {
      agentKey: input.agentKey,
      reason: input.reason,
      details: {
        overrideId: row.id,
        taskKey: input.taskKey,
        entryId: input.entryId,
        assignmentId: input.assignmentId,
        expiresAt: iso(row.expiresAt),
        renewedFrom: input.renewedFrom,
      },
    });
    return row.id;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Forzature
  // -------------------------------------------------------------------------------------------------------------

  private overrideQuery(now: Date) {
    return this.db
      .select({
        row: overrides,
        status: overrideStatusSql(now),
        agentKey: agents.key,
        agentName: agents.name,
        entry: catalog,
        assignmentVersion: assignments.version,
      })
      .from(overrides)
      .innerJoin(agents, and(eq(agents.organizationId, overrides.organizationId), eq(agents.id, overrides.agentId)))
      .innerJoin(catalog, and(eq(catalog.organizationId, overrides.organizationId), eq(catalog.id, overrides.entryId)))
      .innerJoin(assignments, and(eq(assignments.organizationId, overrides.organizationId), eq(assignments.id, overrides.assignmentId)));
  }

  /** Fatti per il rinnovo di un elenco di forzature: assegnazioni correnti, loro voci, forzature delle stesse terne. */
  private async renewalContext(organizationId: string): Promise<RenewalContext> {
    const [current, entryRows, siblings] = await Promise.all([
      this.currentAssignments(this.db, organizationId),
      this.db.select().from(catalog).where(eq(catalog.organizationId, organizationId)),
      this.db
        .select({ id: overrides.id, agentId: overrides.agentId, taskKey: overrides.taskKey, entryId: overrides.entryId, expiresAt: overrides.expiresAt, revokedAt: overrides.revokedAt })
        .from(overrides)
        .where(and(eq(overrides.organizationId, organizationId), isNull(overrides.revokedAt))),
    ]);
    return { current, entries: new Map(entryRows.map((row) => [row.id, row])), siblings };
  }

  private renewal(
    context: RenewalContext,
    row: ModelOverrideRow,
    agentKey: string,
    now: Date,
  ) {
    const assignment = context.current.get(row.agentId);
    const primary = assignment ? context.entries.get(assignment.primaryEntryId) : undefined;
    const fallback = assignment?.fallbackEntryId ? context.entries.get(assignment.fallbackEntryId) : undefined;
    return renewalBlock({
      override: { id: row.id, taskKey: row.taskKey, entryId: row.entryId, expiresAt: new Date(row.expiresAt), revokedAt: row.revokedAt === null ? null : new Date(row.revokedAt) },
      agentKey,
      current: primary ? { primary: entryRef(primary), fallback: fallback ? entryRef(fallback) : null } : null,
      siblings: context.siblings
        .filter((o) => o.agentId === row.agentId && o.taskKey === row.taskKey && o.entryId === row.entryId)
        .map((o) => ({ id: o.id, expiresAt: new Date(o.expiresAt), revokedAt: o.revokedAt === null ? null : new Date(o.revokedAt) })),
      now,
    });
  }

  private overrideResponse(
    item: OverrideItem,
    context: RenewalContext,
    now: Date,
  ): ModelOverrideResponse {
    const { row } = item;
    const task = findModelTask(row.taskKey);
    const blockedBy = this.renewal(context, row, item.agentKey, now);
    return {
      id: row.id,
      agentKey: item.agentKey,
      agentName: item.agentName,
      taskKey: row.taskKey,
      taskLabel: task?.label ?? null,
      dataClass: (task?.dataClass ?? null) as ModelDataClass | null,
      entry: entryBrief(item.entry),
      assignmentId: row.assignmentId,
      assignmentVersion: item.assignmentVersion,
      reason: row.reason,
      createdBy: row.createdBy,
      createdAt: iso(row.createdAt),
      expiresAt: iso(row.expiresAt),
      revokedAt: isoOrNull(row.revokedAt),
      revokedBy: row.revokedBy,
      revokeNote: row.revokeNote,
      status: item.status,
      renewal: { allowed: blockedBy === null, blockedBy },
    };
  }

  async listOverrides(owner: OwnerContext, query: ModelOverrideListQuery): Promise<ListResponse<ModelOverrideResponse>> {
    const now = this.clock.now();
    const where = and(
      eq(overrides.organizationId, owner.organizationId),
      query.status ? sql`${overrideStatusSql(now)} = ${query.status}` : undefined,
      query.agentKey ? eq(agents.key, query.agentKey) : undefined,
    );
    const [rows, [total], context] = await Promise.all([
      this.overrideQuery(now).where(where).orderBy(desc(overrides.createdAt), desc(overrides.id)).limit(query.limit).offset(query.offset),
      this.db
        .select({ n: count() })
        .from(overrides)
        .innerJoin(agents, and(eq(agents.organizationId, overrides.organizationId), eq(agents.id, overrides.agentId)))
        .where(where),
      this.renewalContext(owner.organizationId),
    ]);
    return { items: rows.map((item) => this.overrideResponse(item, context, now)), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  async getOverride(owner: OwnerContext, id: string): Promise<ModelOverrideResponse> {
    if (!isUuid(id)) throw notFound(OVERRIDE_NOT_FOUND);
    const now = this.clock.now();
    const [[item], context] = await Promise.all([
      this.overrideQuery(now).where(and(eq(overrides.organizationId, owner.organizationId), eq(overrides.id, id))),
      this.renewalContext(owner.organizationId),
    ]);
    if (!item) throw notFound(OVERRIDE_NOT_FOUND);
    return this.overrideResponse(item, context, now);
  }

  private async lockedOverride(tx: Executor, organizationId: string, id: string): Promise<ModelOverrideRow> {
    if (!isUuid(id)) throw notFound(OVERRIDE_NOT_FOUND);
    const [row] = await tx
      .select()
      .from(overrides)
      .where(and(eq(overrides.organizationId, organizationId), eq(overrides.id, id)))
      .for('update');
    if (!row) throw notFound(OVERRIDE_NOT_FOUND);
    return row;
  }

  /** Revoca una volta sola (restrizione): ammessa anche dopo la scadenza, come nel database. */
  async revokeOverride(owner: OwnerContext, id: string, note: string | null): Promise<ModelOverrideResponse> {
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      const row = await this.lockedOverride(tx, owner.organizationId, id);
      if (row.revokedAt !== null) throw new DomainError('MODEL_OVERRIDE_ALREADY_REVOKED', 'La forzatura è già revocata.');
      const revokedAt = new Date(Math.max(now.getTime(), Date.parse(row.createdAt))).toISOString();
      await tx
        .update(overrides)
        .set({ revokedAt, revokedBy: owner.userId, revokeNote: note })
        .where(and(eq(overrides.organizationId, owner.organizationId), eq(overrides.id, row.id), isNull(overrides.revokedAt)));
      const [agent] = await tx.select({ key: agents.key }).from(agents).where(and(eq(agents.organizationId, owner.organizationId), eq(agents.id, row.agentId)));
      await this.audit(tx, owner, 'model_override_revoked', {
        agentKey: agent?.key ?? null,
        reason: note,
        details: { overrideId: row.id, taskKey: row.taskKey, entryId: row.entryId, assignmentId: row.assignmentId },
      });
    });
    return this.getOverride(owner, id);
  }

  /**
   * Rinnovo: una forzatura nuova di 30 giorni con il motivo nuovo, legata all'assegnazione corrente. Ammesso se la
   * forzatura è scaduta, o attiva negli ultimi giorni prima della scadenza, l'assegnazione corrente usa ancora quella voce
   * e la classe dei dati la vieta ancora (`renewalBlock`); altrimenti 409 con `blockedBy`. La riga dell'agente è bloccata
   * come nel `PUT` delle assegnazioni: rinnovi concorrenti ⇒ uno solo.
   */
  async renewOverride(owner: OwnerContext, id: string, reason: string): Promise<ModelOverrideResponse> {
    const organizationId = owner.organizationId;
    const now = this.clock.now();
    const newId = await this.db.transaction(async (tx) => {
      if (!isUuid(id)) throw notFound(OVERRIDE_NOT_FOUND);
      const [found] = await tx
        .select({ agentId: overrides.agentId })
        .from(overrides)
        .where(and(eq(overrides.organizationId, organizationId), eq(overrides.id, id)));
      if (!found) throw notFound(OVERRIDE_NOT_FOUND);
      const [agent] = await tx
        .select({ id: agents.id, key: agents.key })
        .from(agents)
        .where(and(eq(agents.organizationId, organizationId), eq(agents.id, found.agentId)))
        .for('update');
      if (!agent) throw notFound(OVERRIDE_NOT_FOUND);
      const row = await this.lockedOverride(tx, organizationId, id);
      const current = await currentModelAssignment(tx, organizationId, agent.id);
      const entryIds = current ? [current.primaryEntryId, ...(current.fallbackEntryId ? [current.fallbackEntryId] : [])] : [];
      const entryRows = entryIds.length === 0 ? [] : await tx.select().from(catalog).where(and(eq(catalog.organizationId, organizationId), inArray(catalog.id, entryIds)));
      const siblings = await tx
        .select({ id: overrides.id, agentId: overrides.agentId, taskKey: overrides.taskKey, entryId: overrides.entryId, expiresAt: overrides.expiresAt, revokedAt: overrides.revokedAt })
        .from(overrides)
        .where(and(eq(overrides.organizationId, organizationId), eq(overrides.agentId, agent.id), eq(overrides.taskKey, row.taskKey), eq(overrides.entryId, row.entryId)));
      const blockedBy = this.renewal(
        { current: new Map(current ? [[agent.id, current]] : []), entries: new Map(entryRows.map((e) => [e.id, e])), siblings },
        row,
        agent.key,
        now,
      );
      if (blockedBy) {
        throw new DomainError('MODEL_OVERRIDE_NOT_RENEWABLE', RENEW_BLOCK_TEXT[blockedBy], undefined, undefined, undefined, { blockedBy });
      }
      return this.insertOverride(tx, owner, {
        agentId: agent.id,
        agentKey: agent.key,
        taskKey: row.taskKey,
        entryId: row.entryId,
        assignmentId: (current as ModelAssignmentRow).id,
        reason,
        now,
        renewedFrom: row.id,
      });
    });
    return this.getOverride(owner, newId);
  }

  // -------------------------------------------------------------------------------------------------------------
  // Registro delle chiamate e strade configurate
  // -------------------------------------------------------------------------------------------------------------

  /**
   * A chi appartiene la chiamata (migrazione 0067): il rapporto (il compito è quello della chiamata, uguale per il
   * guardiano del database), la riga del confronto con il suo confronto, o nessuno.
   */
  private static attributionOf(row: typeof calls.$inferSelect, comparisonId: string | null): ModelCallAttribution {
    if (row.agentReportId !== null) return { kind: 'report', reportId: row.agentReportId, taskKey: row.taskKey };
    if (row.comparisonItemId !== null && comparisonId !== null) {
      return { kind: 'comparison', comparisonId, itemId: row.comparisonItemId };
    }
    return { kind: 'none' };
  }

  private callResponse(
    row: typeof calls.$inferSelect,
    entry: { id: string; key: string; label: string } | null,
    comparisonId: string | null,
  ): ModelCallResponse {
    return {
      id: row.id,
      agentKey: row.agentKey,
      taskKey: row.taskKey,
      dataClass: row.dataClass as ModelDataClass | null,
      assignmentId: row.assignmentId,
      entry,
      route: row.route as ModelRouteValue | null,
      modelId: row.modelId,
      region: row.region as ModelDataRegion | null,
      overrideId: row.overrideId,
      forced: row.overrideId !== null,
      attempt: row.attempt === 1 || row.attempt === 2 ? row.attempt : null,
      status: row.status as ModelCallStatus,
      denyCode: row.denyCode,
      errorCode: row.errorCode,
      refusalCategory: row.refusalCategory,
      usage:
        row.inputTokens === null
          ? null
          : {
              inputTokens: row.inputTokens,
              outputTokens: row.outputTokens ?? 0,
              cacheReadTokens: row.cacheReadTokens ?? 0,
              cacheWriteTokens: row.cacheWriteTokens ?? 0,
            },
      estimatedCost: row.estimatedCost,
      currency: row.currency as ModelPriceCurrencyValue | null,
      budgetVersionId: row.budgetVersionId,
      reservedEur: row.reservedEur,
      costEur: row.costEur,
      startedAt: iso(row.startedAt),
      finishedAt: isoOrNull(row.finishedAt),
      durationMs: row.durationMs,
      attribution: ModelsService.attributionOf(row, comparisonId),
    };
  }

  private callQuery() {
    return this.db
      .select({
        row: calls,
        entryId: catalog.id,
        entryKey: catalog.key,
        entryLabel: catalog.label,
        comparisonId: comparisonItems.comparisonId,
      })
      .from(calls)
      .leftJoin(catalog, and(eq(catalog.organizationId, calls.organizationId), eq(catalog.id, calls.entryId)))
      .leftJoin(
        comparisonItems,
        and(eq(comparisonItems.organizationId, calls.organizationId), eq(comparisonItems.id, calls.comparisonItemId)),
      );
  }

  private toCall(item: {
    row: typeof calls.$inferSelect;
    entryId: string | null;
    entryKey: string | null;
    entryLabel: string | null;
    comparisonId: string | null;
  }): ModelCallResponse {
    return this.callResponse(
      item.row,
      item.entryId !== null ? { id: item.entryId, key: item.entryKey ?? '', label: item.entryLabel ?? '' } : null,
      item.comparisonId,
    );
  }

  async listCalls(owner: OwnerContext, query: ModelCallListQuery): Promise<ListResponse<ModelCallResponse>> {
    const where = and(
      eq(calls.organizationId, owner.organizationId),
      query.agentKey ? eq(calls.agentKey, query.agentKey) : undefined,
      query.taskKey ? eq(calls.taskKey, query.taskKey) : undefined,
      query.status === 'interrupted'
        ? and(eq(calls.status, 'failed'), eq(calls.errorCode, MODEL_CALL_INTERRUPTED_ERROR_CODE))
        : query.status === 'failed'
          ? and(eq(calls.status, 'failed'), or(isNull(calls.errorCode), ne(calls.errorCode, MODEL_CALL_INTERRUPTED_ERROR_CODE)))
          : query.status
            ? eq(calls.status, query.status)
            : undefined,
      query.forced === undefined ? undefined : query.forced ? isNotNull(calls.overrideId) : isNull(calls.overrideId),
      query.attribution === 'report'
        ? isNotNull(calls.agentReportId)
        : query.attribution === 'comparison'
          ? isNotNull(calls.comparisonItemId)
          : query.attribution === 'none'
            ? and(isNull(calls.agentReportId), isNull(calls.comparisonItemId))
            : undefined,
    );
    const [rows, [total]] = await Promise.all([
      this.callQuery().where(where).orderBy(desc(calls.startedAt), desc(calls.id)).limit(query.limit).offset(query.offset),
      this.db.select({ n: count() }).from(calls).where(where),
    ]);
    return { items: rows.map((item) => this.toCall(item)), total: total?.n ?? 0, limit: query.limit, offset: query.offset };
  }

  async getCall(owner: OwnerContext, id: string): Promise<ModelCallResponse> {
    if (!isUuid(id)) throw notFound(CALL_NOT_FOUND);
    const [item] = await this.callQuery().where(and(eq(calls.organizationId, owner.organizationId), eq(calls.id, id)));
    if (!item) throw notFound(CALL_NOT_FOUND);
    return this.toCall(item);
  }

  async connection(owner: OwnerContext): Promise<ModelConnectionResponse> {
    const [routes, emergencyStopActive] = await Promise.all([
      this.routeStatus(this.db, owner.organizationId),
      this.emergencyStopActive(this.db, owner.organizationId),
    ]);
    return { emergencyStopActive, routes };
  }
}
