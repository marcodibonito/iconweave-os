import { stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { backupKeyFingerprint, parseBackupKey, type BackupConfigIssue } from '@iconweave/core';

// Configurazione dei backup, letta SOLO dal worker (file `.env` della radice, mai dall'API né dall'interfaccia):
// - `BACKUP_ENCRYPTION_KEY`: 32 byte in base64, scritta da `pnpm backup:setup`. Mai nei log, nel database, negli errori;
//   fuori da qui ne esce solo l'impronta (i primi 8 byte di SHA-256), per riconoscere con quale chiave è cifrata una copia.
// - `BACKUP_DIR`: cartella assoluta FUORI dal repository (una copia del database dentro il progetto finirebbe in git o
//   nei file condivisi). Deve esistere: il worker non la crea, la rende solo 700.
// - `BACKUP_PG_DUMP_COMMAND` e `BACKUP_PG_RESTORE_COMMAND`: comandi come array JSON di argomenti (per esempio
//   `["pg_dump"]` o `["docker","exec","-i","-e","PGPASSWORD","iconweaveos-postgres-1","pg_dump"]`), eseguiti SENZA shell;
//   il worker aggiunge solo le opzioni (formato, utente, database). La password del database arriva al comando solo
//   nell'ambiente (`PGPASSWORD`), mai negli argomenti né nei log.
// I controlli che seguono il ripristino (migrazioni, tabelle, letture) usano il driver del database, non `psql`: per
// questo non serve un comando `psql`.

export interface BackupWorkerConfig {
  key: Buffer | null;
  keyFingerprint: string | null;
  dir: string | null;
  dumpCommand: string[] | null;
  restoreCommand: string[] | null;
  /** Problemi trovati, in un insieme chiuso: vuoto ⇒ configurato. Mai i valori. */
  issues: BackupConfigIssue[];
}

const value = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const raw = env[name]?.trim();
  return raw ? raw : null;
};

/** Comando come array JSON di stringhe non vuote, senza caratteri di controllo; altrimenti null. */
export function parseCommand(raw: string | null): string[] | null | 'invalid' {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return 'invalid';
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 20) return 'invalid';
  for (const item of parsed) {
    // eslint-disable-next-line no-control-regex
    if (typeof item !== 'string' || item.length === 0 || item.length > 300 || /[\u0000-\u001f]/.test(item)) return 'invalid';
  }
  return parsed as string[];
}

/** La cartella è dentro il progetto (o è il progetto stesso)? */
export function insideProject(dir: string, projectRoot: string): boolean {
  const rel = relative(resolve(projectRoot), resolve(dir));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Lettura sincrona: forma dei valori, senza toccare il disco. */
export function readBackupConfig(env: NodeJS.ProcessEnv, projectRoot: string): BackupWorkerConfig {
  const issues: BackupConfigIssue[] = [];
  const rawKey = value(env, 'BACKUP_ENCRYPTION_KEY');
  const key = rawKey === null ? null : parseBackupKey(rawKey);
  if (rawKey === null) issues.push('KEY_MISSING');
  else if (key === null) issues.push('KEY_INVALID');

  let dir = value(env, 'BACKUP_DIR');
  if (dir === null) issues.push('DIR_MISSING');
  else if (!isAbsolute(dir)) {
    issues.push('DIR_NOT_ABSOLUTE');
    dir = null;
  } else if (insideProject(dir, projectRoot)) {
    issues.push('DIR_INSIDE_PROJECT');
    dir = null;
  }

  const dump = parseCommand(value(env, 'BACKUP_PG_DUMP_COMMAND'));
  const restore = parseCommand(value(env, 'BACKUP_PG_RESTORE_COMMAND'));
  if (dump === null) issues.push('DUMP_COMMAND_MISSING');
  if (restore === null) issues.push('RESTORE_COMMAND_MISSING');
  if (dump === 'invalid' || restore === 'invalid') issues.push('COMMAND_INVALID');

  return {
    key: key ? Buffer.from(key) : null,
    keyFingerprint: key ? backupKeyFingerprint(key) : null,
    dir: dir === null ? null : resolve(dir),
    dumpCommand: Array.isArray(dump) ? dump : null,
    restoreCommand: Array.isArray(restore) ? restore : null,
    issues,
  };
}

/** Aggiunge il controllo sul disco: la cartella esiste ed è una cartella. */
export async function inspectBackupConfig(config: BackupWorkerConfig): Promise<BackupWorkerConfig> {
  if (config.dir === null) return config;
  try {
    const info = await stat(config.dir);
    if (info.isDirectory()) return config;
  } catch {
    // assente o non leggibile: come mancante
  }
  return { ...config, dir: null, issues: [...config.issues, 'DIR_MISSING'] };
}

const ISSUE_TEXT: Record<BackupConfigIssue, string> = {
  KEY_MISSING: 'manca BACKUP_ENCRYPTION_KEY (esegui pnpm backup:setup)',
  KEY_INVALID: 'BACKUP_ENCRYPTION_KEY non valida (32 byte in base64)',
  DIR_MISSING: 'BACKUP_DIR mancante o cartella inesistente',
  DIR_NOT_ABSOLUTE: 'BACKUP_DIR non è un percorso assoluto',
  DIR_INSIDE_PROJECT: 'BACKUP_DIR è dentro il repository',
  DUMP_COMMAND_MISSING: 'manca BACKUP_PG_DUMP_COMMAND',
  RESTORE_COMMAND_MISSING: 'manca BACKUP_PG_RESTORE_COMMAND',
  COMMAND_INVALID: 'un comando non è un array JSON di argomenti',
};

/** Riga di avvio: solo «configurati / non configurati» e perché, mai i valori (nemmeno la cartella). */
export function describeBackupConfig(config: BackupWorkerConfig): string {
  if (config.issues.length === 0) return `backup configurati (chiave ${config.keyFingerprint})`;
  return `backup non configurati (${config.issues.map((issue) => ISSUE_TEXT[issue]).join('; ')})`;
}
