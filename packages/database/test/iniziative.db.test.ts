import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PROPOSED_CONCURRENT_RESEARCH_CAP,
  PROPOSED_DAILY_INITIATIVE_CAP,
} from '../../governor/src/initiative-caps.js';
import {
  applyInitiativeTransition,
  countActiveResearch,
  countAutonomousInitiatives,
  createDatabase,
  type Database,
  type InitiativeContent,
  type InitiativeInsert,
  type InitiativeRow,
  insertInitiative,
  schema,
  sql as dsql,
  updateInitiativeContent,
  eq,
} from '../src/index.js';
import { seedOwner } from '../src/seed.js';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Registro delle iniziative e i due tetti (migrazione 0043), su PostgreSQL reale: forma dei campi, nascita in DRAFT,
// ciclo di vita imposto dal trigger, contenuto fermo dopo l'autorizzazione, requisiti dell'autorizzazione, consuntivo solo
// in COMPLETED e dal revisore, storia in sola aggiunta e obbligatoria, nessuna cancellazione, isolamento tra aziende,
// tetti dalla policy (3 e 2 se non indicati) anche in corsa (T11).

let testDb: TestDatabase;
let sql: postgres.Sql;
let db: Database;
let closeDb: () => Promise<void>;

interface Org {
  org: string;
  user: string;
}
let A: Org;
let B: Org;

const NOW = new Date('2026-11-22T09:00:00.000Z');

async function freshOrg(): Promise<Org> {
  const seeded = await seedOwner(db, {
    organizationName: `Azienda ${randomBytes(3).toString('hex')}`,
    email: `${randomBytes(4).toString('hex')}@example.test`,
    fullName: 'X',
  });
  return { org: seeded.organizationId, user: seeded.userId };
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 6, onnotice: () => undefined });
  const connection = createDatabase(testDb.url, { max: 6 });
  db = connection.db;
  closeDb = connection.close;
  A = await freshOrg();
  B = await freshOrg();
});

afterAll(async () => {
  await sql?.end();
  await closeDb?.();
  await testDb?.drop();
});

const READY: InitiativeContent = {
  title: 'Assistente per le offerte',
  objective: "Ridurre del 30% il tempo di preparazione di un'offerta entro marzo",
  responsibleAgentKey: 'rnd',
  evidence: [{ source: 'Tempi misurati su 10 offerte', certainty: 'fact', note: null }],
  risks: ['I dati del listino sono incompleti'],
  alternatives: ['Non fare nulla', 'Modello di offerta in un foglio', 'Assistente con il CMO'],
  maxCostEur: '1500.00',
  deadline: '2030-12-31',
  environment: 'Sandbox senza dati dei clienti',
  completionCriterion: 'Tre offerte preparate in meno di due ore',
  stopRule: 'Ci si ferma oltre 1500 € o se il tempo non scende dopo cinque offerte',
  leadId: null,
  opportunityId: null,
};

const ownerInput = (org: Org, overrides: Partial<InitiativeInsert> = {}): InitiativeInsert => ({
  ...READY,
  organizationId: org.org,
  origin: 'owner',
  kind: 'strategic',
  createdBy: org.user,
  now: NOW,
  ...overrides,
});

const create = (org: Org, overrides: Partial<InitiativeInsert> = {}) =>
  db.transaction((tx) => insertInitiative(tx, ownerInput(org, overrides)));

const autonomous = (org: Org, origin: 'ceo' | 'rnd', now: Date = NOW, kind: 'strategic' | 'research' = 'strategic') =>
  create(org, { origin, createdBy: null, now, kind });

