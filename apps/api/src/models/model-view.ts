import { BadRequestException } from '@nestjs/common';
import type {
  ModelCapabilities,
  ModelConfiguredState,
  ModelDataRegion,
  ModelEndpointValue,
  ModelOverrideRenewBlock,
  ModelRole,
  ModelRouteConnection,
  ModelRouteValue,
} from '@iconweave/contracts';
import { MODEL_ENDPOINT_VALUES, MODEL_ROUTE_VALUES, OVERRIDE_RENEW_WINDOW_DAYS } from '@iconweave/contracts';
import { assignmentViolations, checkRouteConfig, MODEL_ID_PATTERN, modelRegion, routeEndpoint } from '@iconweave/core';
import type { z } from 'zod';

// Regole di presentazione dei modelli, pure (nessun database): prezzi, regione con il motivo, rinnovo delle forzature,
// lettura dei corpi con il campo che non va.

/**
 * Prezzo salvato (`numeric(12,6)`, per esempio "3.000000") come stringa decimale con almeno due decimali e senza zeri
 * finali oltre: "3.00", "0.30", "1.2345". Nessuna conversione in virgola mobile.
 */
export function formatPrice(stored: string): string {
  const [whole = '0', fraction = ''] = stored.trim().split('.');
  const trimmed = fraction.replace(/0+$/, '');
  return `${whole}.${trimmed.padEnd(2, '0')}`;
}

/** Regione calcolata dal codice e, se non si calcola, il perché in parole. */
export function regionInfo(route: string, modelId: string, routeConfig: unknown): { region: ModelDataRegion | null; regionProblem: string | null } {
  const region = modelRegion(route, modelId, routeConfig);
  if (region !== null) return { region, regionProblem: null };
  if (!MODEL_ID_PATTERN.test(modelId)) return { region: null, regionProblem: 'Identificativo del modello non valido.' };
  const config = checkRouteConfig(route, routeConfig);
  return { region: null, regionProblem: config.ok ? 'Regione non calcolabile.' : config.message };
}

/** Endpoint della voce (solo `openai` e `openrouter`), da `routeEndpoint` di `@iconweave/core`; altrimenti null. */
export const entryEndpoint = (route: string, routeConfig: unknown): ModelEndpointValue | null => routeEndpoint(route, routeConfig);

/** Riga dichiarata dal worker, come la legge l'API (colonne di `model_provider_status`). */
export interface ProviderStatusFacts {
  route: string;
  configured: boolean;
  endpoints: readonly string[] | null;
  /** Colonna della migrazione 0022; assente nelle righe scritte prima vale false. */
  reauthorizationRequired?: boolean | null;
  declaredAt: string | null;
}

/**
 * Stato delle strade per `GET /models/connection`: una riga per strada nota, in ordine; senza dichiarazione
 * `unknown`; `reauthorizationRequired` solo per `openai_chatgpt` configurata. Gli endpoint sono solo quelli noti, in ordine (`eu`, `global`), e solo per le strade che li hanno.
 */
export function routeConnections(rows: readonly ProviderStatusFacts[], toIso: (value: string | null) => string | null): ModelRouteConnection[] {
  const byRoute = new Map(rows.map((row) => [row.route, row]));
  return MODEL_ROUTE_VALUES.map((route: ModelRouteValue) => {
    const row = byRoute.get(route);
    const configured: ModelConfiguredState = !row ? 'unknown' : row.configured ? 'yes' : 'no';
    const declared = new Set(row?.endpoints ?? []);
    const endpoints = row ? [...MODEL_ENDPOINT_VALUES].filter((e) => declared.has(e)).sort() : [];
    // «Da riautorizzare» solo per ChatGPT con l'abbonamento e solo se la strada è configurata (come il CHECK della 0022).
    const reauthorizationRequired = route === 'openai_chatgpt' && configured === 'yes' && row?.reauthorizationRequired === true;
    return { route, configured, endpoints, reauthorizationRequired, declaredAt: toIso(row?.declaredAt ?? null) };
  });
}

/** Configurazione della strada come la restituisce l'API: solo valori testuali (oggi al più `awsRegion`). */
export function routeConfigOut(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((pair): pair is [string, string] => typeof pair[1] === 'string'));
}

/** Capacità salvate (`structured_output`, `max_context_tokens`) nella forma dell'API. */
export function capabilitiesOut(value: unknown): ModelCapabilities {
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const context = record.max_context_tokens;
  return {
    structuredOutput: record.structured_output === true,
    maxContextTokens: typeof context === 'number' && Number.isSafeInteger(context) && context > 0 ? context : 0,
  };
}

