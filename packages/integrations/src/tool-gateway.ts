import { canonicalJson, findOperation, type JsonObject, type JsonValue } from '@iconweave/core';
import { and, type Database, eq, lte, schema, sql } from '@iconweave/database';
import { type ActionRequest, type ApprovalStatus, evaluate, type GovernorDecision } from '@iconweave/governor';
import {
  approvalAudit,
  type ApprovalRow,
  consumeApproval,
  loadApproval,
  type LoadedApproval,
  requestApproval,
  toApprovalSnapshot,
} from './approvals.js';
import { GovernanceError } from './errors.js';
import { type AuditInsert, type Executor, isUuid, loadContext, lockGovernance, type Transaction, writeAudit } from './store.js';
import { ProviderError, type ProviderRequest, type ProviderSuccess, type ToolProvider, type VerificationResult } from './tool-provider.js';

const { externalActionLedger: ledger } = schema;

export type LedgerRow = typeof ledger.$inferSelect;
export type LedgerStatus = 'PENDING' | 'EXECUTING' | 'COMPLETED' | 'FAILED' | 'UNKNOWN' | 'RECONCILING' | 'CANCELLED';

export interface Clock {
  now(): Date;
}

export interface ToolGatewayOptions {
  db: Database;
  providers: readonly ToolProvider[];
  /** Identità di questo esecutore (worker): finisce nel lease. */
  executorId: string;
  clock?: Clock;
  /** Durata del lease di un'esecuzione. Deve superare il timeout della chiamata. Predefinito 120 s. */
  leaseMs?: number;
  /** Tempo massimo di una chiamata al fornitore: oltre, l'esito è incerto (UNKNOWN). Predefinito 30 s. */
  timeoutMs?: number;
  /**
   * Condizioni del dominio da ricontrollare prima di un effetto, per tipo di operazione (per esempio: il destinatario
   * di un'email è ancora in anagrafica). Si valutano nella transazione della prenotazione, prima del consumo del
   * consenso, e di nuovo nel reclamo, subito prima della chiamata. Non sostituiscono il Governor: girano solo dopo un
   * ALLOW e possono solo fermare l'azione.
   */
  preconditions?: Readonly<Record<string, Precondition>>;
}

export interface PreconditionInput {
  organizationId: string;
  operationType: string;
  logicalActionId: string;
  payload: JsonObject;
  /** Consenso collegato all'azione, se c'è. */
  approvalId: string | null;
}

/** `ok: false`: l'azione non parte; `code` è un codice stabile, `reason` lo spiega in parole. */
export type PreconditionResult = { ok: true } | { ok: false; code: string; reason: string };

export type Precondition = (tx: Transaction, input: PreconditionInput) => Promise<PreconditionResult>;

/** Esito di `ToolGateway.execute`. Nessun esito porta a un nuovo tentativo automatico di un effetto. */
export type GatewayResult =
  /** Il Governor ha negato: audit scritto, nessuna chiamata. */
  | { status: 'DENIED'; decision: GovernorDecision }
  /**
   * Consentita dal Governor ma fermata da una condizione del dominio (`preconditions`) prima della prenotazione:
   * nessuna riga di ledger, consenso non consumato, esito nell'audit (`PRECONDITION_FAILED` con codice e motivo).
   */
  | { status: 'BLOCKED'; decision: GovernorDecision; code: string; reason: string }
  /**
   * L2: serve il consenso del proprietario. Audit scritto, richiesta di consenso creata (`created`) o ritrovata per la
   * stessa azione logica con lo stesso contenuto, nel suo stato attuale; nessuna riga di ledger, nessuna chiamata.
   */
  | { status: 'APPROVAL_REQUIRED'; decision: GovernorDecision; approvalId: string; approvalStatus: ApprovalStatus; created: boolean }
  /**
   * L2: l'azione logica ha già una richiesta di consenso con un contenuto diverso (o è già nel ledger): nessuna richiesta
   * nuova, nessun aggiornamento. Per chiedere di nuovo serve una nuova azione logica.
   */
  | { status: 'APPROVAL_CONFLICT'; decision: GovernorDecision; approvalId: string | null; ledgerId: string | null }
  /** Lettura eseguita (le letture non passano dal ledger). */
  | { status: 'READ_COMPLETED'; decision: GovernorDecision; result: JsonValue; costCents: number }
  /**
   * Lettura non riuscita. `errorCode` e `retryAfterSeconds` vengono dal fornitore (`ProviderError`), così chi legge
   * può rispettare l'attesa chiesta dal servizio con una nuova azione valutata; null per gli altri errori.
   */
  | {
      status: 'READ_FAILED';
      decision: GovernorDecision;
      error: string;
      errorCode: string | null;
      retryAfterSeconds: number | null;
    }
  /**
   * Effetto confermato. `replayed`: risultato già registrato, fornitore non richiamato. `manuallyReconciled`: l'esito
   * l'ha dichiarato il proprietario (riconciliazione manuale): nessun risultato del fornitore (`result` null), il
   * riferimento dell'effetto è `remoteOperationId`.
   */
  | {
      status: 'COMPLETED';
      decision: GovernorDecision;
      ledgerId: string;
      result: JsonValue;
      remoteOperationId: string | null;
      costCents: number | null;
      replayed: boolean;
      manuallyReconciled: boolean;
    }
  /**
   * Errore certo: l'effetto non è avvenuto. Nessun nuovo tentativo automatico della stessa azione logica.
   * `errorCode` e `retryAfterSeconds` vengono dal fornitore (`ProviderError`), come per le letture: chi scrive può
   * distinguere un conflitto o un limite di utilizzo e, se vuole, preparare una nuova azione logica dopo l'attesa
   * (nuovamente valutata dal Governor). Su una riconsegna il codice si rilegge da `last_error`, l'attesa no (null).
   */
  | {
      status: 'FAILED';
      decision: GovernorDecision;
      ledgerId: string;
      error: string;
      errorCode: string | null;
      retryAfterSeconds: number | null;
      replayed: boolean;
    }
  /** Esito incerto (UNKNOWN o RECONCILING): bloccato finché la riconciliazione non porta una prova. */
  | { status: 'UNKNOWN'; decision: GovernorDecision; ledgerId: string; error: string | null; replayed: boolean }
  /** Un altro esecutore ha l'azione in mano (lease valido). */
  | { status: 'IN_PROGRESS'; decision: GovernorDecision; ledgerId: string }
  /** Annullata prima dell'effetto (per esempio arresto di emergenza o policy cambiata tra prenotazione e reclamo). */
  | { status: 'CANCELLED'; decision: GovernorDecision; ledgerId: string; reason: string | null }
  /** Stessa azione logica con payload (o operazione) diverso: nessun secondo effetto. */
  | { status: 'CONFLICT'; decision: GovernorDecision; ledgerId: string };

