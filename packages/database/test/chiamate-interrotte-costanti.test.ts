import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODEL_CALL_INTERRUPTED_ERROR_CODE, MODEL_CALL_ORPHAN_AFTER_MINUTES_VALUE } from '@iconweave/contracts';
import { MODEL_CALL_INTERRUPTED_CODE, MODEL_CALL_MAX_DURATION_MS, MODEL_CALL_ORPHAN_AFTER_MINUTES } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import { migrationsFolder } from '../src/testing.js';

// Chiamate interrotte (puntata 106): le costanti dei contratti sono copie di quelle di core, e la migrazione 0084 ripete
// nel database la stessa soglia, lo stesso codice e lo stesso tetto della durata.
describe('chiamate interrotte: costanti uguali in core, contratti e database', () => {
  const migration = readFileSync(join(migrationsFolder, '0084_chiamate_interrotte.sql'), 'utf8');

  it('contratti = core', () => {
    expect(MODEL_CALL_INTERRUPTED_ERROR_CODE).toBe(MODEL_CALL_INTERRUPTED_CODE);
    expect(MODEL_CALL_ORPHAN_AFTER_MINUTES_VALUE).toBe(MODEL_CALL_ORPHAN_AFTER_MINUTES);
  });

  it('migrazione = core', () => {
    expect(migration).toContain(`create function model_call_orphan_after_minutes() returns integer language sql immutable as $$ select ${MODEL_CALL_ORPHAN_AFTER_MINUTES} $$;`);
    expect(migration).toContain(`new.error_code = '${MODEL_CALL_INTERRUPTED_CODE}'`);
    expect(migration.match(new RegExp(`error_code = '${MODEL_CALL_INTERRUPTED_CODE}',`, 'g'))).toHaveLength(2);
    expect(migration.match(new RegExp(`, ${MODEL_CALL_MAX_DURATION_MS}\\)::integer`, 'g'))).toHaveLength(2);
  });
});
