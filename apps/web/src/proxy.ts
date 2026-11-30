import { type NextRequest, NextResponse } from 'next/server';

// Controllo ottimistico: senza cookie di sessione si va subito a /login.
// La verifica vera la fa l'API a ogni richiesta (vedi lib/session.ts).
// Il flusso degli eventi in tempo reale (/eventi, puntata 63) chiede la sessione come le pagine, ma senza cookie risponde
// 401 invece del rinvio: un EventSource non segue /login e l'interfaccia passa alla riserva a intervalli.
export function proxy(request: NextRequest) {
  if (!request.cookies.has('iw_session')) {
    if (request.nextUrl.pathname === '/eventi') {
      return new NextResponse('Sessione assente.', { status: 401, headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' } });
    }
    return NextResponse.redirect(new URL('/login', request.nextUrl));
  }
  return NextResponse.next();
}

// Escluse: /login, le risorse statiche (il logo della fascia, il solo file public/SVG/logo.svg, che anche
// /anteprima-stile mostra), i quattro file delle illustrazioni
// serviti da app/illustrazioni-tema (`<nome>.<impronta>.svg`, senza dati) e /anteprima-stile, che non è riservata
// (dati inventati) e in produzione risponde 404 da sola: senza l'esclusione, chi non ha il cookie finirebbe su /login.
export const config = {
  matcher: [
    '/((?!api|login|anteprima-stile|illustrazioni-tema/(?:scadenze|fatture|crm|approvazioni)\\.[0-9a-f]+\\.svg$|SVG/logo.svg|_next/static|_next/image|favicon.ico).*)',
  ],
};
