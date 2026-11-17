import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { THEME_COLOR_KEYS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  decodeThemeCookie,
  encodeThemeCookie,
  rememberTheme,
  THEME_COOKIE,
  THEME_COOKIE_MAX_AGE_SECONDS,
  THEME_COOKIE_MAX_LENGTH,
  type ThemeCookieValue,
  themeCookieOptions,
} from './theme-cookie';
import { themeOverrides, themeStyleText } from './theme-style';
import { BLUE_THEME, GREEN_THEME } from './themes';

// Cookie `iw_theme` della pagina di accesso (17/11/2026): solo tema e colori, valore letto come dato ostile.

/** Valore del cookie da un testo qualsiasi, codificato come lo farebbe un browser manomesso. */
const raw = (text: string) => Buffer.from(text, 'utf8').toString('base64url');
const rawJson = (value: unknown) => raw(JSON.stringify(value));

describe('formato', () => {
  it('Green e Blue: solo il nome del tema, compatto', () => {
    const green = encodeThemeCookie({ theme: 'green', customColors: { base: '#123456' } });
    const blue = encodeThemeCookie({ theme: 'blue', customColors: {} });
    expect(green && Buffer.from(green, 'base64url').toString('utf8')).toBe('{"t":"green"}');
    expect(blue && Buffer.from(blue, 'base64url').toString('utf8')).toBe('{"t":"blue"}');
  });

  it('personalizzato: colori validi nell’ordine dell’elenco, qualunque sia quello dell’oggetto (deterministico)', () => {
    const a = encodeThemeCookie({ theme: 'custom', customColors: { text: '#000000', base: '#111111' } });
    const b = encodeThemeCookie({ theme: 'custom', customColors: { base: '#111111', text: '#000000' } });
    expect(a).toBe(b);
    expect(a && Buffer.from(a, 'base64url').toString('utf8')).toBe('{"t":"custom","c":{"base":"#111111","text":"#000000"}}');
  });

  it('nessun dato dell’utente: solo le chiavi t e c, anche se l’oggetto ne porta altre', () => {
    const settings = { theme: 'custom', customColors: { base: '#111111' }, version: 7, updatedAt: '2026-11-17T10:00:00Z', email: 'x@y.z', userId: 'u' };
    const value = encodeThemeCookie(settings);
    const text = value ? Buffer.from(value, 'base64url').toString('utf8') : '';
    expect(Object.keys(JSON.parse(text) as object)).toEqual(['t', 'c']);
    for (const leaked of ['7', '2026', 'x@y.z', 'version', 'email', 'userId']) expect(text).not.toContain(leaked);
  });

  it('caratteri ammessi in un cookie senza altre codifiche (base64url, niente riempimento)', () => {
    const value = encodeThemeCookie({ theme: 'custom', customColors: BLUE_THEME }) ?? '';
    expect(value).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('peso massimo reale: personalizzato con tutti i 44 colori, sotto il tetto e lontano dai 4 KB di un cookie', () => {
    const value = encodeThemeCookie({ theme: 'custom', customColors: BLUE_THEME }) ?? '';
    expect(Object.keys(BLUE_THEME)).toHaveLength(THEME_COLOR_KEYS.length);
    // ogni colore è #rrggbb: con tutti i 44 la lunghezza è sempre questa, il massimo possibile
    expect(value.length).toBe(1308);
    // nome, uguale e valore: ciò che il browser conta per il cookie
    expect(`${THEME_COOKIE}=${value}`.length).toBe(1317);
    expect(value.length).toBeLessThan(THEME_COOKIE_MAX_LENGTH);
    expect(THEME_COOKIE_MAX_LENGTH).toBeLessThan(4096 - 200);
    expect(decodeThemeCookie(value)).toEqual({ theme: 'custom', customColors: BLUE_THEME });
  });

  it('tema sconosciuto ⇒ niente da scrivere', () => {
    for (const theme of ['red', '', null, undefined, 1, 'GREEN']) expect(encodeThemeCookie({ theme, customColors: {} })).toBeNull();
  });

  it('colori non validi non finiscono nel cookie', () => {
    const value = encodeThemeCookie({ theme: 'custom', customColors: { base: 'red;}</style>', text: '#0a0b0c', altro: '#123456' } });
    expect(decodeThemeCookie(value)).toEqual({ theme: 'custom', customColors: { text: '#0a0b0c' } });
  });
});

describe('andata e ritorno', () => {
  it.each<ThemeCookieValue>([
    { theme: 'green', customColors: {} },
    { theme: 'blue', customColors: {} },
    { theme: 'custom', customColors: {} },
    { theme: 'custom', customColors: { base: '#0082e4', 'on-base': '#021226' } },
    { theme: 'custom', customColors: GREEN_THEME },
  ])('%o', (settings) => {
    expect(decodeThemeCookie(encodeThemeCookie(settings))).toEqual(settings);
  });
});

describe('valore ostile ⇒ null (vale il verde), mai un’eccezione', () => {
  const hostile: Array<[string, unknown]> = [
    ['assente', undefined],
    ['vuoto', ''],
    ['non stringa', 42],
    ['script nel colore', rawJson({ t: 'custom', c: { base: 'red;}</style><script>alert(1)</script>' } })],
    ['#fff a tre cifre', rawJson({ t: 'custom', c: { base: '#fff' } })],
    ['url(x)', rawJson({ t: 'custom', c: { base: 'url(x)' } })],
    ['maiuscole (lo schema le accetterebbe, lo <style> no)', rawJson({ t: 'custom', c: { base: '#ABCDEF' } })],
    ['spazio nel valore', rawJson({ t: 'custom', c: { base: ' #123456' } })],
    ['numero come colore', rawJson({ t: 'custom', c: { base: 123456 } })],
    ['chiave sconosciuta', rawJson({ t: 'custom', c: { sconosciuto: '#123456' } })],
    ['__proto__', raw('{"t":"custom","c":{"__proto__":{"base":"#111111"}}}')],
    ['__proto__ in cima', raw('{"t":"blue","__proto__":{"t":"custom"}}')],
    ['constructor', rawJson({ t: 'custom', c: { constructor: '#222222' } })],
    ['una buona e una cattiva', rawJson({ t: 'custom', c: { text: '#0a0b0c', base: 'red' } })],
    ['colori non oggetto', rawJson({ t: 'custom', c: ['#123456'] })],
    ['colori nulli', rawJson({ t: 'custom', c: null })],
    ['personalizzato senza colori', rawJson({ t: 'custom' })],
    ['colori con Green', rawJson({ t: 'green', c: {} })],
    ['tema sconosciuto', rawJson({ t: 'red' })],
    ['tema mancante', rawJson({ c: {} })],
    ['chiave in più (dati dell’utente)', rawJson({ t: 'blue', email: 'x@y.z' })],
    ['array', rawJson(['blue'])],
    ['stringa JSON', rawJson('blue')],
    ['null JSON', rawJson(null)],
    ['non JSON', raw('{t:blue}')],
    ['JSON in chiaro, non codificato', '{"t":"blue"}'],
    ['base64 con caratteri fuori alfabeto', 'eyJ0IjoiYmx1ZSJ9+/='],
    ['lunghezza impossibile in base64', 'eyJ0I'],
    ['UTF-8 rotto', Buffer.from([0x7b, 0xff, 0xfe, 0x7d]).toString('base64url')],
    ['percento-codificato', encodeURIComponent('{"t":"blue"}')],
    ['lunghissimo', 'A'.repeat(THEME_COOKIE_MAX_LENGTH + 1)],
    ['lunghissimo ma valido nella forma', rawJson({ t: 'blue', x: 'y'.repeat(5000) })],
  ];

  it.each(hostile)('%s', (_name, value) => {
    expect(() => decodeThemeCookie(value)).not.toThrow();
    expect(decodeThemeCookie(value)).toBeNull();
    // e la pagina non scrive nulla: vale il verde del foglio di stile
    expect(themeStyleText(themeOverrides(decodeThemeCookie(value)))).toBe('');
  });

  it('il tetto si controlla prima di decodificare', () => {
    const valid = rawJson({ t: 'blue' });
    expect(decodeThemeCookie(valid + 'A'.repeat(THEME_COOKIE_MAX_LENGTH))).toBeNull();
  });
});

describe('attributi', () => {
  it('Path=/, SameSite=Lax, HttpOnly, un anno; Secure come il cookie di sessione (NODE_ENV production)', () => {
    expect(themeCookieOptions('production')).toEqual({ path: '/', sameSite: 'lax', httpOnly: true, secure: true, maxAge: 31_536_000 });
    expect(themeCookieOptions('development').secure).toBe(false);
    expect(themeCookieOptions(undefined).secure).toBe(false);
    expect(THEME_COOKIE_MAX_AGE_SECONDS).toBe(365 * 24 * 60 * 60);
    expect(THEME_COOKIE).toBe('iw_theme');
  });

  it('la regola di Secure è la stessa dell’API per iw_session', () => {
    const config = readFileSync(fileURLToPath(new URL('../../../api/src/auth/auth.config.ts', import.meta.url)), 'utf8');
    expect(config).toContain("cookieSecure: env.NODE_ENV === 'production'");
  });
});

describe('ricordare il tema dopo l’accesso (lettura di GET /me/theme e scrittura)', () => {
  const written: ThemeCookieValue[] = [];
  const write = async (settings: ThemeCookieValue) => {
    written.push(settings);
    return true;
  };

  it('risposta valida ⇒ scrive tema e colori validi, senza versione né data', async () => {
    written.length = 0;
    const body = { theme: 'custom', customColors: { base: '#123456', text: 'red;}' }, version: 3, updatedAt: '2026-11-16T10:00:00Z' };
    await expect(rememberTheme(() => Promise.resolve(Response.json(body)), write)).resolves.toBe(true);
    expect(written).toEqual([{ theme: 'custom', customColors: { base: '#123456' } }]);
  });

  it.each<[string, () => Promise<Response>]>([
    ['API spenta', () => Promise.reject(new TypeError('fetch failed'))],
    ['sessione assente (401)', () => Promise.resolve(Response.json({ code: 'AUTH_SESSION_REQUIRED', message: 'x' }, { status: 401 }))],
    ['database spento (503)', () => Promise.resolve(Response.json({ code: 'DATABASE_UNAVAILABLE', message: 'x' }, { status: 503 }))],
    ['corpo non JSON', () => Promise.resolve(new Response('<html>', { status: 200 }))],
    ['forma sbagliata', () => Promise.resolve(Response.json({ theme: 'red', version: 1 }))],
  ])('%s ⇒ niente scritto, nessuna eccezione', async (_name, read) => {
    written.length = 0;
    await expect(rememberTheme(read, write)).resolves.toBe(false);
    expect(written).toEqual([]);
  });

  it('scrittura non riuscita ⇒ false, nessuna eccezione', async () => {
    const failing = () => Promise.reject(new Error('cookies() fuori da una Server Action'));
    await expect(rememberTheme(() => Promise.resolve(Response.json({ theme: 'blue', customColors: {}, version: 1, updatedAt: null })), failing)).resolves.toBe(false);
  });
});

describe('dove si scrive e dove si legge (sorgenti)', () => {
  const source = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
  const store = source('./theme-cookie-store.ts');
  const loginAction = source('../app/login/actions.ts');
  const loginForm = source('../app/login/login-form.tsx');
  const themeAction = source('../app/impostazioni/tema/actions.ts');

  it('una sola scrittura del cookie, in theme-cookie-store.ts', () => {
    expect(store.match(/\.set\(/g)).toHaveLength(1);
    expect(store).toContain('.set(THEME_COOKIE, value, themeCookieOptions(process.env.NODE_ENV))');
    expect(store).not.toContain('.delete(');
  });

  it('accesso: dopo la verifica riuscita, una Server Action legge il tema e lo ricorda, poi porta alla Home', () => {
    expect(loginAction.startsWith("'use server';")).toBe(true);
    expect(loginAction).toContain('await rememberThemeFromApi();');
    expect(loginAction.indexOf('rememberThemeFromApi();')).toBeLessThan(loginAction.indexOf("redirect('/')"));
    const verified = loginForm.indexOf("postAuth('verify'");
    expect(verified).toBeGreaterThan(-1);
    expect(loginForm.indexOf('await enterAfterLogin()')).toBeGreaterThan(verified);
  });

  it('scheda Tema: il salvataggio riuscito scrive il cookie con il tema restituito dall’API; il conflitto lo riallinea', () => {
    expect(themeAction).toContain('await writeThemeCookie(result.data);');
    expect(themeAction).toContain('await rememberThemeFromApi();');
  });

  it('l’uscita non cancella il cookie del tema', () => {
    expect(source('../app/logout-button.tsx')).not.toContain('iw_theme');
  });
});
