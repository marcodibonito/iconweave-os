import { randomUUID } from 'node:crypto';
import { payloadHash } from '@iconweave/core';
import postgres from 'postgres';

// Aiuto delle prove del riscontro dell'audit: rapporti completati ed eventi dell'audit scritti direttamente, con date
// scelte e anche alterati, cosa che i trigger impediscono. Connessione a parte con i trigger e le chiavi esterne spenti
// (`session_replication_role = replica`), SOLO su un database usa e getta: i CHECK restano attivi. Mai in produzione.

export interface RawReport {
  organizationId: string;
  agentId: string;
  userId: string;
  taskKey: string;
  finishedAt: Date;
  facts: unknown;
  output: unknown;
  /** Impronta da salvare; predefinita quella giusta dei dati. */
  inputHash?: string;
  agentTaskId?: string;
  status?: 'completed' | 'queued';
}

export interface RawWriter {
  reports(rows: readonly RawReport[]): Promise<string[]>;
  approvalEvent(row: { organizationId: string; userId: string; kind: string; at: Date; approvalId?: string }): Promise<void>;
  close(): Promise<void>;
}

export async function rawWriter(url: string): Promise<RawWriter> {
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  const [current] = await sql`select current_database() as name`;
  if (!/^iconweave_test_[0-9a-f]{12}$/.test(current?.name as string)) throw new Error('Solo su un database usa e getta');
  await sql`set session_replication_role = replica`;
  return {
    async reports(rows) {
      const values = rows.map((row) => {
        const completed = row.status !== 'queued';
        const before = new Date(row.finishedAt.getTime() - 60_000);
        return {
          id: randomUUID(),
          organization_id: row.organizationId,
          agent_id: row.agentId,
          task_key: row.taskKey,
          status: completed ? 'completed' : 'queued',
          requested_by: row.userId,
          requested_at: before,
          started_at: completed ? before : null,
          finished_at: completed ? row.finishedAt : null,
          input: completed ? sql.json(row.facts as never) : null,
          input_hash: completed ? (row.inputHash ?? payloadHash(row.facts)) : null,
          output: completed ? sql.json(row.output as never) : null,
          output_checks: completed ? sql.json({}) : null,
          model_entry_id: completed ? randomUUID() : null,
          model_call_ids: completed ? [randomUUID()] : [],
          region: completed ? 'local' : null,
          forced: completed ? false : null,
          estimated_cost: completed ? '0.0000' : null,
          currency: completed ? 'EUR' : null,
          agent_task_id: row.agentTaskId ?? null,
        };
      });
      for (let from = 0; from < values.length; from += 200) await sql`insert into agent_reports ${sql(values.slice(from, from + 200) as never)}`;
      return values.map((value) => value.id);
    },
    async approvalEvent({ organizationId, userId, kind, at, approvalId }) {
      const agent = kind === 'approval_requested';
      const system = kind === 'approval_expired' || kind === 'approval_consumed';
      await sql`insert into audit_events ${sql({
        organization_id: organizationId,
        kind,
        actor_kind: agent ? 'agent' : system ? 'system' : 'owner',
        agent_key: agent ? 'cfo' : null,
        actor_user_id: agent || system ? null : userId,
        reason: 'Prova',
        approval_id: approvalId ?? randomUUID(),
        created_at: at,
      } as never)}`;
    },
    close: () => sql.end(),
  };
}
