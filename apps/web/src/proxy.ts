import { type NextRequest, NextResponse } from 'next/server';

// Controllo ottimistico: senza cookie di sessione si va subito a /login.
// La verifica vera la fa l'API a ogni richiesta (vedi lib/session.ts).
export function proxy(request: NextRequest) {
  if (!request.cookies.has('iw_session')) {
    return NextResponse.redirect(new URL('/login', request.nextUrl));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|login|_next/static|_next/image|favicon.ico).*)'],
};
