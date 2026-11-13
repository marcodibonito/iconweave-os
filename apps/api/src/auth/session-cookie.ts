// Cookie di sessione: contiene solo un token casuale; nel database c'è il suo SHA-256.

export const SESSION_COOKIE = 'iw_session';

/** Legge un cookie dall'intestazione Cookie. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}

/** Intestazione Set-Cookie per il token di sessione. */
export function sessionCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  const attributes = [`${SESSION_COOKIE}=${token}`, `Max-Age=${maxAgeSeconds}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (secure) attributes.push('Secure');
  return attributes.join('; ');
}

/** Intestazione Set-Cookie che cancella il cookie nel browser. */
export function clearSessionCookie(secure: boolean): string {
  return sessionCookie('', 0, secure);
}
