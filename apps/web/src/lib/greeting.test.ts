import { describe, expect, it } from 'vitest';
import { firstName, greetingFor } from './greeting';

describe('greetingFor', () => {
  it.each([
    [5, 'Buongiorno'],
    [9, 'Buongiorno'],
    [12, 'Buongiorno'],
    [13, 'Buon pomeriggio'],
    [17, 'Buon pomeriggio'],
    [18, 'Buonasera'],
    [23, 'Buonasera'],
    [0, 'Buonasera'],
    [4, 'Buonasera'],
  ])('alle %i saluta con "%s"', (hour, expected) => {
    expect(greetingFor(hour)).toBe(expected);
  });
});

describe('firstName', () => {
  it('prende la prima parola del nome completo', () => {
    expect(firstName('Marco Di Bonito')).toBe('Marco');
  });

  it('ignora gli spazi in eccesso', () => {
    expect(firstName('  Anna   Rossi ')).toBe('Anna');
  });

  it('con un nome solo restituisce quel nome', () => {
    expect(firstName('Proprietario')).toBe('Proprietario');
  });
});