/**
 * Esito di una verifica presso il fornitore, registrato nella prova (`verification`): `found` (effetto confermato),
 * `absent` (mancata esecuzione verificata), `inconclusive` (la verifica non ha concluso), `unsupported` (nessun
 * fornitore registrato per l'operazione, o fornitore senza verifica). Solo i primi due sono prove.
 */
export type VerificationOutcome = 'found' | 'absent' | 'inconclusive' | 'unsupported';

export type ReconcileResult =
  /** COMPLETED con `found`, FAILED con `absent`, UNKNOWN con `inconclusive`: la prova è nella riga e nell'audit. */
  | { status: 'COMPLETED' | 'FAILED' | 'UNKNOWN'; ledgerId: string; evidence: JsonObject }
  /**
   * Il fornitore non sa verificare: resta UNKNOWN, con la prova «non verificabile» nella riga e nell'audit. Da qui il
   * proprietario può chiudere a mano (`closeManually`).
   */
  | { status: 'VERIFICATION_UNSUPPORTED'; ledgerId: string; evidence: JsonObject }
  /** L'azione non è in UNKNOWN (già chiarita, o un altro la sta riconciliando). */
  | { status: 'NOT_RECONCILABLE'; ledgerId: string; current: LedgerStatus };

class ProviderTimeoutError extends Error {
  constructor(ms: number) {
    super(`Nessuna risposta del fornitore entro ${ms} ms`);
    this.name = 'ProviderTimeoutError';
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new ProviderTimeoutError(ms)), ms);
    timer.unref?.();
  });
  // La chiamata può finire dopo il timeout: il suo esito non conta più, l'azione è già incerta.
  promise.catch(() => undefined);
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Codice del fornitore registrato in testa a `last_error` (`CODICE: messaggio`), per le riconsegne. */
const storedErrorCode = (lastError: string | null): string | null => /^([A-Z][A-Z0-9_]{0,59}): /.exec(lastError ?? '')?.[1] ?? null;

const describe = (error: unknown) =>
  error instanceof ProviderError
    ? `${error.code}: ${error.message}`
    : error instanceof Error
      ? `${error.name}: ${error.message}`
      : 'Errore sconosciuto';

/** La risposta del fornitore deve essere rappresentabile: altrimenti l'esito resta incerto. */
function checkSuccess(response: ProviderSuccess): ProviderSuccess {
  canonicalJson(response.result);
  if (!Number.isSafeInteger(response.costCents) || response.costCents < 0) throw new Error('Costo non valido');
  if (response.remoteOperationId !== null && typeof response.remoteOperationId !== 'string') {
    throw new Error('Riferimento remoto non valido');
  }
  return response;
}

const textOrNull = (value: unknown, max = 200) => (typeof value === 'string' ? value.slice(0, max) : null);

/**
 * Tool Gateway: l'unico punto da cui partono le azioni esterne e l'unico che chiama i fornitori.
 *
 * `execute`: Governor con la policy riletta dal database → audit → (effetto) prenotazione nel ledger → reclamo
 * atomico con lease e nuova valutazione → chiamata al fornitore, senza transazioni aperte → esito, costo e audit.
 * Errore certo ⇒ FAILED; timeout, eccezione, risposta non valida, lease scaduto ⇒ UNKNOWN, senza nuovo tentativo.
 */
export class ToolGateway {
  private readonly db: Database;
  private readonly providers = new Map<string, ToolProvider>();
  private readonly clock: Clock;
  private readonly executorId: string;
  private readonly leaseMs: number;
  private readonly timeoutMs: number;
  private readonly preconditions: Readonly<Record<string, Precondition>>;

  constructor(options: ToolGatewayOptions) {
    this.db = options.db;
    this.clock = options.clock ?? { now: () => new Date() };
    this.executorId = options.executorId;
    this.leaseMs = options.leaseMs ?? 120_000;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.preconditions = options.preconditions ?? {};
    for (const type of Object.keys(this.preconditions)) {
      if (!findOperation(type)) throw new GovernanceError('CONFIG_INVALID', `Condizione per un'operazione non registrata: ${type}.`);
    }
    if (options.executorId.trim() === '') throw new GovernanceError('CONFIG_INVALID', "Manca l'identità dell'esecutore.");
    if (!(this.timeoutMs > 0 && this.timeoutMs < this.leaseMs)) {
      throw new GovernanceError('CONFIG_INVALID', 'Il timeout della chiamata deve essere positivo e minore del lease.');
    }
    for (const provider of options.providers) {
      for (const type of provider.operations) {
        const operation = findOperation(type);
        if (!operation || operation.provider !== provider.name) {
          throw new GovernanceError(
            'PROVIDER_INVALID',
            `Il fornitore ${provider.name} dichiara un'operazione non sua o non registrata: ${type}.`,
          );
        }
        if (this.providers.has(type)) {
          throw new GovernanceError('PROVIDER_INVALID', `Due fornitori per la stessa operazione: ${type}.`);
        }
        this.providers.set(type, provider);
      }
    }
  }

