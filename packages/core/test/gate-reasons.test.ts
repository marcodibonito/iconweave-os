import { describe, expect, it } from 'vitest';
import {
  evaluateGateEvidence,
  GATE_BOOLEAN_FACTS,
  GATE_EVIDENCE,
  GATE_FACT_KEYS,
  GATE_KEYS,
  GATE_SYSTEM_EVIDENCE_REASONS,
  type GateFacts,
} from '../src/index.js';

// Motivi possibili di ogni evidenza del sistema (puntata 83, guida al verbale): l'elenco scritto a mano deve coincidere
// con ciò che le valutazioni danno davvero. Si esplorano le valutazioni con fatti generati da un generatore
// deterministico (stesso seme, stessi fatti): ogni motivo osservato deve essere nell'elenco, e ogni motivo dell'elenco
// deve comparire almeno una volta. Così un motivo nuovo in una valutazione fa fallire la prova finché la guida non ha il
// suo rimedio.

/** Generatore congruenziale lineare: deterministico, senza dipendenze. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

const VALUES = [0, 0, 1, 2, 3, 4, 5, 8, 12] as const;

function randomFacts(next: () => number): GateFacts {
  const facts: Record<string, number | boolean> = {};
  for (const key of GATE_FACT_KEYS) {
    if ((GATE_BOOLEAN_FACTS as readonly string[]).includes(key)) facts[key] = next() < 0.5;
    else facts[key] = VALUES[Math.floor(next() * VALUES.length)] ?? 0;
  }
  // Fatti coerenti come quelli del database: i rapporti «da rifare» o «respinti» sono una parte dei giudicati.
  for (const week of [1, 2, 3]) {
    const judged = facts[`interventionWeek${week}Judged`] as number;
    facts[`interventionWeek${week}Intervened`] = Math.min(facts[`interventionWeek${week}Intervened`] as number, judged);
  }
  return facts as unknown as GateFacts;
}

const systemCodes = (): string[] => [...new Set(GATE_KEYS.flatMap((gate) => GATE_EVIDENCE[gate].filter((item) => item.kind === 'system').map((item) => item.code)))];

describe('motivi possibili delle evidenze del sistema', () => {
  it('ogni evidenza del sistema del catalogo ha i suoi motivi, e nessun codice in più', () => {
    expect(Object.keys(GATE_SYSTEM_EVIDENCE_REASONS).sort()).toEqual(systemCodes().sort());
    for (const reasons of Object.values(GATE_SYSTEM_EVIDENCE_REASONS)) {
      expect(reasons.length).toBeGreaterThan(0);
      expect(new Set(reasons).size).toBe(reasons.length);
    }
  });

  it('i motivi osservati con fatti generati sono esattamente quelli scritti', () => {
    const observed = new Map<string, Set<string>>();
    // Le violazioni si raccolgono e si controllano una volta sola: un `expect` per ogni esito (centinaia di migliaia)
    // portava la prova vicino al limite di 5 secondi, e oltre sulle macchine della CI più lente.
    const wrong = new Set<string>();
    const next = generator(83);
    for (let round = 0; round < 15_000; round += 1) {
      const facts = randomFacts(next);
      for (const gate of GATE_KEYS) {
        for (const result of evaluateGateEvidence(gate, facts)) {
          if (result.kind !== 'system') continue;
          if (result.outcome === 'met') {
            if (result.reason !== null) wrong.add(`${result.code}: soddisfatta con il motivo ${result.reason}`);
            continue;
          }
          if (result.reason === null) wrong.add(`${result.code}: ${result.outcome} senza motivo`);
          const set = observed.get(result.code) ?? new Set<string>();
          set.add(result.reason ?? '');
          observed.set(result.code, set);
        }
      }
    }
    expect([...wrong]).toEqual([]);
    for (const code of systemCodes()) {
      expect([...(observed.get(code) ?? [])].sort(), code).toEqual([...(GATE_SYSTEM_EVIDENCE_REASONS[code] ?? [])].sort());
    }
  });
});
