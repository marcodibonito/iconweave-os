import { describe, expect, it } from 'vitest';
import { type FicContactEmailInput, planFicContactEmail, readFicEmail } from '../src/index.js';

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
    for (const raw of ['a@b.example, c@d.example', 'a@b.example;c@d.example', 'a@b.example c@d.example', 'a@b.example\nc@d.example']) {
      expect(readFicEmail(raw, isEmail)).toEqual({ kind: 'multiple' });
    }
    for (const raw of ['non un indirizzo', 'a@b', 'Rossi <a@b.example>', '<a@b.example>', 'a@b.example\r\nBcc:', `${'x'.repeat(260)}@b.example`, 'a@b@c.example']) {
      expect(readFicEmail(raw, isEmail)).toEqual({ kind: 'invalid' });
    }
  });
});

describe('che cosa si scrive', () => {
  it('fill: la nostra è vuota (anche solo spazi) e l’indirizzo è nuovo', () => {
    expect(plan({ ficEmail: 'A@b.example' })).toEqual({ outcome: 'fill', fill: 'a@b.example', ficEmail: 'a@b.example' });
    expect(plan({ ownEmail: '  ', savedFicEmail: 'vecchia@b.example', ficEmail: 'a@b.example' })).toMatchObject({ outcome: 'fill' });
  });

  it('keep: già uguale, oppure tolta dal proprietario dopo averla ricevuta', () => {
    expect(plan({ ownEmail: ' A@B.example', ficEmail: 'a@b.example' })).toEqual({ outcome: 'keep', fill: null, ficEmail: 'a@b.example' });
    expect(plan({ savedFicEmail: 'a@b.example', ficEmail: 'a@b.example' })).toEqual({ outcome: 'keep', fill: null, ficEmail: 'a@b.example' });
  });

  it('different: quella del proprietario non si tocca, si ricorda soltanto l’altra', () => {
    expect(plan({ ownEmail: 'mia@b.example', ficEmail: 'a@b.example' })).toEqual({ outcome: 'different', fill: null, ficEmail: 'a@b.example' });
  });

  it('invalid e multiple: resta l’ultimo indirizzo valido', () => {
    expect(plan({ savedFicEmail: 'a@b.example', ficEmail: 'boh' })).toEqual({ outcome: 'invalid', fill: null, ficEmail: 'a@b.example' });
    expect(plan({ ficEmail: 'a@b.example, c@d.example' })).toEqual({ outcome: 'multiple', fill: null, ficEmail: null });
  });

  it('only_certified e none: in Fatture in Cloud non c’è più ⇒ null; la nostra resta', () => {
    expect(plan({ hasCertifiedEmail: true, savedFicEmail: 'a@b.example' })).toEqual({ outcome: 'only_certified', fill: null, ficEmail: null });
    expect(plan({ ownEmail: 'a@b.example', savedFicEmail: 'a@b.example' })).toEqual({ outcome: 'none', fill: null, ficEmail: null });
  });
});