  /**
   * Esegue un'azione proposta da un agente nell'azienda indicata dal contesto (non dall'agente).
   * Ogni chiamata è valutata e registrata, anche le riconsegne.
   */
  async execute(organizationId: string, action: unknown): Promise<GatewayResult> {
    if (!isUuid(organizationId)) throw new GovernanceError('ORGANIZATION_INVALID', 'Azienda non valida.');
    const agentKey = (action as { agentKey?: unknown } | null)?.agentKey;
    const now = this.clock.now();

    const approvalField = (action as { approvalId?: unknown } | null)?.approvalId;
    const logicalField = (action as { logicalActionId?: unknown } | null)?.logicalActionId;

    const first = await this.db.transaction(async (tx) => {
      await lockGovernance(tx, organizationId, 'shared');
      const context = await loadContext(tx, organizationId, agentKey);
      // Consenso indicato: bloccato prima di leggere il ledger, così decisioni, revoche, scadenze e consumi concorrenti
      // dello stesso consenso vanno in fila e ciascuno vede l'esito dell'altro.
      const approval =
        typeof approvalField === 'string' ? await loadApproval(tx, organizationId, approvalField, { lock: true }) : null;
      const existing = approval && typeof logicalField === 'string' ? await this.findRow(tx, organizationId, logicalField) : null;
      const decision = evaluate({
        action,
        organizationId,
        ...context,
        now,
        approval: approval ? toApprovalSnapshot(approval) : null,
        ledgerId: existing?.id ?? null,
      });
      const approvalId = approval?.row.id ?? null;
      const provider = decision.operationType ? this.providers.get(decision.operationType) : undefined;
      if (decision.outcome === 'REQUIRE_APPROVAL' && context.agent) {
        return { decision, row: null, provider, approval: await this.requestConsent(tx, organizationId, action, decision, context.agent.id, now) };
      }
      if (decision.outcome !== 'ALLOW' || decision.effect !== 'effect' || !provider || !context.agent) {
        await writeAudit(tx, this.decisionAudit(organizationId, action, decision, null, approvalId));
        if (decision.outcome === 'ALLOW' && decision.effect === 'effect' && !provider) {
          // Nessun fornitore: nessuna prenotazione e, per un'azione approvata, nessun consumo. L'esito resta nell'audit.
          await writeAudit(tx, this.resultAudit(organizationId, action, decision, null, 'PROVIDER_NOT_REGISTERED', {}, approvalId));
        }
        return { decision, row: null, provider, approval: null };
      }
      const request = action as { logicalActionId: string; payload: JsonObject; taskId?: string | null };
      const key = decision.idempotencyKey;
      if (!key || !decision.payloadHash || !decision.level || !decision.provider) {
        throw new Error('Decisione ALLOW senza chiave, hash o livello');
      }
      // Riconsegna di un'azione già prenotata: decide la riga, non la condizione.
      const already = existing ?? (approval ? null : await this.findRow(tx, organizationId, request.logicalActionId));
      if (!already) {
        const blocked = await this.checkPrecondition(tx, organizationId, decision.operationType as string, request, approvalId);
        if (blocked) {
          await writeAudit(tx, this.decisionAudit(organizationId, action, decision, null, approvalId));
          await writeAudit(
            tx,
            this.resultAudit(organizationId, action, decision, null, 'PRECONDITION_FAILED', { code: blocked.code, reason: blocked.reason }, approvalId),
          );
          return { decision, row: null, provider, approval: null, blocked };
        }
      }
      if (approval) {
        const row = existing ?? (await this.reserveWithApproval(tx, organizationId, request, decision, context.agent.id, approval, now));
        await writeAudit(tx, this.decisionAudit(organizationId, action, decision, row.id, approvalId));
        return { decision, row, provider, approval: null };
      }
      // Prenotazione: INSERT protetto dai vincoli di unicità (chiave e azione logica). Chi perde trova la riga.
      const [inserted] = await tx
        .insert(ledger)
        .values({
          organizationId,
          logicalActionId: request.logicalActionId,
          idempotencyKey: key,
          operationType: decision.operationType as string,
          provider: decision.provider,
          agentId: context.agent.id,
          taskId: request.taskId ?? null,
          payload: request.payload,
          payloadHash: decision.payloadHash,
          riskLevel: decision.level,
          policyVersion: decision.policyVersion,
        })
        .onConflictDoNothing()
        .returning();
      const row =
        inserted ??
        (await this.findRow(tx, organizationId, request.logicalActionId)) ??
        (
          await tx
            .select()
            .from(ledger)
            .where(and(eq(ledger.organizationId, organizationId), eq(ledger.idempotencyKey, key)))
            .limit(1)
        )[0];
      if (!row) throw new Error('Prenotazione non riuscita e riga esistente non trovata');
      await writeAudit(tx, this.decisionAudit(organizationId, action, decision, row.id, null));
      return { decision, row, provider, approval: null };
    });

    const { decision, row, provider } = first;
    if (decision.outcome === 'DENY') return { status: 'DENIED', decision };
    if ('blocked' in first && first.blocked) {
      return { status: 'BLOCKED', decision, code: first.blocked.code, reason: first.blocked.reason };
    }
    if (decision.outcome === 'REQUIRE_APPROVAL') {
      const consent = first.approval;
      if (!consent) throw new Error('REQUIRE_APPROVAL senza esito della richiesta di consenso');
      if (consent.kind === 'conflict') {
        return { status: 'APPROVAL_CONFLICT', decision, approvalId: consent.row?.id ?? null, ledgerId: consent.ledgerId };
      }
      return {
        status: 'APPROVAL_REQUIRED',
        decision,
        approvalId: consent.row.id,
        approvalStatus: consent.row.status as ApprovalStatus,
        created: consent.kind === 'created',
      };
    }
    if (!provider) {
      throw new GovernanceError('PROVIDER_NOT_REGISTERED', `Nessun fornitore per ${decision.operationType}.`);
    }
    if (decision.effect === 'read') return this.read(organizationId, action, decision, provider);
    if (!row) throw new Error('Effetto consentito senza riga di ledger');
    return this.drive(organizationId, action, decision, row, provider);
  }

  private async findRow(tx: Executor, organizationId: string, logicalActionId: string): Promise<LedgerRow | null> {
    const [row] = await tx
      .select()
      .from(ledger)
      .where(and(eq(ledger.organizationId, organizationId), eq(ledger.logicalActionId, logicalActionId)))
      .limit(1);
    return row ?? null;
  }

  /** Condizione del dominio per l'operazione, se registrata: null se l'azione può proseguire. */
  private async checkPrecondition(
    tx: Transaction,
    organizationId: string,
    operationType: string,
    request: { logicalActionId: string; payload: JsonObject },
    approvalId: string | null,
  ): Promise<{ code: string; reason: string } | null> {
    const precondition = this.preconditions[operationType];
    if (!precondition) return null;
    const outcome = await precondition(tx, {
      organizationId,
      operationType,
      logicalActionId: request.logicalActionId,
      payload: request.payload,
      approvalId,
    });
    return outcome.ok ? null : { code: outcome.code.slice(0, 60), reason: outcome.reason.slice(0, 500) };
  }

