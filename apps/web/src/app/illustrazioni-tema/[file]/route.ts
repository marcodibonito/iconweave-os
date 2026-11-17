// File SVG delle illustrazioni della Home, generati al build e tenuti in cache dal browser.
// Non è un'API e non contiene dati né logica di dominio: serve un'immagine statica dell'interfaccia (i disegni del
// proprietario in public/SVG, ricostruiti con i colori come variabili CSS), come farebbe un file di public/.
// - Un file per illustrazione valida, `/illustrazioni-tema/<nome>.<impronta>.svg`: l'impronta (SHA-256 del contenuto)
//   cambia con il disegno, quindi la cache è lunga e immutabile senza mai servire un disegno vecchio.
// - `generateStaticParams` elenca solo le illustrazioni che l'analizzatore accetta; `dynamicParams = false` risponde 404
//   a ogni altro nome (anche a un'illustrazione rifiutata o mancante); il GET ricontrolla nome e impronta.
// - Il testo servito è ricostruito dalle forme analizzate (lib/illustration-asset.ts), mai il file così com'è.
// - Il proxy lascia passare questi file senza sessione (/anteprima-stile li usa); non contengono dati.
import { ILLUSTRATION_CACHE_CONTROL, ILLUSTRATION_CONTENT_TYPE, parseIllustrationFileName } from '../../../lib/illustration-asset';
import { ILLUSTRATION_NAMES } from '../../../lib/illustration-names';
import { processIllustration } from '../../../lib/illustrations';

export const dynamic = 'force-static';
export const dynamicParams = false;

export async function generateStaticParams(): Promise<Array<{ file: string }>> {
  return ILLUSTRATION_NAMES.flatMap((name) => {
    const asset = processIllustration(name);
    return asset ? [{ file: asset.fileName }] : [];
  });
}

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }): Promise<Response> {
  const { file } = await params;
  const parsed = parseIllustrationFileName(file);
  const asset = parsed ? processIllustration(parsed.name) : null;
  if (!asset || asset.fileName !== file) {
    return new Response('Illustrazione non trovata.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  return new Response(asset.svg, {
    headers: {
      'Content-Type': ILLUSTRATION_CONTENT_TYPE,
      'Cache-Control': ILLUSTRATION_CACHE_CONTROL,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