/** Porta un'iniziativa allo stato indicato lungo il ciclo, con il proprietario come attore. */
async function advance(org: Org, row: InitiativeRow, path: readonly string[]): Promise<InitiativeRow> {
  let current = row;
  for (const to of path) {
    const reason = ['REJECTED', 'BLOCKED', 'CANCELLED'].includes(to) || (current.status === 'UNDER_REVIEW' && to === 'IN_PROGRESS') ? 'Motivo' : null;
    const report =
      to === 'COMPLETED'
        ? { outcome: 'goal_met', actualCostEur: '900.00', decision: 'stop', report: 'Obiettivo raggiunto.', reviewedBy: org.user }
        : undefined;
    const next = await db.transaction((tx) =>
      applyInitiativeTransition(tx, {
        organizationId: org.org,
        id: current.id,
        expectedVersion: current.version,
        from: current.status,
        to,
        reason,
        actor: { userId: org.user },
        report,
        now: NOW,
      }),
    );
    if (!next) throw new Error(`Transizione ${current.status} → ${to} non applicata`);
    current = next;
  }
  return current;
}

const TO_EVALUATING = ['PROPOSED', 'EVALUATING'] as const;
const TO_AUTHORIZED = [...TO_EVALUATING, 'AUTHORIZED'] as const;

async function setLimits(org: Org, limits: Record<string, unknown>) {
  const [last] = await sql`select coalesce(max(version), 0)::int as v from policy_versions where organization_id = ${org.org}`;
  await sql`insert into policy_versions ${sql({
    organization_id: org.org,
    version: (last?.v as number) + 1,
    document: sql.json({ capabilities: [], limits } as never),
    change_kind: 'restriction',
    actor_kind: 'owner',
    actor_user_id: org.user,
    reason: 'Prova',
  })}`;
}

/** Inserimento grezzo dentro una transazione (con la riga della storia, così il commit passa). */
async function rawInsert(org: Org, fields: Record<string, unknown>) {
  return sql.begin(async (tx) => {
    const [row] = await tx`insert into initiatives ${tx({
      organization_id: org.org,
      origin: 'owner',
      kind: 'strategic',
      title: 'Prova',
      objective: 'Obiettivo',
      responsible_agent_key: 'ceo',
      created_by: org.user,
      ...fields,
    })} returning id, version, status`;
    await tx`insert into initiative_transitions ${tx({
      organization_id: org.org,
      initiative_id: row?.id as string,
      version: 1,
      from_status: null,
      to_status: 'DRAFT',
      actor_user_id: org.user,
    })}`;
    return row as postgres.Row & { id: string };
  });
}