  /**
   * REQUIRE_APPROVAL: crea o ritrova la richiesta di consenso nella stessa transazione dell'audit della decisione.
   * Un'azione negata non arriva qui: la richiesta nasce solo quando il Governor chiede il consenso.
   */
  private async requestConsent(
    tx: Transaction,
    organizationId: string,
    action: unknown,
    decision: GovernorDecision,
    agentId: string,
    now: Date,
  ) {
    return requestConsentWithAudit(tx, organizationId, action, decision, agentId, now);
  }

  /**
   * Azione approvata, prima prenotazione: riga di ledger con il consenso e consumo del consenso nella stessa
   * transazione (il consenso è bloccato dal chiamante). Se l'azione logica ha già una riga, il consenso non si consuma.
   */
  private async reserveWithApproval(
    tx: Transaction,
    organizationId: string,
    request: { logicalActionId: string; payload: JsonObject; taskId?: string | null },
    decision: GovernorDecision,
    agentId: string,
    approval: LoadedApproval,
    now: Date,
  ): Promise<LedgerRow> {
    const [inserted] = await tx
      .insert(ledger)
      .values({
        organizationId,
        logicalActionId: request.logicalActionId,
        idempotencyKey: decision.idempotencyKey as string,
        operationType: decision.operationType as string,
        provider: decision.provider as string,
        agentId,
        taskId: request.taskId ?? null,
        payload: request.payload,
        payloadHash: decision.payloadHash as string,
        riskLevel: decision.level as string,
        policyVersion: decision.policyVersion,
        approvalId: approval.row.id,
      })
      .onConflictDoNothing()
      .returning();
    if (!inserted) {
      const row = await this.findRow(tx, organizationId, request.logicalActionId);
      if (!row) throw new Error('Prenotazione con consenso non riuscita e riga esistente non trovata');
      return row;
    }
    await consumeApproval(tx, approval.row, inserted.id, now);
    return inserted;
  }

  /** Lettura: nessun ledger. L'esito si registra nell'audit. */
  private async read(
    organizationId: string,
    action: unknown,
    decision: GovernorDecision,
    provider: ToolProvider,
  ): Promise<GatewayResult> {
    const request: ProviderRequest = {
      organizationId,
      operationType: decision.operationType as string,
      payload: (action as { payload: JsonObject }).payload,
      idempotencyKey: null,
      ledgerId: null,
    };
    try {
      const response = checkSuccess(await withTimeout(provider.execute(request), this.timeoutMs));
      await writeAudit(this.db, this.resultAudit(organizationId, action, decision, null, 'READ_COMPLETED', { costCents: response.costCents }));
      return { status: 'READ_COMPLETED', decision, result: response.result, costCents: response.costCents };
    } catch (error) {
      if (error instanceof GovernanceError) throw error;
      const message = describe(error);
      const errorCode = error instanceof ProviderError ? error.code : null;
      const retryAfterSeconds = error instanceof ProviderError ? error.retryAfterSeconds : null;
      await writeAudit(
        this.db,
        this.resultAudit(organizationId, action, decision, null, 'READ_FAILED', { error: message, errorCode, retryAfterSeconds }),
      );
      return { status: 'READ_FAILED', decision, error: message, errorCode, retryAfterSeconds };
    }
  }

  /** Porta avanti un'azione con effetto a partire dalla sua riga di ledger. */
  private async drive(
    organizationId: string,
    action: unknown,
    decision: GovernorDecision,
    initial: LedgerRow,
    provider: ToolProvider,
  ): Promise<GatewayResult> {
    let row = initial;
    // Stessa azione logica, payload o operazione diversi: conflitto, mai un secondo effetto.
    if (row.idempotencyKey !== decision.idempotencyKey) {
      await writeAudit(this.db, this.resultAudit(organizationId, action, decision, row.id, 'CONFLICT', {}, row.approvalId));
      return { status: 'CONFLICT', decision, ledgerId: row.id };
    }
    for (let round = 0; round < 3; round++) {
      switch (row.status as LedgerStatus) {
        case 'COMPLETED':
          return this.completed(decision, row, true);
        case 'FAILED':
          return {
            status: 'FAILED',
            decision,
            ledgerId: row.id,
            error: row.lastError ?? '',
            errorCode: storedErrorCode(row.lastError),
            retryAfterSeconds: null,
            replayed: true,
          };
        case 'UNKNOWN':
        case 'RECONCILING':
          return { status: 'UNKNOWN', decision, ledgerId: row.id, error: row.lastError, replayed: true };
        case 'CANCELLED':
          return { status: 'CANCELLED', decision, ledgerId: row.id, reason: row.lastError };
        case 'EXECUTING': {
          const expired = row.leaseExpiresAt !== null && Date.parse(row.leaseExpiresAt) <= this.clock.now().getTime();
          if (!expired) return { status: 'IN_PROGRESS', decision, ledgerId: row.id };
          // Lease scaduto: l'esecutore può essere morto dopo l'effetto. Non si ripete: esito incerto.
          const marked = await this.markUnknown(organizationId, row, 'Lease scaduto: esito incerto, nessun nuovo tentativo');
          if (marked) return { status: 'UNKNOWN', decision, ledgerId: row.id, error: marked.lastError, replayed: false };
          row = await this.readRow(organizationId, row.id);
          continue;
        }
        case 'PENDING': {
          const claim = await this.claim(organizationId, action, row);
          if (claim.kind === 'claimed') return this.run(organizationId, action, decision, claim.row, provider);
          if (claim.kind === 'cancelled') {
            return { status: 'CANCELLED', decision: claim.decision, ledgerId: row.id, reason: claim.row.lastError };
          }
          row = claim.row;
          continue;
        }
      }
    }
    return { status: 'IN_PROGRESS', decision, ledgerId: row.id };
  }

