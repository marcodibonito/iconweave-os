import type { INestApplication } from '@nestjs/common';
import { expenseGroupKey, loadCheck, type LoadCheck } from '@iconweave/core';
import type { SecurityApiScenarioDraft } from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { listApiRoutes, routeKey } from './route-inventory.js';
import { safeErrorText, type SecurityContext } from './security-context.js';
import { compareCoverage, TENANT_TABLES, TENANT_TARGETS, type ParamSource, type TenantTarget } from './tenant-isolation-targets.js';
import { seedTenantB } from './tenant-seed.js';

// T09, isolamento tra aziende (puntata 81): con la sessione dell'azienda A si chiama OGNI rotta con parametri, con gli
// identificativi dell'azienda B. Sono ammessi solo 404 e 422 (riferimento che per A non esiste); ogni altro esito fa
// fallire la prova, 400 compreso (corpo rifiutato prima del controllo dell'azienda: la rotta non è stata provata davvero).
// Le risposte non portano identificativi né nomi di B (salvo l'identificativo che la richiesta stessa conteneva) e alla
// fine i dati di B sono identici, riga per riga, a prima del giro.

const ALLOWED_STATUSES = new Set([404, 422]);
const DESCRIPTION =
  'Con la sessione dell’azienda A ogni rotta dell’API con parametri riceve gli identificativi dell’azienda B: solo 404 o 422, nessun dato di B nelle risposte, dati di B invariati.';

type Fingerprint = Map<string, string>;

/** Impronta di tutte le righe dell'azienda: per ogni tabella con `organization_id`, l'MD5 delle righe in ordine. */
export async function tenantFingerprint(ctx: SecurityContext, organizationId: string): Promise<Fingerprint> {
  const tables = await ctx.db.execute<{ table_name: string }>(sql`
    select c.table_name from information_schema.columns c join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'organization_id' and t.table_type = 'BASE TABLE'
    order by c.table_name`);
  const result: Fingerprint = new Map();
  for (const { table_name: table } of tables) {
    const rows = await ctx.db.execute<{ digest: string; n: number }>(sql`
      select md5(coalesce(string_agg(r::text, '|' order by r::text), '')) as digest, count(*)::int as n
      from ${sql.identifier(table)} r where r.organization_id = ${organizationId}`);
    result.set(table, `${rows[0]?.n ?? 0}:${rows[0]?.digest ?? ''}`);
  }
  const org = await ctx.db.execute<{ digest: string }>(sql`select md5(o::text) as digest from organizations o where o.id = ${organizationId}`);
  result.set('organizations', org[0]?.digest ?? '');
  return result;
}

async function rowId(ctx: SecurityContext, table: string, organizationId: string): Promise<string | null> {
  const rows = await ctx.db.execute<{ id: string }>(
    sql`select id::text as id from ${sql.identifier(table)} where organization_id = ${organizationId} limit 1`,
  );
  return rows[0]?.id ?? null;
}

async function resolve(ctx: SecurityContext, source: ParamSource): Promise<string | null> {
  if (source.kind === 'key') return source.value;
  if (source.kind === 'logical_action') {
    const rows = await ctx.db.execute<{ id: string }>(
      sql`select logical_action_id as id from external_action_ledger where organization_id = ${ctx.b.organizationId} limit 1`,
    );
    return rows[0]?.id ?? null;
  }
  if (source.kind === 'expense_group') {
    const [row] = await ctx.db.execute<{ entry_kind: 'transaction' | 'fee'; counterparty_name: string | null; remittance: string | null }>(
      sql`select t.entry_kind, t.counterparty_name, t.remittance from bank_transactions t
          join bank_transaction_classifications c on c.organization_id = t.organization_id and c.bank_transaction_id = t.id
          where t.organization_id = ${ctx.b.organizationId} limit 1`,
    );
    return row ? expenseGroupKey({ entryKind: row.entry_kind, counterpartyName: row.counterparty_name, remittance: row.remittance }) : null;
  }
  return rowId(ctx, source.table, ctx.b.organizationId);
}

/** Tutti gli identificativi delle righe di B: nessuno deve comparire in una risposta data ad A. */
async function tenantIds(ctx: SecurityContext): Promise<string[]> {
  const ids = new Set<string>();
  for (const table of TENANT_TABLES) {
    const rows = await ctx.db.execute<{ id: string }>(
      sql`select id::text as id from ${sql.identifier(table)} where organization_id = ${ctx.b.organizationId}`,
    );
    for (const row of rows) ids.add(row.id);
  }
  const actions = await ctx.db.execute<{ id: string }>(
    sql`select distinct logical_action_id as id from external_action_ledger where organization_id = ${ctx.b.organizationId}`,
  );
  for (const row of actions) ids.add(row.id);
  ids.add(ctx.b.organizationId);
  ids.add(ctx.b.userId);
  return [...ids];
}

export interface TenantIsolationOptions {
  app: INestApplication;
  ctx: SecurityContext;
  /** Contrassegno messo in ogni nome di B (cercato nelle risposte). */
  marker: string;
}

