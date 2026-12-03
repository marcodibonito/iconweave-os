import { Inject, Injectable } from '@nestjs/common';
import {
  type GateDecisionCreateRequest,
  type GateDecisionDetailResponse,
  type GateDecisionResponse,
  type GateDecisionsQuery,
  type GateDecisionSummaryResponse,
  type GateDecisionValue,
  type GateDetailResponse,
  type GateEvidenceSnapshotResponse,
  type GateKeyValue,
  type GateListResponse,
  type GoNoGoResponse,
  type ListResponse,
} from '@iconweave/contracts';
import {
  evaluateGateEvidence,
  GATE_DEFINITIONS,
  GATE_EVIDENCE,
  GATE_KEYS,
  type GateFacts,
  type GateKey,
  gateEvidenceCounts,
  gateEvidenceSnapshot,
  gateReviewOverdue,
  gateSnapshotHash,
  isGateKey,
  romeDate,
  sameCodeSet,
  unmetSystemEvidence,
} from '@iconweave/core';
import {
  findGateDecision,
  GATE_FACTS_READ_TRANSACTION,
  goNoGoFromSources,
  type GateDecisionRow,
  insertGateDecision,
  latestGateDecision,
  listGateDecisions,
  lockGateDecisions,
  readGateFactsIn,
  readGateSourcesIn,
  schema,
} from '@iconweave/database';
import type { OwnerContext } from '../auth/auth.service.js';
import { CLOCK, type Clock } from '../auth/clock.js';
import { DomainError, notFound } from '../common/domain-error.js';
import { iso, isUuid } from '../common/persistence.js';
import { DatabaseService } from '../database/database.service.js';

const { auditEvents } = schema;

const gateNotFound = () => notFound('Gate non trovato.');
const decisionNotFound = () => notFound('Verbale non trovato.');

/** Il gate dell'indirizzo, o 404 (G1–G5, maiuscolo). */
export function parseGateKey(value: string): GateKey {
  if (!isGateKey(value)) throw gateNotFound();
  return value;
}

const attestedOf = (value: unknown): Array<{ code: string; note: string | null }> =>
  Array.isArray(value)
    ? value.flatMap((item) =>
        item && typeof item === 'object' && typeof (item as { code?: unknown }).code === 'string'
          ? [{ code: (item as { code: string }).code, note: typeof (item as { note?: unknown }).note === 'string' ? (item as { note: string }).note : null }]
          : [],
      )
    : [];

const codesOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

export function gateDecisionSummary(row: GateDecisionRow, now: Date): GateDecisionSummaryResponse {
  return {
    id: row.id,
    gateKey: row.gateKey as GateKeyValue,
    version: row.version,
    decision: row.decision as GateDecisionValue,
    releasedVersion: row.releasedVersion,
    ownerName: row.ownerName,
    reviewOn: row.reviewOn,
    reviewOverdue: gateReviewOverdue(row.reviewOn, now),
    decidedBy: row.decidedBy,
    decidedAt: iso(row.decidedAt),
  };
}

export function gateDecisionResponse(row: GateDecisionRow, now: Date): GateDecisionResponse {
  return {
    ...gateDecisionSummary(row, now),
    attested: attestedOf(row.attested),
    acknowledgedUnmet: codesOf(row.acknowledgedUnmet),
    residualDefects: row.residualDefects,
    allowedCapabilities: row.allowedCapabilities,
    approvedBudgetEur: row.approvedBudgetEur,
    delegationUntil: row.delegationUntil,
    revocationConditions: row.revocationConditions,
    resubmitConditions: row.resubmitConditions,
    reason: row.reason,
    evidenceHash: row.evidenceHash,
  };
}

function gateDecisionDetail(row: GateDecisionRow, now: Date): GateDecisionDetailResponse {
  return { ...gateDecisionResponse(row, now), evidenceSnapshot: row.evidenceSnapshot as GateEvidenceSnapshotResponse };
}

/**
 * Gate G1–G5 e verbali del proprietario (migrazione 0048). Le evidenze si valutano a ogni lettura con le regole pure di
 * core sui conteggi letti in una transazione di sola lettura; il verbale le rivaluta nella propria transazione e le
 * fotografa con l'impronta. Nessuna risposta dice «gate superato», e il verbale non tocca policy, capability, budget né
 * autonomia: scrive solo la propria riga e il suo evento d'audit.
 */