describe('forma dei campi', () => {
  it('origine, tipo e autore: un utente solo per il proprietario', async () => {
    await rejects(rawInsert(A, { origin: 'cfo', created_by: null }), /initiatives_origin_ck/);
    await rejects(rawInsert(A, { kind: 'altro' }), /initiatives_kind_ck/);
    await rejects(rawInsert(A, { origin: 'ceo' }), /initiatives_created_by_ck/);
    await rejects(rawInsert(A, { created_by: null }), /initiatives_created_by_ck/);
  });

  it('evidenze: oggetti con fonte, certezza e nota, al più 20', async () => {
    const bad = [
      [{ source: 'x', certainty: 'sure', note: null }],
      [{ source: '', certainty: 'fact', note: null }],
      [{ source: 'x', certainty: 'fact' }],
      [{ source: 'x', certainty: 'fact', note: null, extra: 1 }],
      [{ source: 'x', certainty: 'fact', note: '  ' }],
      ['testo'],
      { source: 'x' },
      Array.from({ length: 21 }, () => ({ source: 'x', certainty: 'fact', note: null })),
    ];
    for (const evidence of bad) {
      await rejects(rawInsert(A, { evidence: sql.json(evidence as never) }), /initiatives_evidence_ck/);
    }
    const ok = await rawInsert(A, { evidence: sql.json([{ source: 'Fonte', certainty: 'inference', note: 'Nota' }] as never) });
    expect(ok.status).toBe('DRAFT');
  });

  it('rischi e alternative: testi non vuoti, al più 10 da 500; costo massimo maggiore di zero; testi entro i tetti', async () => {
    await rejects(rawInsert(A, { risks: sql.json(['']) }), /initiatives_risks_ck/);
    await rejects(rawInsert(A, { risks: sql.json([1] as never) }), /initiatives_risks_ck/);
    await rejects(rawInsert(A, { alternatives: sql.json(Array.from({ length: 11 }, () => 'a')) }), /initiatives_alternatives_ck/);
    await rejects(rawInsert(A, { alternatives: sql.json(['x'.repeat(501)]) }), /initiatives_alternatives_ck/);
    await rejects(rawInsert(A, { max_cost_eur: '0' }), /initiatives_max_cost_ck/);
    await rejects(rawInsert(A, { title: 'x'.repeat(201) }), /initiatives_title_ck/);
    await rejects(rawInsert(A, { stop_rule: ' ' }), /initiatives_stop_rule_ck/);
  });

  it('nasce DRAFT alla versione 1, senza consuntivo', async () => {
    await rejects(rawInsert(A, { status: 'PROPOSED' }), /nasce DRAFT/);
    await rejects(rawInsert(A, { version: 2 }), /nasce DRAFT/);
    await rejects(rawInsert(A, { outcome: 'goal_met' }), /initiatives_completion_ck/);
  });

  it('una creazione senza la sua riga di storia non arriva al commit', async () => {
    await rejects(
      sql.begin(async (tx) => {
        await tx`insert into initiatives ${tx({
          organization_id: A.org,
          origin: 'owner',
          kind: 'strategic',
          title: 'Senza storia',
          objective: 'Obiettivo',
          responsible_agent_key: 'ceo',
          created_by: A.user,
        })}`;
      }),
    /initiatives_transition_recorded/,
    );
  });
});

describe('isolamento tra aziende', () => {
  it('responsabile, lead, trattativa e autore della stessa azienda', async () => {
    const [lead] = await sql`insert into leads ${sql({ organization_id: B.org, source: 'manual', received_at: new Date(), legal_basis: 'prova' })} returning id`;
    await rejects(create(A, { leadId: lead?.id as string }), /initiatives_lead_id_fkey/);
    await rejects(create(A, { responsibleAgentKey: 'nessuno' }), /initiatives_responsible_fkey/);
    await rejects(create(A, { createdBy: B.user }), /initiatives_created_by_fkey/);
    const [ownLead] = await sql`insert into leads ${sql({ organization_id: A.org, source: 'manual', received_at: new Date(), legal_basis: 'prova' })} returning id`;
    const linked = await create(A, { leadId: ownLead?.id as string });
    expect(linked.leadId).toBe(ownLead?.id);
  });
});

