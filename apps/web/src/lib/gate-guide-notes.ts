// Note delle attestazioni scritte dal proprietario nella guida al verbale (puntata 83), e il loro passaggio al modulo.
//
// Scelta: `sessionStorage`, una chiave per gate. Le note sono testo libero lungo (fino a 500 caratteri ciascuna) e non
// vanno nell'indirizzo, che finisce nella cronologia, nei registri del server e nei rimandi. `sessionStorage` resta nella
// scheda del browser che le ha scritte: non parte verso il server, non passa ad altre schede e sparisce quando la scheda
// si chiude. Due clic espliciti, entrambi del proprietario: nella guida «Porta le note al modulo» le salva e apre il
// modulo; nel modulo «Inserisci le note della guida» le mette nei soli campi «Nota su …» ancora vuoti, senza spuntare
// nessun «Attesto» e senza toccare gli altri campi. Il modulo non le inserisce mai da solo. Il valore letto si tratta come
// ostile: forma sbagliata, gate diverso, codici che non sono attestazioni del gate, testi oltre il tetto ⇒ scartati.
// Logica pura, provata in gate-guide-notes.test.ts.
import { GATE_TEXT_LIMITS, type GateKeyValue, isGateKeyValue } from '@iconweave/contracts';

export const GATE_GUIDE_NOTES_VERSION = 1;

/** Tetto del valore salvato, controllato prima di leggerlo. */
export const GATE_GUIDE_NOTES_MAX_LENGTH = 40_000;

export const gateGuideNotesKey = (gate: GateKeyValue): string => `iconweave:gate-guide-notes:${gate}`;

export interface GateGuideNotes {
  gate: GateKeyValue;
  /** Nota per codice dell'attestazione, nell'ordine del catalogo. */
  notes: Record<string, string>;
}

/** Solo le note non vuote, con lo spazio tolto ai bordi, dei codici ammessi, nell'ordine dato. */
export function cleanGateGuideNotes(notes: Readonly<Record<string, unknown>>, allowedCodes: readonly string[]): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const code of allowedCodes) {
    if (!Object.hasOwn(notes, code)) continue;
    const value = notes[code];
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > GATE_TEXT_LIMITS.note) continue;
    clean[code] = trimmed;
  }
  return clean;
}

/** Il valore da salvare; null se non c'è nessuna nota. */
export function encodeGateGuideNotes(gate: GateKeyValue, notes: Readonly<Record<string, unknown>>, allowedCodes: readonly string[]): string | null {
  const clean = cleanGateGuideNotes(notes, allowedCodes);
  if (Object.keys(clean).length === 0) return null;
  return JSON.stringify({ v: GATE_GUIDE_NOTES_VERSION, gate, notes: clean });
}

/** Il valore salvato, letto come ostile: null se non è nella forma attesa o non ha note valide. */
export function decodeGateGuideNotes(raw: unknown, gate: GateKeyValue, allowedCodes: readonly string[]): GateGuideNotes | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > GATE_GUIDE_NOTES_MAX_LENGTH) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.join(',') !== 'gate,notes,v') return null;
  if (record.v !== GATE_GUIDE_NOTES_VERSION || !isGateKeyValue(record.gate) || record.gate !== gate) return null;
  const notes = record.notes;
  if (!notes || typeof notes !== 'object' || Array.isArray(notes)) return null;
  const clean = cleanGateGuideNotes(notes as Record<string, unknown>, allowedCodes);
  return Object.keys(clean).length === 0 ? null : { gate, notes: clean };
}

/**
 * Quali note mettere nel modulo: solo nei campi ancora vuoti; quelle con il campo già scritto restano fuori e si
 * contano, così la pagina lo dice.
 */
export function planGateGuideNotesInsert(
  notes: Readonly<Record<string, string>>,
  currentValues: Readonly<Record<string, string>>,
): { insert: Record<string, string>; skipped: string[] } {
  const insert: Record<string, string> = {};
  const skipped: string[] = [];
  for (const [code, note] of Object.entries(notes)) {
    if ((currentValues[code] ?? '').trim().length > 0) skipped.push(code);
    else insert[code] = note;
  }
  return { insert, skipped };
}

/** Frase della guida dopo il salvataggio, e del modulo quando trova note. */
export function gateGuideNotesFoundText(count: number): string {
  return count === 1
    ? 'Nella guida hai scritto una nota per un’attestazione di questo gate.'
    : `Nella guida hai scritto note per ${count} attestazioni di questo gate.`;
}

export function gateGuideNotesInsertedText(inserted: number, skipped: number): string {
  const first = inserted === 1 ? 'Inserita una nota nel campo «Nota su …».' : `Inserite ${inserted} note nei campi «Nota su …».`;
  if (skipped === 0) return `${first} Nessun «Attesto» è stato spuntato: le attestazioni le scegli tu.`;
  const second = skipped === 1 ? 'Una nota non è stata inserita perché il campo era già scritto.' : `${skipped} note non sono state inserite perché i campi erano già scritti.`;
  return `${first} ${second} Nessun «Attesto» è stato spuntato: le attestazioni le scegli tu.`;
}

export const GATE_GUIDE_NOTES_EXPLAIN =
  'Le note restano solo in questa scheda del browser, non partono verso il server e non finiscono nell’indirizzo; spariscono quando chiudi la scheda. Nel modulo le inserisci tu con un clic, nei soli campi delle note.';
