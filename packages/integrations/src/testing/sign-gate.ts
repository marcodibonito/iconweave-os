import { type Database, sql } from '@iconweave/database';

/**
 * Solo per le prove: un verbale di gate con il minimo indispensabile (nella realtà lo firma il proprietario dall'API, che
 * fotografa le evidenze). Versione successiva all'ultima; `reviewOn` e `delegationUntil` in AAAA-MM-GG.
 */
export async function signGateForTests(
  db: Pick<Database, 'execute'>,
  input: { organizationId: string; userId: string; gateKey: string; decision: 'go' | 'go_limited' | 'no_go'; reviewOn: string; delegationUntil?: string | null },
): Promise<void> {
  const snapshot = JSON.stringify({ gateKey: input.gateKey, facts: {}, evidence: [] });
  await db.execute(sql`
    insert into gate_decisions (organization_id, gate_key, version, decision, released_version, owner_name, review_on, delegation_until,
      resubmit_conditions, reason, evidence_snapshot, evidence_hash, decided_by)
    select ${input.organizationId}::uuid, ${input.gateKey}, coalesce(max(version), 0) + 1, ${input.decision}, 'prova', 'Prova',
      ${input.reviewOn}::date, ${input.delegationUntil ?? null}::date, ${input.decision === 'no_go' ? 'Rifare la prova' : null}, 'Prova', ${snapshot}::jsonb,
      ${'0'.repeat(64)}, ${input.userId}::uuid
    from gate_decisions where organization_id = ${input.organizationId}::uuid and gate_key = ${input.gateKey}`);
}
