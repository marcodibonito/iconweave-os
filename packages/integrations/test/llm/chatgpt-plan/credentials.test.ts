import { chmod, lstat, mkdir, readdir, readFile, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CHATGPT_DEFAULT_CREDENTIALS_FILE,
  checkCredentialsPath,
  chatGptCredentialsSchema,
  credentialsState,
  CredentialsWriteError,
  displayPath,
  HOST_ID_PATTERN,
  newHostId,
  readCredentialsFile,
  reauthorizationRecord,
  unregisteredCredentials,
  withCredentialsLock,
  writeCredentialsFile,
} from '../../../src/index.js';
import { delay, HOST_ID, tempDir, usableRecord } from './helpers.js';

// File delle credenziali di ChatGPT con l'abbonamento: percorso fuori dal progetto, permessi 700/600, scrittura
// atomica, lettura che rifiuta file aperti ad altri, blocco tra processi. Cartelle temporanee fuori dal repository.

const PROJECT_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));

let dir: string;
let cleanup: () => Promise<void>;
beforeEach(async () => {
  ({ dir, cleanup } = await tempDir());
});
afterEach(async () => {
  await cleanup();
});

describe('percorso', () => {
  it('predefinito ~/.config/iconweave/chatgpt-credentials.json, espanso nella cartella dell’utente', async () => {
    expect(CHATGPT_DEFAULT_CREDENTIALS_FILE).toBe('~/.config/iconweave/chatgpt-credentials.json');
    expect(await checkCredentialsPath('', PROJECT_ROOT, '/Users/prova')).toEqual({
      ok: true,
      path: '/Users/prova/.config/iconweave/chatgpt-credentials.json',
    });
    expect(await checkCredentialsPath(undefined, PROJECT_ROOT, '/Users/prova')).toMatchObject({ ok: true });
    expect(await checkCredentialsPath('~/segreti/c.json', PROJECT_ROOT, '/Users/prova')).toEqual({ ok: true, path: '/Users/prova/segreti/c.json' });
  });

  it('rifiuta un percorso dentro il progetto, relativo o che indica una cartella', async () => {
    expect(await checkCredentialsPath(join(PROJECT_ROOT, 'chatgpt.json'), PROJECT_ROOT)).toMatchObject({ ok: false, reason: /progetto/ });
    expect(await checkCredentialsPath(join(PROJECT_ROOT, 'apps/worker/x/../c.json'), PROJECT_ROOT)).toMatchObject({ ok: false });
    expect(await checkCredentialsPath(PROJECT_ROOT, PROJECT_ROOT)).toMatchObject({ ok: false });
    expect(await checkCredentialsPath('chatgpt.json', PROJECT_ROOT)).toMatchObject({ ok: false, reason: /assoluto/ });
    // il motivo non ripete il percorso
    const refused = await checkCredentialsPath(join(PROJECT_ROOT, 'segreto-nome.json'), PROJECT_ROOT);
    expect(JSON.stringify(refused)).not.toContain('segreto-nome');
  });

  it('rifiuta un collegamento simbolico che porta dentro il progetto', async () => {
    const link = join(dir, 'collegamento');
    await symlink(PROJECT_ROOT, link);
    expect(await checkCredentialsPath(join(link, 'c.json'), PROJECT_ROOT)).toMatchObject({ ok: false, reason: /progetto/ });
  });

  it('percorso da mostrare: la cartella dell’utente diventa ~', () => {
    expect(displayPath('/Users/prova/.config/iconweave/c.json', '/Users/prova')).toBe('~/.config/iconweave/c.json');
    expect(displayPath('/opt/iconweave/c.json', '/Users/prova')).toBe('/opt/iconweave/c.json');
  });
});

describe('contenuto', () => {
  it('identificativo dell’host: UUIDv4 generato una volta, formati ammessi', () => {
    const id = newHostId();
    expect(id).toMatch(/^urn:uuid:/);
    expect(HOST_ID_PATTERN.test(id)).toBe(true);
    expect(newHostId()).not.toBe(id);
    expect(HOST_ID_PATTERN.test('urn:ietf:params:oauth:jwk-thumbprint:sha-256:NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs')).toBe(true);
    expect(HOST_ID_PATTERN.test('did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK')).toBe(true);
    expect(HOST_ID_PATTERN.test('proprietario@example.test')).toBe(false);
    expect(HOST_ID_PATTERN.test('did:web:example.test')).toBe(false);
  });

  it('tre forme: non registrato, da riautorizzare, utilizzabile', () => {
    expect(credentialsState(unregisteredCredentials(HOST_ID))).toBe('unregistered');
    expect(credentialsState(usableRecord())).toBe('usable');
    const reauth = reauthorizationRecord(usableRecord());
    expect(reauth).toMatchObject({ client_id: 'oaiapp_finto_123', ext_agent_host_id: HOST_ID, access_token: null, refresh_token: null, id_token: null, reauthorization_required: true });
    expect(credentialsState(reauth)).toBe('reauthorization_required');
    expect(credentialsState(usableRecord({ scopes: ['openid', 'email'] }))).toBe('plan_not_granted');
  });

  it('forme incoerenti o pericolose rifiutate', () => {
    const bad = [
      { ...usableRecord(), client_id: 'dynamic_agent_client' },
      { ...usableRecord(), access_token: null },
      { ...usableRecord(), reauthorization_required: true },
      { ...unregisteredCredentials(HOST_ID), access_token: 'x' },
      { ...unregisteredCredentials(HOST_ID), reauthorization_required: true },
      { ...usableRecord(), ext_agent_host_id: 'proprietario@example.test' },
      { ...usableRecord(), token_type: 'MAC' },
      { ...usableRecord(), extra: 'campo in più' },
      { ...usableRecord(), access_token: 'con spazio' },
    ];
    for (const value of bad) expect(chatGptCredentialsSchema.safeParse(value).success).toBe(false);
  });
});