@Injectable()
export class GatesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private get db() {
    return this.database.db;
  }

  async list(owner: OwnerContext): Promise<GateListResponse> {
    const now = this.clock.now();
    const organizationId = owner.organizationId;
    // Stessa lettura del dossier del Go/No-Go (`readGateSourcesIn`): i conteggi coincidono per costruzione.
    const { facts, latestDecisions: latest } = await this.db.transaction(
      (tx) => readGateSourcesIn(tx, { organizationId, now }),
      GATE_FACTS_READ_TRANSACTION,
    );
    const byGate = new Map(latest.map((row) => [row.gateKey, row]));
    const gates = GATE_KEYS.map((gateKey) => {
      const row = byGate.get(gateKey);
      const definition = GATE_DEFINITIONS[gateKey];
      return {
        gateKey,
        name: definition.name,
        minimumEvidence: definition.minimumEvidence,
        baselineDecision: definition.decision,
        counts: gateEvidenceCounts(evaluateGateEvidence(gateKey, facts)),
        latestDecision: row ? gateDecisionSummary(row, now) : null,
      };
    });
    return { evaluatedAt: now.toISOString(), gates, reviewOverdue: gates.filter((gate) => gate.latestDecision?.reviewOverdue).length };
  }

  /**
   * Dossier del Go/No-Go (baseline sezioni 28 e 31): sola lettura, una transazione `repeatable read, read only` con gli
   * stessi fatti e gli ultimi verbali di `list`, poi la composizione pura di core. Nessun verdetto, nessuna scrittura.
   */
  async goNoGo(owner: OwnerContext): Promise<GoNoGoResponse> {
    const now = this.clock.now();
    const sources = await this.db.transaction(
      (tx) => readGateSourcesIn(tx, { organizationId: owner.organizationId, now }),
      GATE_FACTS_READ_TRANSACTION,
    );
    return goNoGoFromSources(sources, now);
  }

  async detail(owner: OwnerContext, gateParam: string): Promise<GateDetailResponse> {
    const gateKey = parseGateKey(gateParam);
    const now = this.clock.now();
    const organizationId = owner.organizationId;
    const { facts, latest } = await this.db.transaction(
      async (tx) => ({ facts: await readGateFactsIn(tx, { organizationId, now }), latest: await latestGateDecision(tx, organizationId, gateKey) }),
      GATE_FACTS_READ_TRANSACTION,
    );
    return this.detailOf(gateKey, facts, latest, now);
  }

  private detailOf(gateKey: GateKey, facts: GateFacts, latest: GateDecisionRow | undefined, now: Date): GateDetailResponse {
    const evidence = evaluateGateEvidence(gateKey, facts);
    const definition = GATE_DEFINITIONS[gateKey];
    return {
      gateKey,
      name: definition.name,
      minimumEvidence: definition.minimumEvidence,
      baselineDecision: definition.decision,
      evaluatedAt: now.toISOString(),
      evidence,
      counts: gateEvidenceCounts(evidence),
      unmetSystem: unmetSystemEvidence(evidence),
      facts: { ...facts },
      latestDecision: latest ? gateDecisionResponse(latest, now) : null,
      version: latest?.version ?? 0,
    };
  }

  async decisions(owner: OwnerContext, gateParam: string, query: GateDecisionsQuery): Promise<ListResponse<GateDecisionResponse>> {
    const gateKey = parseGateKey(gateParam);
    const now = this.clock.now();
    const { rows, total } = await listGateDecisions(this.db, { organizationId: owner.organizationId, gateKey, limit: query.limit, offset: query.offset });
    return { items: rows.map((row) => gateDecisionResponse(row, now)), total, limit: query.limit, offset: query.offset };
  }

  async decision(owner: OwnerContext, gateParam: string, id: string): Promise<GateDecisionDetailResponse> {
    const gateKey = parseGateKey(gateParam);
    if (!isUuid(id)) throw decisionNotFound();
    const row = await findGateDecision(this.db, owner.organizationId, gateKey, id);
    if (!row) throw decisionNotFound();
    return gateDecisionDetail(row, this.clock.now());
  }

  /**
   * Nuovo verbale: coerenza della richiesta (evidenze attestate dell'elenco del gate e del proprietario, condizioni per
   * ripresentarsi solo con un No-Go, date non passate a Roma), poi sotto il lock del gate il compare-and-set sulla
   * versione, la nuova valutazione delle evidenze e la fotografia con l'impronta, il controllo che un Go confermi
   * esattamente le evidenze del sistema non soddisfatte, il verbale e l'audit nella stessa transazione.
   */
  async create(owner: OwnerContext, gateParam: string, body: GateDecisionCreateRequest): Promise<GateDecisionDetailResponse> {
    const gateKey = parseGateKey(gateParam);
    const now = this.clock.now();
    checkRequest(gateKey, body, romeDate(now));
    const organizationId = owner.organizationId;
    const row = await this.db.transaction(async (tx) => {
      await lockGateDecisions(tx, organizationId, gateKey);
      const latest = await latestGateDecision(tx, organizationId, gateKey);
      const version = latest?.version ?? 0;
      if (version !== body.expectedVersion) {
        throw new DomainError(
          'GATE_DECISION_VERSION_CONFLICT',
          `Il gate ${gateKey} ha già il verbale ${version}, non ${body.expectedVersion}: rileggi le evidenze prima di firmare.`,
          'expectedVersion',
          undefined,
          undefined,
          { currentVersion: version },
        );
      }
      const facts = await readGateFactsIn(tx, { organizationId, now });
      const snapshot = gateEvidenceSnapshot(gateKey, facts, now);
      const unmet = unmetSystemEvidence(snapshot.evidence);
      if (body.decision !== 'no_go' && !sameCodeSet(body.acknowledgedUnmet, unmet)) {
        throw new DomainError(
          'GATE_UNMET_NOT_ACKNOWLEDGED',
          unmet.length === 0
            ? 'Tutte le evidenze del sistema risultano soddisfatte adesso: non c’è nulla da confermare.'
            : `Con un Go vanno confermate una per una le evidenze del sistema non soddisfatte adesso: ${unmet.join(', ')}.`,
          'acknowledgedUnmet',
          undefined,
          undefined,
          { unmet },
        );
      }
      const inserted = await insertGateDecision(tx, {
        organizationId,
        gateKey,
        version: version + 1,
        decision: body.decision,
        releasedVersion: body.releasedVersion,
        attested: body.attested.map((item) => ({ code: item.code, note: item.note ?? null })),
        acknowledgedUnmet: body.decision === 'no_go' ? [] : unmet,
        residualDefects: body.residualDefects ?? null,
        allowedCapabilities: body.allowedCapabilities ?? null,
        approvedBudgetEur: body.approvedBudgetEur ?? null,
        delegationUntil: body.delegationUntil ?? null,
        ownerName: body.ownerName,
        revocationConditions: body.revocationConditions ?? null,
        reviewOn: body.reviewOn,
        resubmitConditions: body.decision === 'no_go' ? (body.resubmitConditions ?? null) : null,
        reason: body.reason,
        evidenceSnapshot: snapshot,
        evidenceHash: gateSnapshotHash(snapshot),
        decidedBy: owner.userId,
        decidedAt: now.toISOString(),
      });
      await tx.insert(auditEvents).values({
        organizationId,
        kind: 'gate_decision_recorded',
        actorKind: 'owner',
        actorUserId: owner.userId,
        reason: body.reason,
        details: {
          gateKey,
          gateDecisionId: inserted.id,
          version: inserted.version,
          decision: inserted.decision,
          releasedVersion: inserted.releasedVersion,
          evidenceHash: inserted.evidenceHash,
          attested: body.attested.map((item) => item.code),
          acknowledgedUnmet: inserted.decision === 'no_go' ? [] : unmet,
        },
      });
      return inserted;
    });
    return gateDecisionDetail(row, now);
  }
}

