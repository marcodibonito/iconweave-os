import { describe, expect, it } from 'vitest';
import { FIC_EMAIL_OPTIONS_MAX, type FicContactEmailInput, planFicContactEmail, readFicEmail } from '../src/index.js';

// Indirizzi da Fatture in Cloud (puntata 102): tutti gli esiti. Il criterio dell'email qui è un sostituto minimo; quello
// vero (`emailSchema` dei contratti) si prova in packages/database e nel worker.

const isEmail = (value: string) => value.length <= 254 && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(value);
const plan = (input: Partial<FicContactEmailInput>) =>
  planFicContactEmail({ ownEmail: null, savedFicEmail: null, ficEmail: null, hasCertifiedEmail: false, ...input }, isEmail);

describe('testo del campo email', () => {
  it('un solo indirizzo, in minuscolo e senza spazi ai lati; un separatore in coda non conta', () => {
    for (const raw of ['info@rossi.example', '  Info@Rossi.Example \n', 'info@rossi.example;']) {
      expect(readFicEmail(raw, isEmail)).toEqual({ kind: 'valid', address: 'info@rossi.example' });
    }
  });

  it('vuoto, più indirizzi, non valido: mai un indirizzo indovinato', () => {
    for (const raw of [null, undefined, '', ' \r\n ', ';']) expect(readFicEmail(raw, isEmail)).toEqual({ kind: 'empty' });
    for (const raw of ['A@b.example, c@d.example', 'a@b.example;c@d.example', 'a@b.example c@d.example', 'a@b.example\nc@d.example a@B.example']) {
      expect(readFicEmail(raw, isEmail)).toEqual({ kind: 'multiple', options: ['a@b.example', 'c@d.example'] });
    }
    for (const raw of ['non un indirizzo', 'a@b', 'Rossi <a@b.example>', '<a@b.example>', 'a@b.example\r\nBcc:', `${'x'.repeat(260)}@b.example`, 'a@b@c.example']) {
      expect(readFicEmail(raw, isEmail)).toEqual({ kind: 'invalid' });
    }
  });
});

describe('più indirizzi nello stesso campo (puntata 103)', () => {
  it('lo stesso indirizzo ripetuto vale come uno solo', () => {
    expect(readFicEmail('a@b.example; A@B.example , a@b.example', isEmail)).toEqual({ kind: 'valid', address: 'a@b.example' });
    expect(plan({ ficEmail: 'a@b.example,A@b.example' })).toMatchObject({ outcome: 'fill', fill: 'a@b.example', state: 'valid', options: null });
  });

  it('una sola parte valida accanto ad altro: resta da scegliere, non si indovina', () => {
    for (const raw of ['a@b.example, c@d', 'a@b.example a@b.example Rossi', 'Rossi <x@d.example>, a@b.example']) {
      expect(readFicEmail(raw, isEmail)).toEqual({ kind: 'multiple', options: ['a@b.example'] });
    }
  });

  it('nessuna parte valida: testo non valido', () => {
    for (const raw of ['a@b, c@d', '<a@b.example>, <c@d.example>']) expect(readFicEmail(raw, isEmail)).toEqual({ kind: 'invalid' });
  });

  it('al più dieci, i primi del campo', () => {
    const all = Array.from({ length: 12 }, (_, i) => `i${i}@b.example`);
    expect(readFicEmail(all.join(', '), isEmail)).toEqual({ kind: 'multiple', options: all.slice(0, FIC_EMAIL_OPTIONS_MAX) });
  });

  it('stato e opzioni si dicono anche quando la nostra email c’è già', () => {
    const own = { ownEmail: 'mia@b.example' };
    expect(plan({ ...own, ficEmail: 'a@b.example, c@d.example' })).toMatchObject({ fill: null, state: 'multiple', options: ['a@b.example', 'c@d.example'] });
    expect(plan({ ...own, ficEmail: 'boh' })).toMatchObject({ state: 'invalid', options: null });
    expect(plan({ ...own, hasCertifiedEmail: true })).toMatchObject({ state: 'only_certified', options: null });
    expect(plan(own)).toMatchObject({ state: 'none', options: null });
  });
});

describe('che cosa si scrive', () => {
  it('fill: la nostra è vuota (anche solo spazi) e l’indirizzo è nuovo', () => {
    expect(plan({ ficEmail: 'A@b.example' })).toEqual({ outcome: 'fill', fill: 'a@b.example', ficEmail: 'a@b.example', state: 'valid', options: null });
    expect(plan({ ownEmail: '  ', savedFicEmail: 'vecchia@b.example', ficEmail: 'a@b.example' })).toMatchObject({ outcome: 'fill' });
  });

  it('keep: già uguale, oppure tolta dal proprietario dopo averla ricevuta', () => {
    expect(plan({ ownEmail: ' A@B.example', ficEmail: 'a@b.example' })).toEqual({ outcome: 'keep', fill: null, ficEmail: 'a@b.example', state: 'valid', options: null });
    expect(plan({ savedFicEmail: 'a@b.example', ficEmail: 'a@b.example' })).toEqual({ outcome: 'keep', fill: null, ficEmail: 'a@b.example', state: 'valid', options: null });
  });

  it('different: quella del proprietario non si tocca, si ricorda soltanto l’altra', () => {
    expect(plan({ ownEmail: 'mia@b.example', ficEmail: 'a@b.example' })).toEqual({ outcome: 'different', fill: null, ficEmail: 'a@b.example', state: 'valid', options: null });
  });

  it('invalid e multiple: resta l’ultimo indirizzo valido', () => {
    expect(plan({ savedFicEmail: 'a@b.example', ficEmail: 'boh' })).toEqual({ outcome: 'invalid', fill: null, ficEmail: 'a@b.example', state: 'invalid', options: null });
    expect(plan({ ficEmail: 'a@b.example, c@d.example' })).toEqual({ outcome: 'multiple', fill: null, ficEmail: null, state: 'multiple', options: ['a@b.example', 'c@d.example'] });
  });

  it('only_certified e none: in Fatture in Cloud non c’è più ⇒ null; la nostra resta', () => {
    expect(plan({ hasCertifiedEmail: true, savedFicEmail: 'a@b.example' })).toEqual({ outcome: 'only_certified', fill: null, ficEmail: null, state: 'only_certified', options: null });
    expect(plan({ ownEmail: 'a@b.example', savedFicEmail: 'a@b.example' })).toEqual({ outcome: 'none', fill: null, ficEmail: null, state: 'none', options: null });
  });
});