describe('ciclo di vita', () => {
  it('il percorso completo, con la storia una riga per cambio di stato', async () => {
    const row = await create(A);
    const done = await advance(A, row, [...TO_AUTHORIZED, 'IN_PROGRESS', 'UNDER_REVIEW', 'IN_PROGRESS', 'BLOCKED', 'IN_PROGRESS', 'UNDER_REVIEW', 'COMPLETED']);
    expect(done).toMatchObject({ status: 'COMPLETED', version: 11, outcome: 'goal_met', reviewedBy: A.user });
    const history = await sql`select version, from_status, to_status, reason from initiative_transitions
      where initiative_id = ${row.id} order by version`;
    expect(history.map((h) => [h.version, h.from_status, h.to_status])).toEqual([
      [1, null, 'DRAFT'],
      [2, 'DRAFT', 'PROPOSED'],
      [3, 'PROPOSED', 'EVALUATING'],
      [4, 'EVALUATING', 'AUTHORIZED'],
      [5, 'AUTHORIZED', 'IN_PROGRESS'],
      [6, 'IN_PROGRESS', 'UNDER_REVIEW'],
      [7, 'UNDER_REVIEW', 'IN_PROGRESS'],
      [8, 'IN_PROGRESS', 'BLOCKED'],
      [9, 'BLOCKED', 'IN_PROGRESS'],
      [10, 'IN_PROGRESS', 'UNDER_REVIEW'],
      [11, 'UNDER_REVIEW', 'COMPLETED'],
    ]);
    expect(history[6]?.reason).toBe('Motivo');
  });

  it('transizioni fuori dal ciclo rifiutate dal database', async () => {
    const row = await create(A);
    for (const status of ['AUTHORIZED', 'IN_PROGRESS', 'COMPLETED', 'EVALUATING']) {
      await rejects(sql`update initiatives set status = ${status}, version = 2 where id = ${row.id}`, /non ammessa/);
    }
  });

  it('ogni modifica alza la versione di uno; azienda, origine e tipo non cambiano', async () => {
    const row = await create(A);
    await rejects(sql`update initiatives set title = 'Nuovo', version = 3 where id = ${row.id}`, /alza la versione/);
    await rejects(sql`update initiatives set title = 'Nuovo' where id = ${row.id}`, /alza la versione/);
    await rejects(sql`update initiatives set kind = 'research', version = 2 where id = ${row.id}`, /non cambiano/);
    await rejects(sql`update initiatives set origin = 'ceo', created_by = null, version = 2 where id = ${row.id}`, /non cambiano/);
  });

  it('un cambio di stato senza la riga di storia non arriva al commit; con la riga sbagliata nemmeno', async () => {
    const row = await create(A);
    await rejects(sql`update initiatives set status = 'PROPOSED', version = 2 where id = ${row.id}`, /initiatives_transition_recorded/);
    await rejects(
      sql.begin(async (tx) => {
        await tx`update initiatives set status = 'PROPOSED', version = 2 where id = ${row.id}`;
        await tx`insert into initiative_transitions ${tx({
          organization_id: A.org, initiative_id: row.id, version: 2, from_status: 'DRAFT', to_status: 'EVALUATING', actor_user_id: A.user,
        })}`;
      }),
    /non combacia/,
    );
    await rejects(
      sql.begin(async (tx) => {
        await tx`update initiatives set status = 'PROPOSED', version = 2 where id = ${row.id}`;
        await tx`insert into initiative_transitions ${tx({
          organization_id: A.org, initiative_id: row.id, version: 2, from_status: 'EVALUATING', to_status: 'PROPOSED', actor_user_id: A.user,
        })}`;
      }),
    /initiatives_transition_recorded/,
    );
  });

  it('il contenuto si modifica in DRAFT, PROPOSED ed EVALUATING; dopo l\'autorizzazione è fermo', async () => {
    const row = await create(A);
    const edited = await db.transaction((tx) =>
      updateInitiativeContent(tx, { organizationId: A.org, id: row.id, expectedVersion: 1, changes: { title: 'Titolo nuovo' }, now: NOW }),
    );
    expect(edited).toMatchObject({ title: 'Titolo nuovo', version: 2 });
    const stale = await db.transaction((tx) =>
      updateInitiativeContent(tx, { organizationId: A.org, id: row.id, expectedVersion: 1, changes: { title: 'Ancora' }, now: NOW }),
    );
    expect(stale).toBeUndefined();
    const evaluating = await advance(A, edited as InitiativeRow, TO_EVALUATING);
    const again = await db.transaction((tx) =>
      updateInitiativeContent(tx, { organizationId: A.org, id: row.id, expectedVersion: evaluating.version, changes: { risks: ['Nuovo rischio'] }, now: NOW }),
    );
    expect(again?.risks).toEqual(['Nuovo rischio']);
    const authorized = await advance(A, again as InitiativeRow, ['AUTHORIZED']);
    await rejects(
      db.transaction((tx) =>
        updateInitiativeContent(tx, { organizationId: A.org, id: row.id, expectedVersion: authorized.version, changes: { title: 'No' }, now: NOW }),
      ),
    /si modifica solo in DRAFT, PROPOSED o EVALUATING/,
    );
  });

  it('un cambio di stato non porta con sé modifiche al contenuto', async () => {
    const row = await create(A);
    await rejects(
      sql.begin(async (tx) => {
        await tx`update initiatives set status = 'PROPOSED', title = 'Di nascosto', version = 2 where id = ${row.id}`;
      }),
    /non cambia il contenuto/,
    );
  });

  it('per autorizzare: tre alternative, costo massimo, scadenza non passata, regola di arresto, criterio, evidenze', async () => {
    const lacks: Array<Partial<InitiativeInsert>> = [
      { alternatives: ['Una', 'Due'] },
      { maxCostEur: null },
      { deadline: null },
      { deadline: '2020-01-01' },
      { stopRule: null },
      { completionCriterion: null },
      { evidence: [] },
    ];
    for (const lack of lacks) {
      const row = await advance(A, await create(A, lack), TO_EVALUATING);
      await rejects(advance(A, row, ['AUTHORIZED']), /per autorizzare servono/);
    }
  });

  it('consuntivo solo in COMPLETED, completo, e la chiusura è del revisore', async () => {
    const review = await advance(A, await create(A), [...TO_AUTHORIZED, 'IN_PROGRESS', 'UNDER_REVIEW']);
    await rejects(
      sql.begin(async (tx) => {
        await tx`update initiatives set status = 'COMPLETED', version = ${review.version + 1} where id = ${review.id}`;
      }),
    /initiatives_completion_ck/,
    );
    await rejects(
      sql`update initiatives set outcome = 'goal_met', version = ${review.version + 1} where id = ${review.id}`,
    /initiatives_completion_ck|si modifica solo/,
    );
    const other = await freshOrgUserIn(A);
    await rejects(
      db.transaction((tx) =>
        applyInitiativeTransition(tx, {
          organizationId: A.org,
          id: review.id,
          expectedVersion: review.version,
          from: 'UNDER_REVIEW',
          to: 'COMPLETED',
          reason: null,
          actor: { userId: other },
          report: { outcome: 'stopped', actualCostEur: '0', decision: 'stop', report: 'Fermata.', reviewedBy: A.user },
          now: NOW,
        }),
      ),
    /chiude il revisore/,
    );
    const done = await advance(A, review, ['COMPLETED']);
    expect(done.completedAt).not.toBeNull();
  });

  it('gli stati finali sono immutabili; nessuna cancellazione', async () => {
    const cancelled = await advance(A, await create(A), ['CANCELLED']);
    await rejects(sql`update initiatives set title = 'x', version = ${cancelled.version + 1} where id = ${cancelled.id}`, /è finale/);
    await rejects(advance(A, cancelled, ['PROPOSED']), /è finale/);
    await rejects(sql`delete from initiatives where id = ${cancelled.id}`, /non si cancella/);
    const rejected = await advance(A, await create(A), [...TO_EVALUATING, 'REJECTED']);
    expect(rejected.status).toBe('REJECTED');
  });

  it('motivo obbligatorio per rifiuto, blocco, annullamento e revisione negativa', async () => {
    const row = await create(A);
    await rejects(
      db.transaction((tx) =>
        applyInitiativeTransition(tx, {
          organizationId: A.org, id: row.id, expectedVersion: 1, from: 'DRAFT', to: 'CANCELLED', reason: null, actor: { userId: A.user }, now: NOW,
        }),
      ),
    /initiative_transitions_reason_required_ck/,
    );
  });

  it('la storia non si modifica né si cancella; la creazione è dell\'autore', async () => {
    const row = await create(A);
    await rejects(sql`update initiative_transitions set reason = 'x' where initiative_id = ${row.id}`, /non si modifica/);
    await rejects(sql`delete from initiative_transitions where initiative_id = ${row.id}`, /non si modifica/);
    const auto = await autonomous(await freshOrg(), 'rnd');
    const [first] = await sql`select actor_user_id, actor_agent_key from initiative_transitions where initiative_id = ${auto.id}`;
    expect(first).toMatchObject({ actor_user_id: null, actor_agent_key: 'rnd' });
    await rejects(
      sql.begin(async (tx) => {
        const [r] = await tx`insert into initiatives ${tx({
          organization_id: A.org, origin: 'ceo', kind: 'strategic', title: 'x', objective: 'y', responsible_agent_key: 'ceo',
        })} returning id`;
        await tx`insert into initiative_transitions ${tx({
          organization_id: A.org, initiative_id: r?.id as string, version: 1, to_status: 'DRAFT', actor_agent_key: 'rnd',
        })}`;
      }),
    /la creazione è di chi l'ha creata/,
    );
  });
});

