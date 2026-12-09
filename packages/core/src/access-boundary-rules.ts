import { findOperation } from './operations.js';

// Accessi delimitati (baseline v3.2 sezione 31, condizione di stop «Accessi non delimitati»; regole 5 e 12; puntata 78):
// regola pura sulla policy in vigore, senza database, rete né modelli. Dice quali permessi ATTIVI degli agenti non hanno
// confini: valgono su qualunque risorsa o verso qualunque destinatario. Non cambia la policy e non decide nulla:
// restringere resta una modifica del proprietario (`POST /policy/changes`, una restrizione).
//
// Attiva = non sospesa, non scaduta all'istante dato (scade quando `expiresAt` <= adesso, come nel Governor), su
// un'operazione ancora nel registro (`findOperation`). Nella capability `null` vuol dire «nessun vincolo»; una lista vuota
// non ammette nulla, quindi è delimitata.

/** Motivi per cui un permesso attivo è senza confini (insieme chiuso). */
export const ACCESS_UNBOUNDED_REASONS = ['UNBOUNDED_RESOURCE', 'UNBOUNDED_RECIPIENTS'] as const;
export type AccessUnboundedReason = (typeof ACCESS_UNBOUNDED_REASONS)[number];

/** Motivi solo informativi, mai causa di un esito negativo (insieme chiuso). */
export const ACCESS_INFO_REASONS = ['NO_EXPIRY', 'UNUSED_RECENTLY'] as const;
export type AccessInfoReason = (typeof ACCESS_INFO_REASONS)[number];

/** Giorni guardati per «mai usata»: nessuna decisione del Governor che la ammetta negli ultimi 30 giorni. */
export const ACCESS_UNUSED_DAYS = 30;

/** I campi della capability che servono alla regola (la forma è quella di `Capability` del Governor). */
export interface AccessCapabilityInput {
  agentKey: string;
  operationType: string;
  maxLevel: string;
  allowedResources: readonly string[] | null;
  allowedRecipients: readonly string[] | null;
  expiresAt: string | null;
  suspension: unknown;
}

export interface AccessCase<Reason extends string> {
  agentKey: string;
  operationType: string;
  maxLevel: string;
  reason: Reason;
}

export interface AccessBoundaryReport {
  /** Permessi attivi guardati. */
  active: number;
  /** Casi senza confini (un permesso può averne due: risorsa e destinatari), nell'ordine agente, operazione, motivo. */
  unbounded: AccessCase<AccessUnboundedReason>[];
  /** Casi informativi, nello stesso ordine. `UNUSED_RECENTLY` solo se l'uso è noto. */
  informative: AccessCase<AccessInfoReason>[];
  counts: {
    active: number;
    unboundedResource: number;
    unboundedRecipients: number;
    /** Permessi distinti con almeno un caso senza confini. */
    unboundedCapabilities: number;
    noExpiry: number;
    /** null se l'uso negli ultimi 30 giorni non è stato letto. */
    unusedRecently: number | null;
  };
}

/** Chiave di agente e operazione per l'insieme dei permessi usati di recente. */
export const accessUseKey = (agentKey: string, operationType: string): string => `${agentKey}\u0000${operationType}`;

/** Vero se il permesso è attivo all'istante: non sospeso, non scaduto, su un'operazione del registro. */
export function isActiveCapability(capability: AccessCapabilityInput, now: Date): boolean {
  if (capability.suspension !== null && capability.suspension !== undefined) return false;
  if (capability.expiresAt !== null) {
    const expiry = Date.parse(capability.expiresAt);
    if (Number.isNaN(expiry) || expiry <= now.getTime()) return false;
  }
  return findOperation(capability.operationType) !== undefined;
}

/** I motivi per cui un permesso (già attivo) è senza confini, nell'ordine di `ACCESS_UNBOUNDED_REASONS`. */
export function unboundedReasonsOf(capability: AccessCapabilityInput): AccessUnboundedReason[] {
  const operation = findOperation(capability.operationType);
  if (!operation) return [];
  const reasons: AccessUnboundedReason[] = [];
  if (operation.resourceField !== undefined && capability.allowedResources === null) reasons.push('UNBOUNDED_RESOURCE');
  if (operation.recipientsField !== undefined && capability.allowedRecipients === null) reasons.push('UNBOUNDED_RECIPIENTS');
  return reasons;
}