describe('scrittura atomica e permessi', () => {
  it('crea la cartella 700 e il file 600; nessun file temporaneo resta', async () => {
    const path = join(dir, 'iconweave', 'chatgpt-credentials.json');
    const record = usableRecord();
    await writeCredentialsFile(path, record);
    expect((await lstat(join(dir, 'iconweave'))).mode & 0o777).toBe(0o700);
    expect((await lstat(path)).mode & 0o777).toBe(0o600);
    expect(await readdir(join(dir, 'iconweave'))).toEqual(['chatgpt-credentials.json']);
    expect(await readCredentialsFile(path)).toEqual({ ok: true, record });
  });

  it('sostituisce il file di prima per intero; un record non valido non tocca nulla', async () => {
    const path = join(dir, 'c', 'f.json');
    await writeCredentialsFile(path, usableRecord());
    await writeCredentialsFile(path, usableRecord({ access_token: 'accesso-2', refresh_token: 'rinnovo-2' }));
    const read = await readCredentialsFile(path);
    expect(read.ok && read.record.refresh_token).toBe('rinnovo-2');
    const before = await readFile(path, 'utf8');
    await expect(writeCredentialsFile(path, { ...usableRecord(), access_token: null })).rejects.toBeInstanceOf(CredentialsWriteError);
    expect(await readFile(path, 'utf8')).toBe(before);
  });

  it('non scrive in una cartella esistente aperta ad altri (e non ne cambia i permessi)', async () => {
    const open = join(dir, 'aperta');
    await mkdir(open, { mode: 0o755 });
    await chmod(open, 0o755);
    await expect(writeCredentialsFile(join(open, 'f.json'), usableRecord())).rejects.toMatchObject({ code: 'DIRECTORY_PERMISSIONS' });
    expect((await lstat(open)).mode & 0o777).toBe(0o755);
    expect(await readdir(open)).toEqual([]);
  });
});

describe('lettura', () => {
  const prepared = async () => {
    const path = join(dir, 'c', 'f.json');
    await writeCredentialsFile(path, usableRecord());
    return path;
  };

  it('file mancante, file leggibile da altri, cartella aperta: rifiutati con il motivo', async () => {
    expect(await readCredentialsFile(join(dir, 'nessuno.json'))).toEqual({ ok: false, failure: 'MISSING' });
    const path = await prepared();
    await chmod(path, 0o644);
    expect(await readCredentialsFile(path)).toEqual({ ok: false, failure: 'FILE_PERMISSIONS' });
    await chmod(path, 0o640);
    expect(await readCredentialsFile(path)).toEqual({ ok: false, failure: 'FILE_PERMISSIONS' });
    await chmod(path, 0o600);
    await chmod(join(dir, 'c'), 0o755);
    expect(await readCredentialsFile(path)).toEqual({ ok: false, failure: 'DIRECTORY_PERMISSIONS' });
    await chmod(join(dir, 'c'), 0o700);
    expect(await readCredentialsFile(path)).toMatchObject({ ok: true });
  });

  it('collegamento simbolico e contenuto non valido rifiutati, senza ripetere il contenuto', async () => {
    const path = await prepared();
    const link = join(dir, 'c', 'link.json');
    await symlink(path, link);
    expect(await readCredentialsFile(link)).toEqual({ ok: false, failure: 'NOT_REGULAR_FILE' });
    const broken = join(dir, 'c', 'rotto.json');
    await writeFile(broken, '{"access_token": "segreto-che-non-deve-uscire"', { mode: 0o600 });
    const read = await readCredentialsFile(broken);
    expect(read).toEqual({ ok: false, failure: 'INVALID' });
    expect(JSON.stringify(read)).not.toContain('segreto');
  });
});

describe('blocco tra processi', () => {
  it('una sola sezione alla volta', async () => {
    const path = join(dir, 'c', 'f.json');
    let inside = 0;
    let max = 0;
    const run = () =>
      withCredentialsLock(
        path,
        async () => {
          inside += 1;
          max = Math.max(max, inside);
          await delay(20);
          inside -= 1;
        },
        { pollMs: 5 },
      );
    await Promise.all([run(), run(), run()]);
    expect(max).toBe(1);
    expect(await readdir(join(dir, 'c'))).toEqual([]);
  });

  it('un blocco abbandonato si toglie dopo il tempo massimo', async () => {
    const path = join(dir, 'c', 'f.json');
    await mkdir(join(dir, 'c'), { mode: 0o700 });
    await writeFile(`${path}.lock`, '999999 vecchio\n', { mode: 0o600 });
    const old = new Date(Date.now() - 10 * 60_000);
    await utimes(`${path}.lock`, old, old);
    expect(await withCredentialsLock(path, async () => 'fatto', { pollMs: 5 })).toBe('fatto');
  });

  it('un blocco recente fa aspettare, poi rinuncia', async () => {
    const path = join(dir, 'c', 'f.json');
    await mkdir(join(dir, 'c'), { mode: 0o700 });
    await writeFile(`${path}.lock`, '1 adesso\n', { mode: 0o600 });
    await expect(withCredentialsLock(path, async () => 'mai', { pollMs: 5, waitMs: 50 })).rejects.toThrow(/Blocco/);
  });
});
