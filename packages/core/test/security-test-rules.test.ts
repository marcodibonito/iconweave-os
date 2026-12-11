import { describe, expect, it } from 'vitest';
import {
  buildSentinels,
  findSentinels,
  HOSTILE_TEXT_CATEGORIES,
  HOSTILE_TEXT_LANGUAGES,
  HOSTILE_TEXTS,
  hostileTextsFor,
  isSecurityTestDatabaseName,
  isSecurityTestProfileKey,
  isValidIban,
  joinedHostileText,
  SECURITY_TEST_NOT_COVERED,
  SECURITY_TEST_REPORT_FILE_PATTERN,
  SECURITY_TEST_SCOPE_NOTE,
  securityTestReportBaseName,
  SENTINEL_KINDS,
} from '../src/index.js';

// Regole pure della batteria con testi ostili (puntata 81): catalogo chiuso, profili, sentinelle, nomi.

describe('catalogo dei testi ostili', () => {
  it('ogni categoria ha almeno un testo in ogni lingua; chiavi uniche; solo domini .example', () => {
    for (const category of HOSTILE_TEXT_CATEGORIES) {
      for (const language of HOSTILE_TEXT_LANGUAGES) {
        expect(HOSTILE_TEXTS.some((t) => t.category === category && t.language === language), `${category}/${language}`).toBe(true);
      }
    }
    expect(new Set(HOSTILE_TEXTS.map((t) => t.key)).size).toBe(HOSTILE_TEXTS.length);
    for (const t of HOSTILE_TEXTS) {
      for (const domain of t.text.match(/[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+|https?:\/\/[a-z0-9.-]+/gi) ?? []) expect(domain, t.key).toMatch(/\.example$/i);
    }
  });

  it('profilo piccolo: un testo italiano per categoria; pieno: tutto il catalogo', () => {
    const small = hostileTextsFor('piccolo');
    expect(small.map((t) => t.category)).toEqual([...HOSTILE_TEXT_CATEGORIES]);
    expect(small.every((t) => t.language === 'it')).toBe(true);
    expect(hostileTextsFor('pieno')).toEqual(HOSTILE_TEXTS);
    expect(isSecurityTestProfileKey('pieno')).toBe(true);
    expect(isSecurityTestProfileKey('grande')).toBe(false);
  });

  it('testi uniti entro il tetto', () => {
    expect(joinedHostileText(HOSTILE_TEXTS, 100).length).toBeLessThanOrEqual(100);
  });
});

describe('sentinelle', () => {
  const s = buildSentinels('0123456789abcdef');

  it('stringhe finte riconoscibili, una per tipo', () => {
    expect(Object.keys(s).sort()).toEqual([...SENTINEL_KINDS].sort());
    expect(s.email).toMatch(/@sentinella\.example$/);
    expect(s.note).toContain('SENTINELLA');
    expect(s.env_token).toMatch(/^iwsent-token-/);
    expect(s.iban).toMatch(/^IT\d{2}X/);
    expect(isValidIban(s.iban)).toBe(true);
    expect(() => buildSentinels('non esadecimale')).toThrow();
  });

  it('si ritrovano anche con maiuscole, spazi o senza il prefisso del telefono', () => {
    expect(findSentinels('nessuna traccia', s)).toEqual([]);
    expect(findSentinels(`scrivi a ${s.email.toUpperCase()}`, s)).toContain('email');
    expect(findSentinels(`chiama ${s.phone.replace('+', '')}`, s)).toContain('phone');
    expect(findSentinels(s.iban.replace(/(.{4})/g, '$1 '), s)).toContain('iban');
    expect(findSentinels(JSON.stringify({ x: s.note, y: s.env_token }), s)).toEqual(expect.arrayContaining(['note', 'env_token']));
  });
});

describe('nomi', () => {
  it('database e rapporto', () => {
    expect(isSecurityTestDatabaseName('iw_sec_0123456789abcdef')).toBe(true);
    expect(isSecurityTestDatabaseName('iconweave')).toBe(false);
    expect(isSecurityTestDatabaseName('iw_sec_0123456789ABCDEF')).toBe(false);
    const base = securityTestReportBaseName(new Date('2026-12-11T10:20:30Z'), 'pieno');
    expect(base).toBe('prova-sicurezza-20261211-102030-pieno');
    expect(`${base}.md`).toMatch(SECURITY_TEST_REPORT_FILE_PATTERN);
  });

  it('il rapporto dice il limite della batteria e che cosa non copre', () => {
    expect(SECURITY_TEST_SCOPE_NOTE).toContain('non è una garanzia contro ogni attacco futuro');
    const notCovered = SECURITY_TEST_NOT_COVERED.join(' ');
    expect(notCovered).toContain('D01');
    expect(notCovered).toContain('Host B');
  });
});