const byAgentAndOperation = (a: AccessCapabilityInput, b: AccessCapabilityInput) =>
  a.agentKey < b.agentKey ? -1 : a.agentKey > b.agentKey ? 1 : a.operationType < b.operationType ? -1 : a.operationType > b.operationType ? 1 : 0;

/**
 * Casi della policy in vigore. `recentlyUsed`: chiavi `accessUseKey` dei permessi ammessi almeno una volta dal Governor
 * negli ultimi `ACCESS_UNUSED_DAYS` giorni; `null` se non è stato letto (allora `UNUSED_RECENTLY` non si calcola).
 */
export function accessBoundaryReport(
  capabilities: readonly AccessCapabilityInput[],
  now: Date,
  recentlyUsed: ReadonlySet<string> | null = null,
): AccessBoundaryReport {
  const active = capabilities.filter((capability) => isActiveCapability(capability, now)).sort(byAgentAndOperation);
  const unbounded: AccessCase<AccessUnboundedReason>[] = [];
  const informative: AccessCase<AccessInfoReason>[] = [];
  let unboundedCapabilities = 0;
  for (const capability of active) {
    const base = { agentKey: capability.agentKey, operationType: capability.operationType, maxLevel: capability.maxLevel };
    const reasons = unboundedReasonsOf(capability);
    if (reasons.length > 0) unboundedCapabilities += 1;
    for (const reason of reasons) unbounded.push({ ...base, reason });
    if (capability.expiresAt === null) informative.push({ ...base, reason: 'NO_EXPIRY' });
    if (recentlyUsed !== null && !recentlyUsed.has(accessUseKey(capability.agentKey, capability.operationType))) {
      informative.push({ ...base, reason: 'UNUSED_RECENTLY' });
    }
  }
  return {
    active: active.length,
    unbounded,
    informative,
    counts: {
      active: active.length,
      unboundedResource: unbounded.filter((item) => item.reason === 'UNBOUNDED_RESOURCE').length,
      unboundedRecipients: unbounded.filter((item) => item.reason === 'UNBOUNDED_RECIPIENTS').length,
      unboundedCapabilities,
      noExpiry: informative.filter((item) => item.reason === 'NO_EXPIRY').length,
      unusedRecently: recentlyUsed === null ? null : informative.filter((item) => item.reason === 'UNUSED_RECENTLY').length,
    },
  };
}

const stringListOrNull = (value: unknown): readonly string[] | null | undefined => {
  if (value === null) return null;
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? (value as string[]) : undefined;
};

/**
 * Le capability di un documento di policy qualunque (letto dal database come JSON). Una capability di forma non valida
 * si scarta: la policy salvata è già validata dal Governor, qui non si lancia mai. Documento illeggibile ⇒ nessuna.
 */
export function accessCapabilitiesFromDocument(document: unknown): AccessCapabilityInput[] {
  const list = typeof document === 'object' && document !== null ? (document as { capabilities?: unknown }).capabilities : undefined;
  if (!Array.isArray(list)) return [];
  const result: AccessCapabilityInput[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;
    const c = item as Record<string, unknown>;
    const resources = stringListOrNull(c.allowedResources);
    const recipients = stringListOrNull(c.allowedRecipients);
    if (
      typeof c.agentKey !== 'string' ||
      typeof c.operationType !== 'string' ||
      typeof c.maxLevel !== 'string' ||
      resources === undefined ||
      recipients === undefined ||
      !(c.expiresAt === null || typeof c.expiresAt === 'string')
    ) {
      continue;
    }
    result.push({
      agentKey: c.agentKey,
      operationType: c.operationType,
      maxLevel: c.maxLevel,
      allowedResources: resources,
      allowedRecipients: recipients,
      expiresAt: c.expiresAt,
      suspension: c.suspension ?? null,
    });
  }
  return result;
}
