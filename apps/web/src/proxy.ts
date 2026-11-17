import { type NextRequest, NextResponse } from 'next/server';

// Controllo ottimistico: senza cookie di sessione si va subito a /login.
// La verifica vera la fa l'API a ogni richiesta (vedi lib/session.ts).
export function proxy(request: NextRequest) {
  if (!request.cookies.has('iw_session')) {
    return NextResponse.redirect(new URL('/login', request.nextUrl));
  }
  return NextResponse.next();
}

// Escluse: /login, le risorse statiche (anche i vecchi PNG di public/illustrazioni, non più usati, e il logo della
// fascia, il solo file public/SVG/logo.svg, che anche /anteprima-stile mostra), i quattro file delle illustrazioni
// serviti da app/illustrazioni-tema (`<nome>.<impronta>.svg`, senza dati) e /anteprima-stile, che non è riservata
// (dati inventati) e in produzione risponde 404 da sola: senza l'esclusione, chi non ha il cookie finirebbe su /login.
export const config = {
  matcher: [
    '/((?!api|login|anteprima-stile|illustrazioni/|illustrazioni-tema/(?:scadenze|fatture|crm|approvazioni)\\.[0-9a-f]+\\.svg$|SVG/logo.svg|_next/static|_next/image|favicon.ico).*)',
  ],
};
