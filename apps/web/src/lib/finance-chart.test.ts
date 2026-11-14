import { describe, expect, it } from 'vitest';
import { cssRatio, percentRatio, positiveRatios, segmentRatios, signedScale } from './finance-chart';

// Proporzioni dei grafici del cruscotto: con zero, negativi, valori non numerici e serie vuote il disegno resta
// sensato (mai NaN, mai oltre la barra).

describe('barre dallo stesso lato', () => {
  it('sul massimo della serie', () => {
    expect(positiveRatios(['100.00', '50.00', '25.00'])).toEqual([1, 0.5, 0.25]);
  });
  it('negativi, zeri e valori non numerici ⇒ vuote', () => {
    expect(positiveRatios(['-10.00', '0.00', 'x', null, '20.00'])).toEqual([0, 0, 0, 0, 1]);
  });
  it('serie tutta a zero o vuota', () => {
    expect(positiveRatios(['0.00', '0.00'])).toEqual([0, 0]);
    expect(positiveRatios([])).toEqual([]);
    expect(positiveRatios(['-5.00'])).toEqual([0]);
  });
});

describe('scala con la linea dello zero', () => {
  it('solo positivi: tutta la zona sopra', () => {
    const scale = signedScale(['100.00', '50.00']);
    expect(scale.above).toBe(1);
    expect(scale.bars).toEqual([
      { ratio: 1, negative: false },
      { ratio: 0.5, negative: false },
    ]);
  });
  it('positivi e negativi sulla stessa unità', () => {
    const scale = signedScale(['300.00', '-100.00', '0.00']);
    expect(scale.above).toBe(0.75);
    expect(scale.bars).toEqual([
      { ratio: 1, negative: false },
      { ratio: 1, negative: true },
      { ratio: 0, negative: false },
    ]);
  });
  it('solo negativi: tutta la zona sotto', () => {
    const scale = signedScale(['-50.00', '-25.00']);
    expect(scale.above).toBe(0);
    expect(scale.bars.map((bar) => bar.ratio)).toEqual([1, 0.5]);
    expect(scale.bars.every((bar) => bar.negative)).toBe(true);
  });
  it('tutto a zero o vuota: zona sopra, segni vuoti', () => {
    expect(signedScale(['0.00', '0.00'])).toEqual({ above: 1, bars: [{ ratio: 0, negative: false }, { ratio: 0, negative: false }] });
    expect(signedScale([])).toEqual({ above: 1, bars: [] });
  });
});

describe('barra divisa in fasce', () => {
  it('sulla somma dei positivi', () => {
    expect(segmentRatios(['50.00', '25.00', '25.00', '0.00'])).toEqual([0.5, 0.25, 0.25, 0]);
  });
  it('un negativo non allarga né accorcia le altre fasce', () => {
    expect(segmentRatios(['100.00', '-40.00'])).toEqual([1, 0]);
  });
  it('nessun positivo ⇒ tutte vuote', () => {
    expect(segmentRatios(['0.00', '-1.00'])).toEqual([0, 0]);
    expect(segmentRatios([])).toEqual([]);
  });
});

describe('percentuali come larghezze', () => {
  it('da 0 a 1, null e negativi a 0, oltre 100 a 1', () => {
    expect(percentRatio('34.5')).toBe(0.345);
    expect(percentRatio(null)).toBe(0);
    expect(percentRatio('-3.0')).toBe(0);
    expect(percentRatio('120.0')).toBe(1);
    expect(percentRatio('abc')).toBe(0);
  });
  it('valore CSS sempre valido', () => {
    expect(cssRatio(0.5)).toBe('0.5');
    expect(cssRatio(Number.NaN)).toBe('0');
    expect(cssRatio(2)).toBe('1');
    expect(cssRatio(-1)).toBe('0');
  });
});
