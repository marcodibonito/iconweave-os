import { describe, expect, it } from 'vitest';
import {
  cleanGateGuideNotes,
  decodeGateGuideNotes,
  encodeGateGuideNotes,
  GATE_GUIDE_NOTES_MAX_LENGTH,
  gateGuideNotesKey,
  gateGuideNotesInsertedText,
  planGateGuideNotesInsert,
} from './gate-guide-notes';

// Note della guida al verbale (puntata 83): solo testi del proprietario, solo per le attestazioni del gate, lette come
// ostili; nel modulo solo nei campi delle note ancora vuoti.

const CODES = ['T01', 'T02', 'CRASH_X'] as const;

describe('note della guida', () => {
  it('salva solo le note non vuote dei codici ammessi, ripulite ai bordi, nell’ordine del catalogo', () => {
    const value = encodeGateGuideNotes('G1', { T02: '  seconda ', T01: 'prima', ALTRO: 'no', CRASH_X: '   ' }, CODES);
    expect(value).toBe(JSON.stringify({ v: 1, gate: 'G1', notes: { T01: 'prima', T02: 'seconda' } }));
    expect(encodeGateGuideNotes('G1', { T01: '  ' }, CODES)).toBeNull();
    expect(gateGuideNotesKey('G3')).toBe('iconweave:gate-guide-notes:G3');
  });

  it('una nota oltre i 500 caratteri o non testuale si scarta', () => {
    expect(cleanGateGuideNotes({ T01: 'a'.repeat(501), T02: 42 }, CODES)).toEqual({});
    expect(cleanGateGuideNotes({ T01: 'a'.repeat(500) }, CODES)).toEqual({ T01: 'a'.repeat(500) });
  });

  it('rilegge ciò che ha salvato', () => {
    const raw = encodeGateGuideNotes('G2', { T01: 'nota' }, CODES);
    expect(decodeGateGuideNotes(raw, 'G2', CODES)).toEqual({ gate: 'G2', notes: { T01: 'nota' } });
  });

  it('valori ostili ⇒ null, mai un’eccezione', () => {
    const hostile: unknown[] = [
      null,
      undefined,
      42,
      '',
      'non è json',
      '[]',
      'null',
      JSON.stringify({ v: 2, gate: 'G1', notes: { T01: 'x' } }),
      JSON.stringify({ v: 1, gate: 'G9', notes: { T01: 'x' } }),
      JSON.stringify({ v: 1, gate: 'G2', notes: { T01: 'x' } }),
      JSON.stringify({ v: 1, gate: 'G1', notes: { T01: 'x' }, extra: true }),
      JSON.stringify({ v: 1, gate: 'G1', notes: ['x'] }),
      JSON.stringify({ v: 1, gate: 'G1', notes: { ALTRO: 'x' } }),
      '{"v":1,"gate":"G1","notes":{"__proto__":{"T01":"x"}}}',
      JSON.stringify({ v: 1, gate: 'G1', notes: { T01: 'x'.repeat(GATE_GUIDE_NOTES_MAX_LENGTH) } }),
    ];
    for (const raw of hostile) expect(decodeGateGuideNotes(raw, 'G1', CODES), String(raw).slice(0, 60)).toBeNull();
  });

  it('il testo resta testo: markup e script non si interpretano, solo si conservano', () => {
    const raw = encodeGateGuideNotes('G1', { T01: '</textarea><script>alert(1)</script>' }, CODES);
    expect(decodeGateGuideNotes(raw, 'G1', CODES)?.notes.T01).toBe('</textarea><script>alert(1)</script>');
  });
});

describe('inserimento nel modulo', () => {
  it('solo nei campi vuoti; quelli già scritti restano come sono e si contano', () => {
    const plan = planGateGuideNotesInsert({ T01: 'dalla guida', T02: 'dalla guida 2' }, { T01: '', T02: 'scritta nel modulo' });
    expect(plan).toEqual({ insert: { T01: 'dalla guida' }, skipped: ['T02'] });
    expect(planGateGuideNotesInsert({ T01: 'x' }, { T01: '   ' }).insert).toEqual({ T01: 'x' });
  });

  it('la frase dice quante e che nessun «Attesto» è stato spuntato', () => {
    expect(gateGuideNotesInsertedText(2, 0)).toMatch(/Inserite 2 note.*Nessun «Attesto»/);
    expect(gateGuideNotesInsertedText(1, 1)).toMatch(/Una nota non è stata inserita/);
  });
});
