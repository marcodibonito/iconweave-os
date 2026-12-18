import { readFileSync } from 'node:fs';
import { FIC_WRITE_ERROR_CODES, MAIL_SEND_ERROR_CODES } from '@iconweave/contracts';
import { FIC_DOCUMENT_CHANGED } from '@iconweave/core';
import { describe, expect, it } from 'vitest';

// Gli elenchi dei codici dell'invio e della scrittura su Fatture in Cloud (puntata 97) devono essere quelli che i due
// fornitori scrivono davvero: un codice nuovo nel fornitore va classificato, non perso in silenzio.

const codesIn = (path: string): string[] => {
  const source = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
  return [...new Set([...source.matchAll(/new ProviderError\(\s*'([A-Z_]+)'/g)].map((match) => match[1] as string))].sort();
};

describe('codici dei fornitori con credenziali proprie', () => {
  it('invio di email', () => {
    const written = codesIn('gmail/send-provider.ts');
    expect(written).toContain('UNAUTHORIZED');
    expect(written.filter((code) => !(MAIL_SEND_ERROR_CODES as readonly string[]).includes(code))).toEqual([]);
    expect([...MAIL_SEND_ERROR_CODES].sort()).toEqual(expect.arrayContaining(written));
  });

  it('scrittura su Fatture in Cloud (più il codice del piano)', () => {
    const written = codesIn('fatture-in-cloud/write-provider.ts');
    expect(written).toContain('UNAUTHORIZED');
    expect([...written, FIC_DOCUMENT_CHANGED].filter((code) => !(FIC_WRITE_ERROR_CODES as readonly string[]).includes(code))).toEqual([]);
  });
});
