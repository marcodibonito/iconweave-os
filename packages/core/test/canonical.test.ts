import { describe, expect, it } from 'vitest';
import { CanonicalJsonError, canonicalJson, idempotencyKey, payloadHash } from '../src/index.js';

describe('JSON canonico', () => {
  it('ordina le chiavi in modo stabile, a ogni profondità', () => {
    const a = { b: 1, a: { d: [3, { z: 1, y: 2 }], c: 'x' } };
    const b = { a: { c: 'x', d: [3, { y: 2, z: 1 }] }, b: 1 };
    expect(canonicalJson(a)).toBe('{"a":{"c":"x","d":[3,{"y":2,"z":1}]},"b":1}');
    expect(canonicalJson(a)).toBe(canonicalJson(b));
  });

  it("l'ordine degli elementi di una lista conta", () => {
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });

  it('le chiavi si ordinano per punto di codice, non secondo la lingua', () => {
    expect(canonicalJson({ b: 1, B: 2, á: 3, a: 4 })).toBe('{"B":2,"a":4,"b":1,"á":3}');
  });

  it('rifiuta i valori senza rappresentazione JSON univoca', () => {
    expect(() => canonicalJson({ a: undefined })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ a: Number.NaN })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ a: Number.POSITIVE_INFINITY })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ a: new Date(0) })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ a: 1n })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson([undefined])).toThrow(CanonicalJsonError);
  });

  it('rifiuta i riferimenti circolari', () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(() => canonicalJson(loop)).toThrow(CanonicalJsonError);
  });

  it('-0 e 0 hanno la stessa forma', () => {
    expect(canonicalJson({ a: -0 })).toBe(canonicalJson({ a: 0 }));
  });
});

describe('hash del payload e chiave di idempotenza', () => {
  it("l'hash è SHA-256 esadecimale e non dipende dall'ordine delle chiavi", () => {
    const h = payloadHash({ to: ['a@example.test'], subject: 'Ciao' });
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(payloadHash({ subject: 'Ciao', to: ['a@example.test'] })).toBe(h);
    expect(payloadHash({ subject: 'Ciao!', to: ['a@example.test'] })).not.toBe(h);
  });

  it('la chiave dipende da azienda, azione logica, operazione e payload', () => {
    const base = { organizationId: 'org-1', logicalActionId: 'azione-1', operationType: 'op.a', payloadHash: 'a'.repeat(64) };
    const key = idempotencyKey(base);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(idempotencyKey({ ...base })).toBe(key);
    expect(idempotencyKey({ ...base, organizationId: 'org-2' })).not.toBe(key);
    expect(idempotencyKey({ ...base, logicalActionId: 'azione-2' })).not.toBe(key);
    expect(idempotencyKey({ ...base, operationType: 'op.b' })).not.toBe(key);
    expect(idempotencyKey({ ...base, payloadHash: 'b'.repeat(64) })).not.toBe(key);
  });
});
