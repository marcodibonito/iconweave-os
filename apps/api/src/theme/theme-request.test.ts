import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { parseThemeUpdate } from './theme-request.js';

// Validazione del corpo di `PUT /me/theme`: 400 `REQUEST_INVALID` con il campo esatto (per i colori `customColors.<nome>`),
// così l'interfaccia mette l'errore accanto al colore sbagliato.

function failure(body: unknown): Record<string, unknown> {
  try {
    parseThemeUpdate(body);
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse() as Record<string, unknown>;
  }
  throw new Error('nessun errore');
}

describe('PUT /me/theme: corpo', () => {
  it('valido ⇒ dati normalizzati', () => {
    expect(parseThemeUpdate({ theme: 'custom', customColors: { base: '#ABCDEF' }, expectedVersion: 2 })).toEqual({
      theme: 'custom',
      customColors: { base: '#abcdef' },
      expectedVersion: 2,
    });
  });

  it('non valido ⇒ 400 con codice, campo e messaggio', () => {
    expect(failure({ theme: 'custom', customColors: { base: '#fff' }, expectedVersion: 0 })).toMatchObject({
      statusCode: 400,
      code: 'REQUEST_INVALID',
      field: 'customColors.base',
      message: expect.stringContaining('#rrggbb'),
    });
    expect(failure({ theme: 'custom', customColors: { 'shadow-card': '#000000' }, expectedVersion: 0 })).toMatchObject({
      field: 'customColors.shadow-card',
      message: 'Colore sconosciuto: shadow-card',
    });
    expect(failure({ theme: 'viola', customColors: {}, expectedVersion: 0 })).toMatchObject({ field: 'theme' });
    expect(failure({ theme: 'green', customColors: {}, expectedVersion: 0, extra: 1 })).toMatchObject({ code: 'REQUEST_INVALID' });
    expect(failure(undefined)).toMatchObject({ code: 'REQUEST_INVALID' });
    expect(failure('green')).toMatchObject({ code: 'REQUEST_INVALID' });
  });
});
