import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { createIllustrationStore, illustrationDirectory } from './illustrations';

// Lettura delle illustrazioni dal disco: una volta per processo e per nome, cartella risolta da process.cwd(), file
// mancante od ostile ⇒ nessun file da servire e una riga d'avviso senza il contenuto del file.

const WEB = fileURLToPath(new URL('../../', import.meta.url));
const GOOD = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="#264827" d="M0 0 L1 1 Z"/></svg>';

describe('illustrationDirectory', () => {
  it('da apps/web (next dev, next build/start, vitest) trova public/SVG', () => {
    expect(illustrationDirectory(WEB)).toBe(join(WEB, 'public', 'SVG'));
  });

  it('dalla radice del repository trova apps/web/public/SVG', () => {
    expect(illustrationDirectory(join(WEB, '..', '..'))).toBe(join(WEB, 'public', 'SVG'));
  });

  it('altrove non trova nulla', () => {
    expect(illustrationDirectory('/cartella-che-non-esiste')).toBeNull();
  });
});

describe('createIllustrationStore', () => {
  it('legge ogni file una volta sola e restituisce le forme', () => {
    const read = vi.fn(() => GOOD);
    const warn = vi.fn();
    const store = createIllustrationStore({ directory: '/x', read, warn });
    const first = store.get('crm');
    expect(first?.svg).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><g id="art"><path style="fill:var(--ill-dark)" fill-rule="nonzero" d="M0 0 L1 1 Z"/></g></svg>',
    );
    expect(first?.fileName).toMatch(/^crm\.[0-9a-f]{12}\.svg$/);
    expect(first?.href).toBe(`/illustrazioni-tema/${first?.fileName}#art`);
    expect(store.get('crm')).toBe(first);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(join('/x', 'crm.svg'));
    expect(warn).not.toHaveBeenCalled();
  });

  it('file mancante ⇒ nessuna forma e un solo avviso', () => {
    const read = vi.fn(() => {
      throw Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' });
    });
    const warn = vi.fn();
    const store = createIllustrationStore({ directory: '/x', read, warn });
    expect(store.get('fatture')).toBeNull();
    expect(store.get('fatture')).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(/fatture.*non resa.*ENOENT/);
  });

  it('file ostile ⇒ nessuna forma e un avviso senza il contenuto del file', () => {
    const warn = vi.fn();
    const store = createIllustrationStore({ directory: '/x', read: () => GOOD.replace('<path', '<script>SEGRETO</script><path'), warn });
    expect(store.get('scadenze')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]?.[0]);
    expect(line).toContain('scadenze');
    expect(line).not.toContain('SEGRETO');
    expect(line).not.toContain('<');
  });

  it('cartella non trovata ⇒ nessuna forma, nessuna lettura, un avviso per nome', () => {
    const read = vi.fn(() => GOOD);
    const warn = vi.fn();
    const store = createIllustrationStore({ directory: null, read, warn });
    expect(store.get('approvazioni')).toBeNull();
    expect(store.get('approvazioni')).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('con i file veri le quattro illustrazioni hanno forme', () => {
    const warn = vi.fn();
    const store = createIllustrationStore({ directory: illustrationDirectory(WEB), warn });
    for (const name of ['scadenze', 'fatture', 'crm', 'approvazioni'] as const) expect(store.get(name)?.svg.length, name).toBeGreaterThan(1000);
    expect(warn).not.toHaveBeenCalled();
  });
});
