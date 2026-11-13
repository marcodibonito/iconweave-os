import { describe, expect, it } from 'vitest';
import { clearSessionCookie, readCookie, sessionCookie } from './session-cookie.js';

describe('cookie di sessione', () => {
  it('legge il cookie tra gli altri', () => {
    expect(readCookie('a=1; iw_session=abc; b=2', 'iw_session')).toBe('abc');
    expect(readCookie('a=1', 'iw_session')).toBeUndefined();
    expect(readCookie(undefined, 'iw_session')).toBeUndefined();
    expect(readCookie('xiw_session=abc', 'iw_session')).toBeUndefined();
  });

  it('imposta httpOnly, sameSite lax e path /; secure solo se richiesto', () => {
    expect(sessionCookie('t', 600, false)).toBe('iw_session=t; Max-Age=600; Path=/; HttpOnly; SameSite=Lax');
    expect(sessionCookie('t', 600, true)).toMatch(/; Secure$/);
  });

  it('la cancellazione azzera il cookie', () => {
    expect(clearSessionCookie(false)).toBe('iw_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax');
  });
});