  /**
   * Reclamo atomico PENDING → EXECUTING con lease. Prima si rivaluta l'azione con lo stato attuale (policy, arresto,
   * agente): se nel frattempo non è più consentita, la prenotazione si annulla (CANCELLED), prima di ogni effetto.
   */
  private async claim(
    organizationId: string,
    action: unknown,
    row: LedgerRow,
  ): Promise<
    | { kind: 'claimed'; row: LedgerRow }
    | { kind: 'cancelled'; row: LedgerRow; decision: GovernorDecision }
    | { kind: 'changed'; row: LedgerRow }
  > {
    return this.db.transaction(async (tx) => {
      await lockGovernance(tx, organizationId, 'shared');
      const now = this.clock.now();
      const context = await loadContext(tx, organizationId, (action as { agentKey?: unknown }).agentKey);
      // Riga con consenso: il consenso (già consumato da questa prenotazione) si rilegge e si ricontrolla.
      const approval = row.approvalId ? await loadApproval(tx, organizationId, row.approvalId) : null;
      const recheck = evaluate({
        action,
        organizationId,
        ...context,
        now,
        approval: approval ? toApprovalSnapshot(approval) : null,
        ledgerId: row.id,
      });
      const pending = and(eq(ledger.organizationId, organizationId), eq(ledger.id, row.id), eq(ledger.status, 'PENDING'));
      const allowed = recheck.outcome === 'ALLOW' && recheck.idempotencyKey === row.idempotencyKey;
      // La condizione del dominio si ricontrolla sul contenuto prenotato, subito prima della chiamata.
      const blocked = allowed
        ? await this.checkPrecondition(tx, organizationId, row.operationType, { logicalActionId: row.logicalActionId, payload: row.payload as JsonObject }, row.approvalId)
        : null;
      if (!allowed || blocked) {
        const reason = blocked
          ? `Annullata prima dell'effetto: ${blocked.code} (${blocked.reason})`
          : `Annullata prima dell'effetto: ${recheck.ruleCode}`;
        const [cancelled] = await tx.update(ledger).set({ status: 'CANCELLED', lastError: reason }).where(pending).returning();
        if (!cancelled) return { kind: 'changed', row: await this.readRow(organizationId, row.id, tx) };
        await writeAudit(tx, this.decisionAudit(organizationId, action, recheck, row.id, row.approvalId));
        await writeAudit(
          tx,
          this.resultAudit(organizationId, action, recheck, row.id, 'CANCELLED', blocked ? { reason, code: blocked.code } : { reason }, row.approvalId),
        );
        return { kind: 'cancelled', row: cancelled, decision: recheck };
      }
      const [claimed] = await tx
        .update(ledger)
        .set({
          status: 'EXECUTING',
          leaseOwner: this.executorId,
          leaseExpiresAt: new Date(now.getTime() + this.leaseMs).toISOString(),
          attemptCount: sql`${ledger.attemptCount} + 1`,
          // Ora della presa in carico (migrazione 0065), nella stessa istruzione del passaggio a EXECUTING: orologio del
          // database, lo stesso dell'audit con cui l'evidenza G5 la confronta (mai l'orologio iniettato, finto nelle prove).
          claimedAt: sql`clock_timestamp()`,
          policyVersion: recheck.policyVersion,
        })
        .where(pending)
        .returning();
      if (!claimed) return { kind: 'changed', row: await this.readRow(organizationId, row.id, tx) };
      return { kind: 'claimed', row: claimed };
    });
  }

  /** Chiamata al fornitore (nessuna transazione aperta) e registrazione dell'esito. */
  private async run(
    organizationId: string,
    action: unknown,
    decision: GovernorDecision,
    row: LedgerRow,
    provider: ToolProvider,
  ): Promise<GatewayResult> {
    const request: ProviderRequest = {
      organizationId,
      operationType: row.operationType,
      payload: row.payload as JsonObject,
      idempotencyKey: row.idempotencyKey,
      ledgerId: row.id,
    };
    let response: ProviderSuccess;
    try {
      response = checkSuccess(await withTimeout(provider.execute(request), this.timeoutMs));
    } catch (error) {
      const certain = error instanceof ProviderError && error.certain;
      const status = certain ? 'FAILED' : 'UNKNOWN';
      const message = describe(error);
      const errorCode = error instanceof ProviderError ? error.code : null;
      const retryAfterSeconds = error instanceof ProviderError ? error.retryAfterSeconds : null;
      const done = await this.finish(organizationId, action, decision, row, { status, lastError: message, errorCode, retryAfterSeconds });
      if (!done) return this.lateOutcome(organizationId, decision, row);
      return status === 'FAILED'
        ? { status: 'FAILED', decision, ledgerId: row.id, error: message, errorCode, retryAfterSeconds, replayed: false }
        : { status: 'UNKNOWN', decision, ledgerId: row.id, error: message, replayed: false };
    }
    const done = await this.finish(organizationId, action, decision, row, {
      status: 'COMPLETED',
      result: response.result,
      remoteOperationId: response.remoteOperationId,
      costCents: response.costCents,
    });
    if (!done) return this.lateOutcome(organizationId, decision, row, response);
    return this.completed(decision, done, false);
  }

