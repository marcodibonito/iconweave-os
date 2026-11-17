import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { ILLUSTRATION_NAMES } from '../../../lib/illustration-names';
import { processIllustration } from '../../../lib/illustrations';
import { config as proxyConfig } from '../../../proxy';
import { dynamic, dynamicParams, GET, generateStaticParams } from './route';

// File delle illustrazioni serviti dalla route: generati al build per i soli nomi validi, cache lunga con l'impronta
// nel nome, contenuto ricostruito con soli svg, g e path; tutto il resto 404. Il proxy li lascia passare senza sessione
// (matcher compilato come lo compila Next.js).

const call = (file: string) => GET(new Request(`http://localhost/illustrazioni-tema/${file}`), { params: Promise.resolve({ file }) });

describe('route /illustrazioni-tema/[file]', () => {
  it('è statica: generata al build, nessun nome fuori elenco', () => {
    expect(dynamic).toBe('force-static');
    expect(dynamicParams).toBe(false);
  });

  it('genera un file per ognuna delle quattro illustrazioni, con l’impronta nel nome', async () => {
    const params = await generateStaticParams();
    expect(params.map((entry) => entry.file.split('.')[0])).toEqual([...ILLUSTRATION_NAMES]);
    for (const { file } of params) expect(file).toMatch(/^[a-z]+\.[0-9a-f]{12}\.svg$/);
  });

  it.each(ILLUSTRATION_NAMES)('%s: image/svg+xml in cache per un anno, solo svg, g e path con gli attributi previsti', async (name) => {
    const asset = processIllustration(name);
    expect(asset).not.toBeNull();
    const response = await call(asset?.fileName ?? '');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/svg+xml; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    const text = await response.text();
    const body = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 512 512"><g id="art">(.*)<\/g><\/svg>$/s.exec(text)?.[1];
    expect(body, 'involucro svg/g').toBeDefined();
    const paths = (body ?? '').split(/(?<=\/>)/);
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) {
      expect(path).toMatch(/^<path style="fill:var\(--ill-(dark|mid|light|cream)\)" fill-rule="(evenodd|nonzero)" d="[MmLlHhVvCcSsQqTtAaZz0-9eE+\-., ]+"\/>$/);
    }
    expect(text).not.toMatch(/#[0-9a-f]{6}|<title|<rect|role=|aria-/i);
  });

  it('nome sconosciuto, impronta sbagliata o percorso strano ⇒ 404', async () => {
    const good = processIllustration('crm')?.fileName ?? '';
    for (const file of ['logo.svg', 'altro.0123456789ab.svg', 'crm.000000000000.svg', 'crm.svg', `${good}x`, `../${good}`, good.toUpperCase()]) {
      expect((await call(file)).status, file).toBe(404);
    }
  });
});

// La funzione con cui Next.js compila il matcher del proxy: interna e senza tipi pubblici, la si carica a parte.
type CompileMatchers = (matcher: string, nextConfig: Record<string, never>) => Array<{ regexp: string }>;
const staticInfo: unknown = createRequire(import.meta.url)('next/dist/build/analysis/get-page-static-info');
const compileMatchers =
  typeof staticInfo === 'object' && staticInfo !== null && 'getMiddlewareMatchers' in staticInfo
    ? (staticInfo.getMiddlewareMatchers as CompileMatchers)
    : null;

describe('proxy', () => {
  it('Next.js espone ancora la funzione che compila il matcher', () => {
    expect(compileMatchers).toBeTypeOf('function');
  });

  const [matcher] = compileMatchers?.(proxyConfig.matcher[0] ?? '', {}) ?? [];
  const runs = (path: string) => new RegExp(matcher?.regexp ?? '').test(path);

  it('lascia passare senza sessione solo i file delle quattro illustrazioni', () => {
    for (const name of ILLUSTRATION_NAMES) expect(runs(`/illustrazioni-tema/${processIllustration(name)?.fileName}`), name).toBe(false);
    expect(runs('/illustrazioni-tema/altro.0123456789ab.svg')).toBe(true);
    expect(runs('/illustrazioni-tema/crm.0123456789ab.svgx')).toBe(true);
    expect(runs('/illustrazioni-tema/')).toBe(true);
    expect(runs('/illustrazioni-temax/crm.0123456789ab.svg')).toBe(true);
    expect(runs('/clienti')).toBe(true);
    expect(runs('/')).toBe(true);
  });
});
