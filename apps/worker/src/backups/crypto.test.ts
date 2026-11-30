import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { BACKUP_HEADER_BYTES, BACKUP_TAG_BYTES } from '@iconweave/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BackupFailure, decryptToFile, encryptToFile, fileSha256 } from './crypto.js';

// Cifratura delle copie (T12): AES-256-GCM in streaming; file manomesso ⇒ FILE_TAMPERED, chiave diversa ⇒ KEY_MISMATCH,
// file assente ⇒ FILE_MISSING; nessun file in chiaro o parziale lasciato su disco.

let dir: string;
const key = randomBytes(32);
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'iw-backup-crypto-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const failure = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BackupFailure) return error.code;
    throw error;
  }
  throw new Error('nessun errore');
};

describe('cifratura', () => {
  it('cifra e decifra in streaming, file 600 senza resti `.part`, impronta del file cifrato', async () => {
    const plain = randomBytes(300_000);
    const path = join(dir, 'copia.iwbk');
    const result = await encryptToFile(Readable.from([plain.subarray(0, 1000), plain.subarray(1000)]), path, key);
    const encrypted = await readFile(path);
    expect(result.sizeBytes).toBe(encrypted.length);
    expect(result.sizeBytes).toBe(plain.length + BACKUP_HEADER_BYTES + BACKUP_TAG_BYTES);
    expect(await fileSha256(path)).toBe(result.sha256);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readdir(dir)).toEqual(['copia.iwbk']);
    // il testo in chiaro non compare nel file
    expect(encrypted.includes(plain.subarray(5000, 5064))).toBe(false);
    const out = join(dir, 'chiaro.dump');
    await decryptToFile(path, out, key);
    expect((await readFile(out)).equals(plain)).toBe(true);
    expect((await stat(out)).mode & 0o777).toBe(0o600);
  });

  it('copia vuota: si cifra e si verifica', async () => {
    const path = join(dir, 'vuota.iwbk');
    await encryptToFile(Readable.from([]), path, key);
    await decryptToFile(path, join(dir, 'out'), key);
    expect((await readFile(join(dir, 'out'))).length).toBe(0);
  });

  it('un byte cambiato ⇒ FILE_TAMPERED, senza lasciare il file in chiaro', async () => {
    const path = join(dir, 'copia.iwbk');
    await encryptToFile(Readable.from([Buffer.from('dati del database '.repeat(1000))]), path, key);
    const bytes = await readFile(path);
    for (const position of [BACKUP_HEADER_BYTES + 10, bytes.length - 3, 5]) {
      const tampered = Buffer.from(bytes);
      tampered[position] = (tampered[position] ?? 0) ^ 0xff;
      await writeFile(path, tampered);
      expect(await failure(decryptToFile(path, join(dir, 'out'), key))).toMatch(/FILE_TAMPERED|KEY_MISMATCH/);
      await expect(stat(join(dir, 'out'))).rejects.toThrow();
    }
    // cambiato nel testo cifrato: proprio FILE_TAMPERED
    const tampered = Buffer.from(bytes);
    tampered[BACKUP_HEADER_BYTES + 1] = (tampered[BACKUP_HEADER_BYTES + 1] ?? 0) ^ 1;
    await writeFile(path, tampered);
    expect(await failure(decryptToFile(path, join(dir, 'out'), key))).toBe('FILE_TAMPERED');
    // troncato
    await writeFile(path, bytes.subarray(0, 20));
    expect(await failure(decryptToFile(path, join(dir, 'out'), key))).toBe('FILE_TAMPERED');
  });

  it('chiave diversa ⇒ KEY_MISMATCH; file assente ⇒ FILE_MISSING', async () => {
    const path = join(dir, 'copia.iwbk');
    await encryptToFile(Readable.from([Buffer.from('x')]), path, key);
    expect(await failure(decryptToFile(path, join(dir, 'out'), randomBytes(32)))).toBe('KEY_MISMATCH');
    expect(await failure(decryptToFile(join(dir, 'manca.iwbk'), join(dir, 'out'), key))).toBe('FILE_MISSING');
    expect(await failure(fileSha256(join(dir, 'manca.iwbk')))).toBe('FILE_MISSING');
  });

  it('errore della sorgente: nessun file lasciato, l’errore della sorgente arriva al chiamante', async () => {
    const path = join(dir, 'copia.iwbk');
    const source = new Readable({
      read() {
        this.destroy(new Error('pg_dump caduto'));
      },
    });
    await expect(encryptToFile(source, path, key)).rejects.toThrow('pg_dump caduto');
    expect(await readdir(dir)).toEqual([]);
  });

  it('un file che esiste già non si sovrascrive', async () => {
    const path = join(dir, 'copia.iwbk');
    await writeFile(`${path}.part`, 'altro');
    expect(await failure(encryptToFile(Readable.from([Buffer.from('x')]), path, key).catch((error: unknown) => {
      throw error instanceof BackupFailure ? error : new BackupFailure('ENCRYPTION_FAILED');
    }))).toBe('ENCRYPTION_FAILED');
  });
});