  /**
   * Chiude l'esecuzione: solo se la riga è ancora EXECUTING con il nostro lease e il nostro tentativo.
   * Esito e audit nella stessa transazione. Null se un altro ha già dichiarato l'esito incerto (lease scaduto).
   */
  private async finish(
    organizationId: string,
    action: unknown,
    decision: GovernorDecision,
    row: LedgerRow,
    outcome:
      | { status: 'COMPLETED'; result: JsonValue; remoteOperationId: string | null; costCents: number }
      | { status: 'FAILED' | 'UNKNOWN'; lastError: string; errorCode: string | null; retryAfterSeconds: number | null },
  ): Promise<LedgerRow | null> {
    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(ledger)
        .set(
          outcome.status === 'COMPLETED'
            ? outcome
            : { status: outcome.status, lastError: outcome.lastError },
        )
        .where(
          and(
            eq(ledger.organizationId, organizationId),
            eq(ledger.id, row.id),
            eq(ledger.status, 'EXECUTING'),
            eq(ledger.leaseOwner, this.executorId),
            eq(ledger.attemptCount, row.attemptCount),
          ),
        )
        .returning();
      if (!updated) return null;
      const declared = (action as { maxCostCents?: unknown }).maxCostCents;
      const details: JsonObject =
        outcome.status === 'COMPLETED'
          ? {
              costCents: outcome.costCents,
              remoteOperationId: outcome.remoteOperationId,
              costOverDeclared: typeof declared === 'number' && outcome.costCents > declared,
            }
          : { error: outcome.lastError, errorCode: outcome.errorCode, retryAfterSeconds: outcome.retryAfterSeconds };
      await writeAudit(tx, this.resultAudit(organizationId, action, decision, row.id, outcome.status, details, row.approvalId));
      return updated;
    });
  }

  /** La risposta è arrivata quando l'azione era già incerta: si registra come indizio per la riconciliazione. */
  private async lateOutcome(
    organizationId: string,
    decision: GovernorDecision,
    row: LedgerRow,
    response?: ProviderSuccess,
  ): Promise<GatewayResult> {
    const current = await this.readRow(organizationId, row.id);
    await writeAudit(this.db, {
      organizationId,
      kind: 'action_result',
      actorKind: 'system',
      operationType: row.operationType,
      riskLevel: row.riskLevel,
      payloadHash: row.payloadHash,
      policyVersion: row.policyVersion,
      logicalActionId: row.logicalActionId,
      ledgerId: row.id,
      approvalId: row.approvalId,
      reason: "Risposta del fornitore arrivata dopo la scadenza del lease: serve la riconciliazione",
      details: {
        status: 'LATE_RESPONSE',
        ledgerStatus: current.status,
        ...(response ? { remoteOperationId: response.remoteOperationId, costCents: response.costCents } : {}),
      },
    });
    if (current.status === 'COMPLETED') return this.completed(decision, current, true);
    return { status: 'UNKNOWN', decision, ledgerId: row.id, error: current.lastError, replayed: false };
  }

  private async markUnknown(organizationId: string, row: LedgerRow, reason: string): Promise<LedgerRow | null> {
    return this.db.transaction(async (tx) => {
      const [marked] = await tx
        .update(ledger)
        .set({ status: 'UNKNOWN', lastError: reason })
        .where(
          and(
            eq(ledger.organizationId, organizationId),
            eq(ledger.id, row.id),
            eq(ledger.status, 'EXECUTING'),
            eq(ledger.attemptCount, row.attemptCount),
          ),
        )
        .returning();
      if (marked) await writeAudit(tx, this.ledgerAudit(marked, 'action_result', reason, { status: 'UNKNOWN' }));
      return marked ?? null;
    });
  }

  /**
   * Dichiara incerte le esecuzioni con il lease scaduto (esecutore caduto). Non ripete nulla: le lascia in UNKNOWN
   * per la riconciliazione. Da chiamare periodicamente (worker, quando arriverà la coda).
   */
  async expireLeases(organizationId: string): Promise<string[]> {
    const now = this.clock.now().toISOString();
    const expired = await this.db
      .select()
      .from(ledger)
      .where(and(eq(ledger.organizationId, organizationId), eq(ledger.status, 'EXECUTING'), lte(ledger.leaseExpiresAt, now)));
    const marked: string[] = [];
    for (const row of expired) {
      if (await this.markUnknown(organizationId, row, 'Lease scaduto: esito incerto, nessun nuovo tentativo')) {
        marked.push(row.id);
      }
    }
    return marked;
  }

  /**
   * Riconciliazione automatica di un'azione UNKNOWN: UNKNOWN → RECONCILING → COMPLETED | FAILED (con prova) | UNKNOWN.
   * Chiede al fornitore di verificare l'esito con la chiave e il payload attesi. Non ripete mai l'effetto.
   * Ammessa anche con l'arresto di emergenza attivo: è una verifica, non una nuova azione. Non passa dal Governor.
   * L'esito resta sempre nella riga (`reconciliation_evidence.verification`) e nell'audit, anche quando la verifica
   * non conclude o non è possibile: da quello la riconciliazione manuale sa se il proprietario può chiudere a mano.
   * Una riga rimasta in RECONCILING oltre il lease (esecutore caduto durante la verifica) torna prima UNKNOWN con la
   * prova «non concluso», poi si verifica di nuovo.
   */
  async reconcile(organizationId: string, ledgerId: string): Promise<ReconcileResult> {
    if (!isUuid(organizationId) || !isUuid(ledgerId)) throw new GovernanceError('LEDGER_NOT_FOUND', 'Azione non trovata.');
    let row = await this.readRow(organizationId, ledgerId);
    if (row.status === 'RECONCILING') row = (await this.recoverStaleReconciliation(row)) ?? row;
    if (row.status !== 'UNKNOWN') return { status: 'NOT_RECONCILABLE', ledgerId, current: row.status as LedgerStatus };
    const provider = this.providers.get(row.operationType);
    if (!provider?.verify) return this.recordUnsupported(row, provider ? 'VERIFY_NOT_AVAILABLE' : 'PROVIDER_NOT_REGISTERED');
    const [reconciling] = await this.db
      .update(ledger)
      .set({ status: 'RECONCILING' })
      .where(and(eq(ledger.organizationId, organizationId), eq(ledger.id, ledgerId), eq(ledger.status, 'UNKNOWN')))
      .returning();
    if (!reconciling) {
      const current = await this.readRow(organizationId, ledgerId);
      return { status: 'NOT_RECONCILABLE', ledgerId, current: current.status as LedgerStatus };
    }
    const request: ProviderRequest = {
      organizationId,
      operationType: row.operationType,
      payload: row.payload as JsonObject,
      idempotencyKey: row.idempotencyKey,
      ledgerId,
      reservedAt: isoOrNull(row.createdAt),
    };
    let verification: VerificationResult;
    try {
      verification = await withTimeout(provider.verify(request), this.timeoutMs);
      canonicalJson(verification.evidence);
      if (verification.status === 'found') canonicalJson(verification.result);
    } catch (error) {
      verification = { status: 'inconclusive', evidence: { error: describe(error) } };
    }
    const evidence = this.automaticEvidence(verification.evidence, verification.status);
    const next =
      verification.status === 'found'
        ? {
            status: 'COMPLETED' as const,
            result: verification.result,
            remoteOperationId: verification.remoteOperationId,
            reconciliationEvidence: evidence,
          }
        : verification.status === 'absent'
          ? { status: 'FAILED' as const, lastError: 'Mancata esecuzione verificata presso il fornitore', reconciliationEvidence: evidence }
          : { status: 'UNKNOWN' as const, reconciliationEvidence: evidence };
    await this.db.transaction(async (tx) => {
      // Solo la nostra riconciliazione: stato e istante del passaggio a RECONCILING (una ripresa dopo il lease ne apre
      // un'altra, con un istante diverso, e la nostra non la tocca).
      const [updated] = await tx
        .update(ledger)
        .set(next)
        .where(
          and(
            eq(ledger.organizationId, organizationId),
            eq(ledger.id, ledgerId),
            eq(ledger.status, 'RECONCILING'),
            eq(ledger.updatedAt, reconciling.updatedAt),
          ),
        )
        .returning();
      if (!updated) throw new Error('Riconciliazione: la riga non è più nella nostra riconciliazione');
      await writeAudit(
        tx,
        this.ledgerAudit(updated, 'reconciliation', `Riconciliazione: ${next.status}`, {
          status: next.status,
          verification: verification.status,
          evidence,
        }),
      );
    });
    return { status: next.status, ledgerId, evidence };
  }

  /** Prova di una verifica automatica: quella del fornitore, con esito, ora e il segno che non è una chiusura a mano. */
  private automaticEvidence(fromProvider: JsonObject, verification: VerificationOutcome): JsonObject {
    return { ...fromProvider, verification, checkedAt: this.clock.now().toISOString(), manual: false };
  }

  /**
   * Il fornitore non sa verificare (nessun fornitore registrato per l'operazione in questo esecutore, o fornitore senza
   * verifica): l'esito «non verificabile» si registra nella riga (UNKNOWN → RECONCILING → UNKNOWN, transizioni della
   * 0005) e nell'audit, nella stessa transazione. La riga resta bloccata; decide il proprietario.
   */
  private async recordUnsupported(row: LedgerRow, reason: 'PROVIDER_NOT_REGISTERED' | 'VERIFY_NOT_AVAILABLE'): Promise<ReconcileResult> {
    const evidence = this.automaticEvidence({ reason }, 'unsupported');
    const recorded = await this.db.transaction(async (tx) => {
      const where = (status: LedgerStatus) =>
        and(eq(ledger.organizationId, row.organizationId), eq(ledger.id, row.id), eq(ledger.status, status));
      const [reconciling] = await tx.update(ledger).set({ status: 'RECONCILING' }).where(where('UNKNOWN')).returning();
      if (!reconciling) return null;
      const [updated] = await tx
        .update(ledger)
        .set({ status: 'UNKNOWN', reconciliationEvidence: evidence })
        .where(where('RECONCILING'))
        .returning();
      if (!updated) throw new Error('Riconciliazione: esito «non verificabile» non registrato');
      await writeAudit(
        tx,
        this.ledgerAudit(updated, 'reconciliation', 'Il fornitore non sa verificare: resta UNKNOWN, serve il proprietario', {
          status: 'VERIFICATION_UNSUPPORTED',
          verification: 'unsupported',
          evidence,
        }),
      );
      return updated;
    });
    if (!recorded) {
      const current = await this.readRow(row.organizationId, row.id);
      return { status: 'NOT_RECONCILABLE', ledgerId: row.id, current: current.status as LedgerStatus };
    }
    return { status: 'VERIFICATION_UNSUPPORTED', ledgerId: row.id, evidence };
  }

  /**
   * RECONCILING da oltre il lease (secondo l'orologio del database, che scrive `updated_at`): l'esecutore della verifica
   * è caduto. Torna UNKNOWN con la prova «non concluso» e l'audit; null se la riga non è ferma da così tanto.
   */
  private async recoverStaleReconciliation(row: LedgerRow): Promise<LedgerRow | null> {
    const evidence = this.automaticEvidence({ interrupted: true, previous: (row.reconciliationEvidence as JsonObject | null) ?? null }, 'inconclusive');
    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(ledger)
        .set({ status: 'UNKNOWN', reconciliationEvidence: evidence })
        .where(
          and(
            eq(ledger.organizationId, row.organizationId),
            eq(ledger.id, row.id),
            eq(ledger.status, 'RECONCILING'),
            sql`${ledger.updatedAt} < now() - make_interval(secs => ${this.leaseMs / 1000})`,
          ),
        )
        .returning();
      if (!updated) return null;
      await writeAudit(
        tx,
        this.ledgerAudit(updated, 'reconciliation', 'Verifica interrotta (esecutore caduto): resta UNKNOWN', {
          status: 'UNKNOWN',
          verification: 'inconclusive',
          evidence,
        }),
      );
      return updated;
    });
  }

  private async readRow(organizationId: string, id: string, executor: Executor = this.db): Promise<LedgerRow> {
    const [row] = await executor
      .select()
      .from(ledger)
      .where(and(eq(ledger.organizationId, organizationId), eq(ledger.id, id)))
      .limit(1);
    if (!row) throw new GovernanceError('LEDGER_NOT_FOUND', 'Azione non trovata.');
    return row;
  }

  private completed(decision: GovernorDecision, row: LedgerRow, replayed: boolean): GatewayResult {
    return {
      status: 'COMPLETED',
      decision,
      ledgerId: row.id,
      // Chiusa a mano: nessun risultato del fornitore (null); chi rilegge non richiama il fornitore.
      result: (row.result ?? null) as JsonValue,
      remoteOperationId: row.remoteOperationId,
      costCents: row.costCents,
      replayed,
      manuallyReconciled: row.reconciledBy !== null,
    };
  }

  private decisionAudit(
    organizationId: string,
    action: unknown,
    decision: GovernorDecision,
    ledgerId: string | null,
    /** Consenso esistente collegato all'azione (mai un identificativo non verificato: è una chiave esterna). */
    approvalId: string | null,
  ): AuditInsert {
    return decisionAuditRow(organizationId, action, decision, ledgerId, approvalId);
  }

  private resultAudit(
    organizationId: string,
    action: unknown,
    decision: GovernorDecision,
    ledgerId: string | null,
    status: string,
    details: JsonObject,
    approvalId: string | null = null,
  ): AuditInsert {
    return resultAuditRow(organizationId, action, decision, ledgerId, status, details, approvalId);
  }

  private ledgerAudit(row: LedgerRow, kind: 'action_result' | 'reconciliation', reason: string, details: JsonObject): AuditInsert {
    return {
      organizationId: row.organizationId,
      kind,
      actorKind: 'system',
      operationType: row.operationType,
      riskLevel: row.riskLevel,
      payloadHash: row.payloadHash,
      policyVersion: row.policyVersion,
      logicalActionId: row.logicalActionId,
      ledgerId: row.id,
      approvalId: row.approvalId,
      reason,
      details,
    };
  }
}

