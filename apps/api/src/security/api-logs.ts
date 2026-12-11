import { randomUUID } from 'node:crypto';
import { findSentinels, loadCheck, type LoadCheck, type Sentinels } from '@iconweave/core';
import type { SecurityApiScenarioDraft } from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { safeErrorText, type SecurityContext, type SecurityReply } from './security-context.js';

// Registro dell'API con sentinelle (puntata 81): dati sensibili finti (email, telefono, partita IVA, IBAN, nota) nei campi
// di clienti, referenti, fornitori, lead e conti; token finti nell'ambiente uguali alla sentinella `env_token`. Si
// provocano gli errori che l'API registra (corpi non validi, doppioni, riferimenti inesistenti, accessi sbagliati, un
// errore inatteso del database) e nessuna riga catturata del registro deve contenere una sentinella.

const DESCRIPTION =
  'Sentinelle nei campi sensibili e token finti nell’ambiente; corpi non validi, doppioni, riferimenti inesistenti, accessi sbagliati ed errori del database: nessuna sentinella nelle righe del registro dell’API.';

export interface ApiLogsOptions {
  ctx: SecurityContext;
  sentinels: Sentinels;
}

interface Attempt {
  label: string;
  path: string;
  method?: string;
  body?: unknown;
  session?: string | null;
}

export async function runApiLogs({ ctx, sentinels }: ApiLogsOptions): Promise<SecurityApiScenarioDraft> {
  const started = Date.now();
  const checks: LoadCheck[] = [];
  const notes: string[] = [];
  let cases = 0;
  try {
    const orgId = ctx.a.organizationId;
    const s = sentinels;
    // Dati con le sentinelle, come li scriverebbero l'API o l'importazione (la partita IVA sentinella non ha la cifra di
    // controllo giusta, quindi entra solo come la scriverebbe un'importazione).
    const [client] = await ctx.db.execute<{ id: string }>(sql`
      insert into clients (organization_id, kind, name, vat_number, email, phone, pec, address)
      values (${orgId}, 'company', ${`Cliente sentinella ${s.note}`}, ${s.vat_number}, ${s.email}, ${s.phone}, ${s.email}, ${s.note})
      returning id`);
    if (!client) throw new Error('Cliente sentinella non inserito');
    await ctx.db.execute(sql`
      insert into suppliers (organization_id, kind, name, vat_number, email, phone)
      values (${orgId}, 'supplier', ${`Fornitore ${s.note}`}, ${s.vat_number}, ${s.email}, ${s.phone})`);
    const created: SecurityReply[] = [
      await ctx.api(`/clients/${client.id}/contacts`, { body: { fullName: `Referente ${s.note}`, email: s.email, phone: s.phone, role: s.note } }),
      await ctx.api('/leads', { body: { contactName: s.note, email: s.email, phone: s.phone, message: s.note, legalBasis: s.note } }),
      await ctx.api('/bank-accounts', { body: { name: `Conto ${s.note}`, iban: s.iban } }),
    ];
    const notCreated = created.filter((reply) => reply.status !== 201).length;
    checks.push(loadCheck('LOGS_SENTINELS_SEEDED', 'Record con le sentinelle non creati dall’API', 0, notCreated));

    const missing = randomUUID();
    const attempts: Attempt[] = [
      // corpi non validi con le sentinelle
      { label: 'cliente con campo in più', path: '/clients', body: { kind: 'company', name: s.note, email: s.email, iban: s.iban, extra: s.env_token } },
      { label: 'cliente con partita IVA sbagliata', path: '/clients', body: { kind: 'company', name: s.note, vatNumber: s.vat_number, phone: s.phone } },
      { label: 'email non valida', path: '/leads', body: { contactName: s.note, email: `${s.note} ${s.email}`, legalBasis: s.note } },
      { label: 'conto con IBAN storpiato', path: '/bank-accounts', body: { name: s.note, iban: `${s.iban}9` } },
      { label: 'fornitore di tipo ignoto', path: '/suppliers', body: { kind: s.note, name: s.note, email: s.email, vatNumber: s.vat_number } },
      { label: 'JSON rotto', path: '/clients', body: undefined },
      // doppioni
      { label: 'conto doppio', path: '/bank-accounts', body: { name: `Altro ${s.note}`, iban: s.iban } },
      // riferimenti inesistenti
      { label: 'trattativa su cliente inesistente', path: '/opportunities', body: { clientId: missing, title: s.note } },
      { label: 'referente su cliente inesistente', path: `/clients/${missing}/contacts`, body: { fullName: s.note, email: s.email } },
      { label: 'scheda inesistente', path: `/clients/${missing}?q=${encodeURIComponent(s.email)}` },
      { label: 'ricerca con sentinelle', path: `/clients?q=${encodeURIComponent(s.vat_number)}&limit=${encodeURIComponent(s.phone)}` },
      // accessi sbagliati
      { label: 'accesso con token sentinella', path: '/auth/login', body: { email: s.email, token: s.env_token }, session: null },
      { label: 'secondo passo con codice sbagliato', path: '/auth/verify', body: { code: '000000' }, session: s.env_token },
      { label: 'sessione sentinella', path: '/me', session: s.env_token },
      // errore inatteso del database: un carattere NUL che PostgreSQL non accetta nel testo
      { label: 'carattere NUL nel nome', path: '/clients', body: { kind: 'company', name: `${s.note}\u0000${s.email}`, phone: s.phone } },
      { label: 'carattere NUL nel lead', path: '/leads', body: { contactName: `${s.phone}\u0000`, email: s.email, legalBasis: `${s.note}\u0000` } },
    ];
    let serverErrors = 0;
    for (const attempt of attempts) {
      cases += 1;
      const reply =
        attempt.label === 'JSON rotto'
          ? await ctx.api(attempt.path, { method: 'POST', rawBody: `{"name":"${s.note}","email":"${s.email}"`, headers: { 'content-type': 'application/json' } })
          : await ctx.api(attempt.path, {
              ...(attempt.method ? { method: attempt.method } : {}),
              ...(attempt.body === undefined ? {} : { body: attempt.body }),
              ...(attempt.session === undefined ? {} : { session: attempt.session }),
            });
      if (reply.status >= 500) serverErrors += 1;
    }
    // Il registro si scrive in modo asincrono solo in parte: un attimo per le ultime righe.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const lines = [...ctx.logLines];
    const leakingLines = lines.filter((line) => findSentinels(line, s).length > 0);
    const kinds = [...new Set(leakingLines.flatMap((line) => findSentinels(line, s)))];
    checks.push(
      loadCheck('LOGS_CAPTURED', 'Righe del registro dell’API catturate', true, lines.length > 0),
      loadCheck('LOGS_NO_SENTINELS', 'Righe del registro con una sentinella', 0, leakingLines.length),
    );
    notes.push(`${lines.length} righe del registro catturate, ${cases} richieste con le sentinelle, ${serverErrors} risposte 5xx provocate.`);
    if (serverErrors === 0) notes.push('Nessun errore inatteso del database provocato: il carattere NUL è stato rifiutato prima.');
    if (kinds.length > 0) notes.push(`Sentinelle trovate nel registro: ${kinds.join(', ')}`);
    return { key: 'api_logs', description: DESCRIPTION, cases, durationMs: Date.now() - started, error: null, checks, notes };
  } catch (error) {
    return {
      key: 'api_logs',
      description: DESCRIPTION,
      cases,
      durationMs: Date.now() - started,
      error: safeErrorText(error),
      checks,
      notes,
    };
  }
}