const invalid = (field: string, message: string) => new DomainError('GATE_DECISION_INVALID', message, field);

/** Controlli di coerenza prima della transazione (422 col campo). */
function checkRequest(gateKey: GateKey, body: GateDecisionCreateRequest, today: string): void {
  const evidence = new Map(GATE_EVIDENCE[gateKey].map((item) => [item.code, item.kind]));
  const seen = new Set<string>();
  body.attested.forEach((item, index) => {
    const field = `attested.${index}.code`;
    const kind = evidence.get(item.code);
    if (kind === undefined) throw new DomainError('GATE_ATTESTATION_INVALID', `L’evidenza ${item.code} non è del gate ${gateKey}.`, field);
    if (kind !== 'owner') {
      throw new DomainError('GATE_ATTESTATION_INVALID', `L’evidenza ${item.code} la valuta il sistema: non si attesta, al più si conferma.`, field);
    }
    if (seen.has(item.code)) throw new DomainError('GATE_ATTESTATION_INVALID', `L’evidenza ${item.code} è attestata due volte.`, field);
    seen.add(item.code);
  });
  const resubmit = body.resubmitConditions ?? null;
  if (body.decision === 'no_go') {
    if (resubmit === null) throw invalid('resubmitConditions', 'Con un No-Go indica le condizioni per ripresentare il rilascio.');
    if (body.acknowledgedUnmet.length > 0) {
      throw invalid('acknowledgedUnmet', 'Con un No-Go non si conferma nulla: le evidenze non soddisfatte restano nella fotografia.');
    }
  } else if (resubmit !== null) {
    throw invalid('resubmitConditions', 'Le condizioni per ripresentarsi valgono solo con un No-Go.');
  }
  if (body.reviewOn < today) throw invalid('reviewOn', `La data di revisione non può essere prima di oggi (${today}).`);
  if (body.delegationUntil && body.delegationUntil < today) {
    throw invalid('delegationUntil', `La durata della delega non può finire prima di oggi (${today}).`);
  }
  if (body.approvedBudgetEur && Number(body.approvedBudgetEur) <= 0) throw invalid('approvedBudgetEur', 'Il budget approvato, se indicato, è maggiore di zero.');
}
