import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, hotp, matchTotp, totp, totpStep } from './totp.js';

// Chiave dei vettori di prova delle RFC 4226 e 6238 (SHA-1): "12345678901234567890".
const rfcKey = Buffer.from('12345678901234567890', 'ascii');

describe('HOTP (RFC 4226, appendice D)', () => {
  const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  it.each(expected.map((code, counter) => [counter, code] as const))('contatore %i → %s', (counter, code) => {
    expect(hotp(rfcKey, counter)).toBe(code);
  });
});

describe('TOTP (RFC 6238, appendice B, SHA-1, 8 cifre)', () => {
  const vectors: ReadonlyArray<readonly [number, string]> = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ];
  it.each(vectors)('tempo %i → %s', (seconds, code) => {
    expect(totp(rfcKey, totpStep(seconds * 1000), 8)).toBe(code);
  });

  it('il passo è di 30 secondi', () => {
    expect(totpStep(0)).toBe(0);
    expect(totpStep(29_999)).toBe(0);
    expect(totpStep(30_000)).toBe(1);
  });
});

describe('base32 (RFC 4648)', () => {
  it('codifica e decodifica i vettori della RFC', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
    expect(base32Decode('mzxw 6ytb oi======').toString()).toBe('foobar');
  });

  it('rifiuta caratteri estranei', () => {
    expect(() => base32Decode('MZXW1')).toThrow(/base32/);
  });

  it('la chiave delle RFC in base32 dà gli stessi codici', () => {
    const secret = base32Encode(rfcKey);
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(totp(base32Decode(secret), totpStep(59_000), 8)).toBe('94287082');
  });
});

describe('verifica del codice con finestra ±1 passo', () => {
  const now = 1_794_566_000_000;
  const step = totpStep(now);

  it('accetta il passo corrente e restituisce il passo usato', () => {
    expect(matchTotp(rfcKey, totp(rfcKey, step), now)).toBe(step);
  });

  it('accetta il passo precedente e il successivo', () => {
    expect(matchTotp(rfcKey, totp(rfcKey, step - 1), now)).toBe(step - 1);
    expect(matchTotp(rfcKey, totp(rfcKey, step + 1), now)).toBe(step + 1);
  });

  it('rifiuta i codici fuori finestra', () => {
    expect(matchTotp(rfcKey, totp(rfcKey, step - 2), now)).toBeNull();
    expect(matchTotp(rfcKey, totp(rfcKey, step + 2), now)).toBeNull();
  });

  it('rifiuta codici malformati', () => {
    expect(matchTotp(rfcKey, '12345', now)).toBeNull();
    expect(matchTotp(rfcKey, 'abcdef', now)).toBeNull();
    expect(matchTotp(rfcKey, '1234567', now)).toBeNull();
  });
});