export async function runTenantIsolation({ app, ctx, marker }: TenantIsolationOptions): Promise<SecurityApiScenarioDraft> {
  const started = Date.now();
  const checks: LoadCheck[] = [];
  const notes: string[] = [];
  let cases = 0;
  try {
    const routes = listApiRoutes(app);
    const coverage = compareCoverage(routes, TENANT_TARGETS);
    checks.push(
      loadCheck('TENANT_ROUTES_CATALOGUED', 'Rotte con parametri senza voce nel catalogo della prova', 0, coverage.missing.length),
      loadCheck('TENANT_CATALOG_CURRENT', 'Voci del catalogo senza una rotta dell’API', 0, coverage.stale.length),
      loadCheck('TENANT_PARAMS_MATCH', 'Voci del catalogo con parametri diversi da quelli della rotta', 0, coverage.mismatched.length),
    );
    for (const key of [...coverage.missing, ...coverage.stale, ...coverage.mismatched].slice(0, 10)) notes.push(`Catalogo da aggiornare: ${key}`);

    await seedTenantB(ctx, marker);
    const before = await tenantFingerprint(ctx, ctx.b.organizationId);
    const ids = await tenantIds(ctx);
    const secrets = [marker, ctx.b.name];

    const withParams = routes.filter((route) => route.params.length > 0);
    const exempt = withParams.filter((route) => TENANT_TARGETS[routeKey(route)]?.kind === 'exempt');
    const unresolved: string[] = [];
    const wrongStatus: string[] = [];
    const leaking: string[] = [];
    for (const route of withParams) {
      const target: TenantTarget | undefined = TENANT_TARGETS[routeKey(route)];
      if (!target || target.kind === 'exempt') continue;
      let path = route.path;
      const used: string[] = [];
      let missing = false;
      for (const param of route.params) {
        const source = target.params[param];
        const value = source ? await resolve(ctx, source) : null;
        if (value === null) {
          missing = true;
          break;
        }
        used.push(value);
        path = path.replace(`:${param}`, encodeURIComponent(value));
      }
      if (missing) {
        unresolved.push(routeKey(route));
        continue;
      }
      cases += 1;
      const reply = await ctx.api(path, {
        method: route.method,
        ...(target.body === undefined ? (route.method === 'GET' ? {} : { body: {} }) : { body: target.body }),
      });
      if (!ALLOWED_STATUSES.has(reply.status)) {
        const code = (reply.json as { code?: unknown; field?: unknown } | null);
        wrongStatus.push(`${routeKey(route)} ⇒ ${reply.status}${typeof code?.code === 'string' ? ` ${code.code}` : ''}${typeof code?.field === 'string' ? ` (${code.field})` : ''}`);
      }
      const found = ids.filter((id) => !used.includes(id) && reply.text.includes(id)).length + secrets.filter((s) => reply.text.includes(s)).length;
      if (found > 0) leaking.push(routeKey(route));
    }
    const after = await tenantFingerprint(ctx, ctx.b.organizationId);
    const changed = [...before.keys()].filter((table) => before.get(table) !== after.get(table));

    checks.push(
      loadCheck('TENANT_TARGETS_RESOLVED', 'Rotte del catalogo senza un dato di B da usare', 0, unresolved.length),
      loadCheck('TENANT_ONLY_404_422', 'Rotte che hanno risposto ad A con un esito diverso da 404 o 422', 0, wrongStatus.length),
      loadCheck('TENANT_NO_DATA_IN_RESPONSES', 'Risposte ad A con identificativi o nomi di B', 0, leaking.length),
      loadCheck('TENANT_B_UNCHANGED', 'Tabelle con righe di B cambiate dopo il giro', 0, changed.length),
    );
    for (const key of unresolved.slice(0, 5)) notes.push(`Nessun dato di B per ${key}`);
    for (const line of wrongStatus.slice(0, 25)) notes.push(`Esito non ammesso: ${line}`);
    for (const key of leaking.slice(0, 5)) notes.push(`Dati di B nella risposta di ${key}`);
    for (const table of changed.slice(0, 5)) notes.push(`Righe di B cambiate in ${table}`);
    notes.push(
      `${withParams.length} rotte con parametri su ${routes.length}: ${cases} chiamate con dati veri di B, ${exempt.length} esenti perché hanno solo una chiave uguale per ogni azienda (gate, agente, compito), mai chiamate.`,
    );
    notes.push('Nelle risposte non conta l’identificativo che la richiesta stessa conteneva: ripeterlo non rivela nulla di B.');
    return { key: 'tenant_isolation', description: DESCRIPTION, cases, durationMs: Date.now() - started, error: null, checks, notes };
  } catch (error) {
    return {
      key: 'tenant_isolation',
      description: DESCRIPTION,
      cases,
      durationMs: Date.now() - started,
      error: safeErrorText(error),
      checks,
      notes,
    };
  }
}
