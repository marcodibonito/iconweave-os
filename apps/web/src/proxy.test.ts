import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { config, proxy } from './proxy';

// Il proxy chiede la sessione anche per il flusso degli eventi (/eventi): senza cookie 401, non il rinvio a /login.

const matches = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);

describe('proxy e flusso degli eventi', () => {
  it('/eventi passa dal proxy', () => {
    expect(matches('/eventi')).toBe(true);
  });

  it('senza cookie: /eventi ⇒ 401 senza rinvio; le pagine ⇒ /login', () => {
    const events = proxy(new NextRequest('http://localhost:3000/eventi'));
    expect(events.status).toBe(401);
    expect(events.headers.get('location')).toBeNull();
    const page = proxy(new NextRequest('http://localhost:3000/posta'));
    expect(page.status).toBe(307);
    expect(page.headers.get('location')).toBe('http://localhost:3000/login');
  });

  it('con il cookie: si prosegue (la sessione la controlla l’API)', () => {
    const events = proxy(new NextRequest('http://localhost:3000/eventi', { headers: { cookie: 'iw_session=x' } }));
    expect(events.headers.get('x-middleware-next')).toBe('1');
  });
});