/**
 * REQUIRE_APPROVAL: crea o ritrova la richiesta di consenso nella stessa transazione dell'audit della decisione.
 * Un'azione negata non arriva qui: la richiesta nasce solo quando il Governor chiede il consenso.
 */
async function requestConsentWithAudit(
  tx: Transaction,
  organizationId: string,
  action: unknown,
  decision: GovernorDecision,
  agentId: string,
  now: Date,
) {
  const outcome = await requestApproval(tx, { organizationId, action: action as ActionRequest, decision, agentId, now });
  const approvalId = outcome.row?.id ?? null;
  await writeAudit(tx, decisionAuditRow(organizationId, action, decision, null, approvalId));
  if (outcome.kind === 'conflict') {
    await writeAudit(
      tx,
      resultAuditRow(organizationId, action, decision, outcome.ledgerId, 'APPROVAL_CONFLICT', {
        reason: 'Stessa azione logica con un contenuto diverso: nessuna nuova richiesta di consenso',
      }, approvalId),
    );
  } else if (outcome.kind === 'created') {
    const agentKeyText = textOrNull((action as { agentKey?: unknown }).agentKey, 40) ?? '(non indicato)';
    await writeAudit(
      tx,
      approvalAudit(outcome.row, 'approval_requested', { kind: 'agent', agentKey: agentKeyText }, decision.reason, {
        idempotencyKey: outcome.row.idempotencyKey,
        maxCostCents: outcome.row.maxCostCents,
        resource: outcome.row.resource,
        recipients: decision.recipients.length,
        // tetto giornaliero: presentata subito (`cap`, `urgent`) o in coda (null)
        presentation: outcome.row.presentation,
      }),
    );
  }
  return outcome;
}

