import type {
  GateDecisionValue,
  GateEvidenceCountsResponse,
  GateEvidenceKindValue,
  GateEvidenceOutcomeValue,
  GateEvidenceReasonValue,
  GateKeyValue,
} from './gates.js';

// Dossier del Go/No-Go (baseline v3.2, sezioni 28 e 31): `GET /gates/go-no-go`, sola lettura. Raccoglie per ogni gate le
// evidenze di oggi e l'ultimo verbale, la checklist di accettazione voce per voce, le condizioni di stop e che cosa
// manca. Nessuna risposta contiene un verdetto: la decisione resta nei verbali del proprietario, uno per gate. Le liste
// chiuse sono copie di quelle di core (`go-no-go-rules.ts`), controllate da una prova dell'API.

/** Copia di `GO_NO_GO_ITEM_STATES` di core. */
export const GO_NO_GO_ITEM_STATE_VALUES = ['evidence_met', 'evidence_missing', 'not_assessable', 'owner_attestation', 'not_measured'] as const;
export type GoNoGoItemStateValue = (typeof GO_NO_GO_ITEM_STATE_VALUES)[number];

/** Copia di `GO_NO_GO_CHANGE_STATUSES` di core. */
export const GO_NO_GO_CHANGE_STATUS_VALUES = ['no_decision', 'unchanged', 'changed', 'snapshot_unreadable'] as const;
export type GoNoGoChangeStatusValue = (typeof GO_NO_GO_CHANGE_STATUS_VALUES)[number];

/** Esito di un'evidenza del sistema nella fotografia o adesso; `absent` se lì il codice non c'è. */
export type GoNoGoOutcomeOrAbsentValue = GateEvidenceOutcomeValue | 'absent';

export interface GoNoGoEvidenceRefResponse {
  gateKey: GateKeyValue;
  code: string;
  kind: GateEvidenceKindValue;
  /** null per le evidenze del proprietario. */
  outcome: GateEvidenceOutcomeValue | null;
  reason: GateEvidenceReasonValue | null;
  linkPath: string | null;
  /** Solo per le evidenze del proprietario: attestata nell'ultimo verbale del gate; null per quelle del sistema. */
  attested: boolean | null;
}

export interface GoNoGoItemResponse {
  key: string;
  text: string;
  baselineRef: string;
  state: GoNoGoItemStateValue;
  /** Vuoto se il sistema non misura la voce: da attestare nel verbale. */
  evidence: GoNoGoEvidenceRefResponse[];
}

export interface GoNoGoEvidenceChangeResponse {
  status: GoNoGoChangeStatusValue;
  /** Impronta ricalcolata sulla fotografia salvata uguale a quella del verbale; null senza verbale o fotografia illeggibile. */
  hashMatches: boolean | null;
  snapshotEvaluatedAt: string | null;
  changes: Array<{ code: string; before: GoNoGoOutcomeOrAbsentValue; now: GoNoGoOutcomeOrAbsentValue }>;
  /** Evidenze del sistema aggiunte al catalogo dopo il verbale: non sono «cambiate», il verbale non le ha mai viste. */
  added: string[];
}

export interface GoNoGoGateResponse {
  gateKey: GateKeyValue;
  name: string;
  /** Gli stessi di `GET /gates`, per costruzione. */
  counts: GateEvidenceCountsResponse;
  latestDecision: {
    id: string;
    version: number;
    decision: GateDecisionValue;
    decidedAt: string;
    reviewOn: string;
    reviewOverdue: boolean;
  } | null;
  evidenceChange: GoNoGoEvidenceChangeResponse;
}

export interface GoNoGoMissingResponse {
  systemEvidence: Array<{
    gateKey: GateKeyValue;
    code: string;
    outcome: 'not_met' | 'not_assessable';
    reason: GateEvidenceReasonValue | null;
    linkPath: string | null;
  }>;
  attestations: Array<{ gateKey: GateKeyValue; code: string }>;
  gatesWithoutDecision: GateKeyValue[];
}

export interface GoNoGoResponse {
  evaluatedAt: string;
  gates: GoNoGoGateResponse[];
  checklist: GoNoGoItemResponse[];
  stopConditions: GoNoGoItemResponse[];
  missing: GoNoGoMissingResponse;
}
