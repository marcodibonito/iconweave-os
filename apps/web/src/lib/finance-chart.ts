// Proporzioni per disegnare i grafici del cruscotto dell'amministrazione. Sono le sole operazioni sui numeri che
// l'interfaccia fa: altezza o larghezza di un segno rispetto agli altri della stessa serie. Non sono dati mostrati e non
// producono stati o giudizi: i numeri scritti in pagina restano le stringhe dell'API. Con zero, valori negativi, valori
// non numerici o serie vuote il disegno resta sensato (segni vuoti, mai NaN). Logica pura, provata in
// finance-chart.test.ts.

/** Valore numerico di un importo o di una percentuale dell'API, solo per disegnare; non numerico ⇒ 0. */
function drawable(value: string | number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : 0;
}

const round = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * Lunghezza di ogni segno da 0 a 1 sul massimo della serie (barre orizzontali o verticali tutte dallo stesso lato).
 * Negativi, zeri e valori non numerici ⇒ 0; serie tutta a zero ⇒ tutti 0.
 */
export function positiveRatios(values: ReadonlyArray<string | number | null | undefined>): number[] {
  const numbers = values.map((value) => Math.max(0, drawable(value)));
  const max = Math.max(0, ...numbers);
  return numbers.map((value) => (max > 0 ? round(value / max) : 0));
}

/** Segno di una serie con valori di entrambi i segni: frazione della propria zona (sopra o sotto la linea dello zero). */
export interface SignedBar {
  ratio: number;
  negative: boolean;
}

export interface SignedScale {
  /** Frazione dell'altezza sopra la linea dello zero (1 = nessun valore negativo; 0 = nessun valore positivo). */
  above: number;
  bars: SignedBar[];
}

/**
 * Scala con la linea dello zero: i positivi crescono verso l'alto nella zona sopra, i negativi verso il basso nella zona
 * sotto, entrambi sulla stessa unità (la zona più alta è quella del valore più lontano da zero). Serie vuota o tutta a
 * zero ⇒ tutta la zona sopra, segni vuoti.
 */
export function signedScale(values: ReadonlyArray<string | number | null | undefined>): SignedScale {
  const numbers = values.map(drawable);
  const max = Math.max(0, ...numbers);
  const min = Math.min(0, ...numbers);
  const span = max - min;
  if (span === 0) return { above: 1, bars: numbers.map(() => ({ ratio: 0, negative: false })) };
  return {
    above: round(max / span),
    bars: numbers.map((value) => {
      if (value > 0) return { ratio: round(value / max), negative: false };
      if (value < 0) return { ratio: round(value / min), negative: true };
      return { ratio: 0, negative: false };
    }),
  };
}

/**
 * Larghezza di ogni fascia di una barra divisa in segmenti, da 0 a 1, sulla somma dei soli valori positivi della barra
 * (così le fasce non superano mai la barra). Negativi e zeri ⇒ fascia vuota; nessun valore positivo ⇒ tutte vuote.
 */
export function segmentRatios(values: ReadonlyArray<string | number | null | undefined>): number[] {
  const numbers = values.map((value) => Math.max(0, drawable(value)));
  const total = numbers.reduce((sum, value) => sum + value, 0);
  return numbers.map((value) => (total > 0 ? round(value / total) : 0));
}

/** Percentuale dell'API ("34.5") come larghezza da 0 a 1; null, negativa o non numerica ⇒ 0; oltre 100 ⇒ 1. */
export function percentRatio(value: string | null | undefined): number {
  const number = drawable(value);
  return round(Math.min(1, Math.max(0, number / 100)));
}

/** Rapporto come valore CSS (`--r: 0.5`), sempre un numero valido. */
export const cssRatio = (ratio: number): string => String(Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0);
