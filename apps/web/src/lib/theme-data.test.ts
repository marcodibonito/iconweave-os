import { describe, expect, it } from 'vitest';
import { readThemeSettings } from './theme-data';

describe('risposta di GET /me/theme', () => {
  it('forma attesa ⇒ i suoi valori, colori solo validi', () => {
    expect(
      readThemeSettings({ theme: 'custom', customColors: { base: '#123456', text: 'red;}', altro: '#000000' }, version: 3, updatedAt: '2026-11-16T10:00:00Z' }),
    ).toEqual({ theme: 'custom', customColors: { base: '#123456' }, version: 3, updatedAt: '2026-11-16T10:00:00Z' });
  });

  it('predefinito mai salvato', () => {
    expect(readThemeSettings({ theme: 'green', customColors: {}, version: 0, updatedAt: null })).toEqual({
      theme: 'green',
      customColors: {},
      version: 0,
      updatedAt: null,
    });
  });

  it('risposte strane ⇒ null (vale il verde)', () => {
    for (const body of [null, 'green', [], { theme: 'viola', customColors: {}, version: 1 }, { theme: 'blue', customColors: {}, version: -1 }, { theme: 'blue', version: '2' }]) {
      expect(readThemeSettings(body)).toBeNull();
    }
  });
});