/** Un secondo utente della stessa azienda (per la prova del revisore). */
async function freshOrgUserIn(org: Org): Promise<string> {
  const [row] = await sql`insert into users ${sql({ organization_id: org.org, email: `${randomBytes(4).toString('hex')}@example.test`, full_name: 'Altro' })} returning id`;
  return row?.id as string;
}

describe('tetto giornaliero delle iniziative autonome (T11)', () => {
  it('le funzioni dei tetti valgono i valori proposti del Governor', async () => {
    const org = await freshOrg();
    const [row] = await sql`select initiatives_daily_cap(${org.org}) as daily, initiatives_research_cap(${org.org}) as research`;
    expect([row?.daily, row?.research]).toEqual([PROPOSED_DAILY_INITIATIVE_CAP, PROPOSED_CONCURRENT_RESEARCH_CAP]);
  });

  it('senza tetto nella policy: la quarta autonoma dello stesso giorno di Roma è rifiutata; il proprietario non conta', async () => {
    const org = await freshOrg();
    await autonomous(org, 'ceo');
    await autonomous(org, 'rnd');
    await create(org);
    await create(org);
    await autonomous(org, 'ceo');
    await rejects(autonomous(org, 'rnd'), /initiatives_daily_cap/);
    expect(await countAutonomousInitiatives(db, org.org, '2026-11-22')).toBe(3);
    // il giorno dopo a Roma (dalle 23:00 UTC del 22 novembre) c'è di nuovo posto; un attimo prima no
    await rejects(autonomous(org, 'ceo', new Date('2026-11-22T22:59:59.000Z')), /initiatives_daily_cap/);
    await autonomous(org, 'ceo', new Date('2026-11-22T23:00:00.000Z'));
    expect(await countAutonomousInitiatives(db, org.org, '2026-11-23')).toBe(1);
  });

  it('il tetto viene dalla versione più recente della policy; valori fuori da 1–20 non si salvano', async () => {
    const org = await freshOrg();
    await setLimits(org, { dailyInitiativeCap: 1 });
    await autonomous(org, 'ceo');
    await rejects(autonomous(org, 'rnd'), /tetto di 1/);
    for (const bad of [0, 21, 2.5, '3', null]) {
      await rejects(setLimits(org, { dailyInitiativeCap: bad }), /policy_versions_daily_initiative_cap_ck/);
    }
  });

  it('due creazioni in corsa con il tetto a 1: ne passa una sola', async () => {
    const org = await freshOrg();
    await setLimits(org, { dailyInitiativeCap: 1 });
    const results = await Promise.allSettled([
      db.transaction(async (tx) => {
        await insertInitiative(tx, ownerInput(org, { origin: 'ceo', createdBy: null }));
        await tx.execute(postgresSleep(0.2));
      }),
      db.transaction(async (tx) => {
        await tx.execute(postgresSleep(0.05));
        await insertInitiative(tx, ownerInput(org, { origin: 'rnd', createdBy: null }));
      }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await countAutonomousInitiatives(db, org.org, '2026-11-22')).toBe(1);
  });
});

describe('tetto della ricerca contemporanea (T11)', () => {
  it('senza tetto: la terza ricerca autorizzata è rifiutata; le strategiche non contano; una conclusa libera il posto', async () => {
    const org = await freshOrg();
    const r1 = await advance(org, await create(org, { kind: 'research' }), TO_AUTHORIZED);
    const r2 = await advance(org, await create(org, { kind: 'research' }), [...TO_AUTHORIZED, 'IN_PROGRESS', 'BLOCKED']);
    await advance(org, await create(org, { kind: 'strategic' }), TO_AUTHORIZED);
    const r3 = await advance(org, await create(org, { kind: 'research' }), TO_EVALUATING);
    await rejects(advance(org, r3, ['AUTHORIZED']), /initiatives_research_cap/);
    expect(await countActiveResearch(db, org.org)).toBe(2);
    // r2 bloccata conta ancora; r1 annullata libera il posto
    expect(r2.status).toBe('BLOCKED');
    await advance(org, r1, ['CANCELLED']);
    const row = await reload(r3.id);
    expect(row.status).toBe('EVALUATING');
    await advance(org, row, ['AUTHORIZED']);
    expect(await countActiveResearch(db, org.org)).toBe(2);
  });

  it('il tetto viene dalla policy; valori fuori da 1–10 non si salvano', async () => {
    const org = await freshOrg();
    await setLimits(org, { concurrentResearchCap: 1 });
    await advance(org, await create(org, { kind: 'research' }), TO_AUTHORIZED);
    const second = await advance(org, await create(org, { kind: 'research' }), TO_EVALUATING);
    await rejects(advance(org, second, ['AUTHORIZED']), /tetto di 1/);
    for (const bad of [0, 11, 1.5, '2']) {
      await rejects(setLimits(org, { concurrentResearchCap: bad }), /policy_versions_concurrent_research_cap_ck/);
    }
  });

  it('due autorizzazioni in corsa con il tetto a 1: ne passa una sola', async () => {
    const org = await freshOrg();
    await setLimits(org, { concurrentResearchCap: 1 });
    const a = await advance(org, await create(org, { kind: 'research' }), TO_EVALUATING);
    const b = await advance(org, await create(org, { kind: 'research' }), TO_EVALUATING);
    const authorize = (row: InitiativeRow, before: number, after: number) =>
      db.transaction(async (tx) => {
        if (before) await tx.execute(postgresSleep(before));
        await applyInitiativeTransition(tx, {
          organizationId: org.org, id: row.id, expectedVersion: row.version, from: 'EVALUATING', to: 'AUTHORIZED', reason: null,
          actor: { userId: org.user }, now: NOW,
        });
        if (after) await tx.execute(postgresSleep(after));
      });
    const results = await Promise.allSettled([authorize(a, 0, 0.2), authorize(b, 0.05, 0)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await countActiveResearch(db, org.org)).toBe(1);
  });
});

/** Il rifiuto atteso, cercato in tutta la catena delle cause (Drizzle avvolge l'errore di PostgreSQL). */
async function rejects(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  try {
    await promise;
  } catch (error) {
    const messages: string[] = [];
    for (let current: unknown = error; current; current = (current as { cause?: unknown }).cause) {
      messages.push(String((current as { message?: unknown }).message ?? current));
    }
    expect(messages.join(' | ')).toMatch(pattern);
    return;
  }
  throw new Error(`Atteso un rifiuto ${String(pattern)}, ma è riuscito`);
}

const postgresSleep = (seconds: number) => dsql`select pg_sleep(${seconds})`;

async function reload(id: string): Promise<InitiativeRow> {
  const [row] = await db.select().from(schema.initiatives).where(eq(schema.initiatives.id, id));
  if (!row) throw new Error('Iniziativa sparita');
  return row;
}