/** Esito di `proposeApprovalAction`. */
export type ProposalResult =
  /** Il Governor ha negato (per esempio: capability mancante): audit scritto, nessuna richiesta di consenso. */
  | { status: 'DENIED'; decision: GovernorDecision }
  /** Richiesta di consenso creata (`created`) o ritrovata per la stessa azione logica con lo stesso contenuto. */
  | { status: 'APPROVAL_REQUIRED'; decision: GovernorDecision; approval: ApprovalRow; created: boolean }
  /** Stessa azione logica con un contenuto diverso: nessuna richiesta nuova. */
  | { status: 'APPROVAL_CONFLICT'; decision: GovernorDecision; approvalId: string | null; ledgerId: string | null };

/**
 * Propone un'azione L2 dentro una transazione del chiamante, senza eseguirla: Governor con la policy riletta dal
 * database, audit e (se il Governor chiede il consenso) richiesta di consenso, tutto nella stessa transazione. Serve a
 * chi deve creare un proprio record insieme alla richiesta (per esempio un'email in uscita): se la transazione si
 * annulla, si annullano anche richiesta e audit. Mai un effetto: l'esecuzione resta del Tool Gateway, dopo il consenso.
 * Un'azione che il Governor consentirebbe senza consenso (non L2) o con un consenso già indicato non passa di qui.
 */
export async function proposeApprovalAction(
  tx: Transaction,
  organizationId: string,
  action: ActionRequest,
  now: Date,
): Promise<ProposalResult> {
  if (!isUuid(organizationId)) throw new GovernanceError('ORGANIZATION_INVALID', 'Azienda non valida.');
  if ((action as { approvalId?: unknown }).approvalId !== undefined && (action as { approvalId?: unknown }).approvalId !== null) {
    throw new GovernanceError('PROPOSAL_INVALID', 'Una proposta non porta un consenso: il consenso lo dà il proprietario dopo.');
  }
  await lockGovernance(tx, organizationId, 'shared');
  const context = await loadContext(tx, organizationId, action.agentKey);
  const decision = evaluate({ action, organizationId, ...context, now, approval: null, ledgerId: null });
  if (decision.outcome === 'REQUIRE_APPROVAL' && context.agent) {
    const outcome = await requestConsentWithAudit(tx, organizationId, action, decision, context.agent.id, now);
    if (outcome.kind === 'conflict') {
      return { status: 'APPROVAL_CONFLICT', decision, approvalId: outcome.row?.id ?? null, ledgerId: outcome.ledgerId };
    }
    return { status: 'APPROVAL_REQUIRED', decision, approval: outcome.row, created: outcome.kind === 'created' };
  }
  if (decision.outcome === 'ALLOW') {
    throw new GovernanceError('PROPOSAL_INVALID', "L'azione non richiede il consenso: si esegue dal Tool Gateway.");
  }
  await writeAudit(tx, decisionAuditRow(organizationId, action, decision, null, null));
  return { status: 'DENIED', decision };
}

/** Riga d'audit della decisione del Governor. Niente payload né indirizzi: bastano hash, risorsa e numero di destinatari. */
export function decisionAuditRow(
  organizationId: string,
  action: unknown,
  decision: GovernorDecision,
  ledgerId: string | null,
  approvalId: string | null,
): AuditInsert {
  const fields = (typeof action === 'object' && action !== null ? action : {}) as Record<string, unknown>;
  return {
    organizationId,
    kind: 'governor_decision',
    actorKind: 'agent',
    agentKey: textOrNull(fields.agentKey, 40) ?? '(non indicato)',
    operationType: textOrNull(decision.operationType),
    riskLevel: decision.level,
    outcome: decision.outcome,
    ruleCode: decision.ruleCode,
    payloadHash: decision.payloadHash,
    policyVersion: decision.policyVersion,
    logicalActionId: textOrNull(fields.logicalActionId),
    ledgerId,
    approvalId,
    reason: decision.reason,
    details: {
      effect: decision.effect,
      resource: decision.resource,
      recipients: decision.recipients.length,
      maxCostCents: typeof fields.maxCostCents === 'number' ? fields.maxCostCents : null,
      taskId: textOrNull(fields.taskId),
      approvalId: textOrNull(fields.approvalId),
      idempotencyKey: decision.idempotencyKey,
    },
  };
}

/** Riga d'audit dell'esito di un'azione (`details.status`). */
export function resultAuditRow(
  organizationId: string,
  action: unknown,
  decision: GovernorDecision,
  ledgerId: string | null,
  status: string,
  details: JsonObject,
  approvalId: string | null = null,
): AuditInsert {
  const fields = (typeof action === 'object' && action !== null ? action : {}) as Record<string, unknown>;
  return {
    organizationId,
    kind: 'action_result',
    actorKind: 'system',
    agentKey: textOrNull(fields.agentKey, 40),
    operationType: decision.operationType,
    riskLevel: decision.level,
    payloadHash: decision.payloadHash,
    policyVersion: decision.policyVersion,
    logicalActionId: textOrNull(fields.logicalActionId),
    ledgerId,
    approvalId,
    reason: `Esito: ${status}`,
    details: { status, ...details },
  };
}

/** Istante ISO di un timestamp letto dal database, null se non si legge. */
function isoOrNull(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