/** Capacità nella forma salvata dal database (CHECK `model_capabilities_valid`). */
export const capabilitiesIn = (value: ModelCapabilities) => ({
  structured_output: value.structuredOutput,
  max_context_tokens: value.maxContextTokens,
});

/** Voce come serve a `assignmentViolations` di `@iconweave/core`. */
export interface EntryRef {
  id: string;
  route: string;
  modelId: string;
  routeConfig: unknown;
}

export interface RenewalFacts {
  override: { id: string; taskKey: string; entryId: string; expiresAt: Date; revokedAt: Date | null };
  agentKey: string;
  /** Voci dell'assegnazione corrente dell'agente (null se non ne ha). */
  current: { primary: EntryRef; fallback: EntryRef | null } | null;
  /** Altre forzature della stessa terna agente–compito–voce. */
  siblings: readonly { id: string; expiresAt: Date; revokedAt: Date | null }[];
  now: Date;
}

/**
 * Si può rinnovare adesso? Ordine dei controlli: revocata; voce non più nell'assegnazione corrente; classe dei dati che
 * ora ammette la voce (o compito non più registrato); forzatura più recente valida per la stessa terna; attiva e più
 * lontana di `OVERRIDE_RENEW_WINDOW_DAYS` giorni dalla scadenza. Le regole della classe le decide `assignmentViolations`.
 */
export function renewalBlock(facts: RenewalFacts): ModelOverrideRenewBlock | null {
  const { override, current, now } = facts;
  if (override.revokedAt !== null) return 'REVOKED';
  if (!current) return 'NOT_IN_ASSIGNMENT';
  const roles: { role: ModelRole; entry: EntryRef }[] = [{ role: 'primary', entry: current.primary }];
  if (current.fallback) roles.push({ role: 'fallback', entry: current.fallback });
  if (!roles.some(({ entry }) => entry.id === override.entryId)) return 'NOT_IN_ASSIGNMENT';
  const stillViolates = assignmentViolations(facts.agentKey, current.primary, current.fallback).some(
    (violation) => violation.taskKey === override.taskKey && violation.entryId === override.entryId,
  );
  if (!stillViolates) return 'NOT_NEEDED';
  const newer = facts.siblings.some(
    (other) =>
      other.id !== override.id &&
      other.revokedAt === null &&
      other.expiresAt.getTime() > now.getTime() &&
      other.expiresAt.getTime() > override.expiresAt.getTime(),
  );
  if (newer) return 'NEWER_OVERRIDE';
  const remaining = override.expiresAt.getTime() - now.getTime();
  if (remaining > OVERRIDE_RENEW_WINDOW_DAYS * 86_400_000) return 'TOO_EARLY';
  return null;
}

export const RENEW_BLOCK_TEXT: Record<ModelOverrideRenewBlock, string> = {
  REVOKED: 'La forzatura è stata revocata: per forzare di nuovo riassegna il modello confermando la forzatura.',
  TOO_EARLY: `La forzatura è ancora attiva: si rinnova solo negli ultimi ${OVERRIDE_RENEW_WINDOW_DAYS} giorni prima della scadenza.`,
  NOT_IN_ASSIGNMENT: "L'assegnazione corrente dell'agente non usa più questa voce.",
  NOT_NEEDED: 'La classe dei dati del compito ora ammette questa voce: non serve una forzatura.',
  NEWER_OVERRIDE: "C'è già una forzatura più recente e valida per lo stesso agente, compito e voce.",
};

/**
 * Corpo validato con uno schema dei contratti; il 400 indica il campo esatto (`field`, per esempio
 * `routeConfig.awsRegion` o `force.reason`), come `PUT /me/theme`, perché l'interfaccia mostra l'errore accanto al campo.
 */
export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const result = schema.safeParse(body ?? {});
  if (result.success) return result.data;
  const [first] = result.error.issues;
  const path = (first?.path ?? []).filter((segment) => typeof segment === 'string' || typeof segment === 'number');
  const keys = first && first.code === 'unrecognized_keys' ? first.keys : [];
  const field = [...path, ...(keys.length > 0 ? [keys[0] as string] : [])].join('.');
  throw new BadRequestException({
    statusCode: 400,
    code: 'REQUEST_INVALID',
    message: first?.message ?? 'Richiesta non valida.',
    ...(field ? { field } : {}),
    issues: result.error.issues.map((issue) => issue.message),
  });
}

/** 400 con il campo, per i controlli fatti dopo lo schema (per esempio la configurazione della strada). */
export const fieldInvalid = (field: string, message: string) =>
  new BadRequestException({ statusCode: 400, code: 'REQUEST_INVALID', message, field, issues: [message] });
