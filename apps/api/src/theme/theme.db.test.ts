import { createHash, randomBytes } from 'node:crypto';
import { THEME_COLOR_KEYS, type ThemeSettingsResponse } from '@iconweave/contracts';
import { and, eq, schema } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, NOW, startHarness } from '../testing/crm-harness.js';

// Tema dell'interfaccia via HTTP, su PostgreSQL reale: preferenza per utente nella sua azienda, predefinito senza riga,
// compare-and-set sulla versione, colori solo `#rrggbb` (finiscono dentro un `<style>`), nomi solo dall'elenco,
// isolamento tra aziende e tra utenti della stessa azienda, scritture concorrenti con un solo vincitore.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});

afterAll(async () => {
  await h?.close();
});

const DEFAULT: ThemeSettingsResponse = { theme: 'green', customColors: {}, version: 0, updatedAt: null };

/** Un altro utente della stessa azienda, con una sessione attiva (inserita come fa il banco di prova). */
async function otherUser(organizationId: string, email: string): Promise<{ userId: string; session: string }> {
  const [user] = await h.db.insert(schema.users).values({ organizationId, email, fullName: 'Altro utente' }).returning({ id: schema.users.id });
  if (!user) throw new Error('inserimento fallito');
  const token = randomBytes(32).toString('base64url');
  await h.db.insert(schema.ownerSessions).values({
    organizationId,
    userId: user.id,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    status: 'active',
    verifiedAt: NOW,
    expiresAt: '2026-11-13T20:00:00.000Z',
    createdAt: NOW,
    updatedAt: NOW,
  });
  return { userId: user.id, session: token };
}

const put = (body: unknown, session?: string) => api<ThemeSettingsResponse & { code?: string; field?: string }>('/me/theme', { method: 'PUT', body, ...(session ? { session } : {}) });
const get = (session?: string) => api<ThemeSettingsResponse>('/me/theme', session ? { session } : {});

async function storedRows(organizationId: string) {
  return h.db.select().from(schema.userInterfaceSettings).where(eq(schema.userInterfaceSettings.organizationId, organizationId));
}

describe('sessione', () => {
  it('senza sessione ⇒ 401 in lettura e in scrittura', async () => {
    expect((await api('/me/theme', { session: null })).status).toBe(401);
    expect((await api('/me/theme', { method: 'PUT', session: null, body: { theme: 'blue', customColors: {}, expectedVersion: 0 } })).status).toBe(401);
  });
});

describe('tema', () => {
  it('chi non ha mai scelto ha green, versione 0, senza riga salvata', async () => {
    const reply = await get();
    expect(reply.status).toBe(200);
    expect(reply.body).toEqual(DEFAULT);
    expect(await storedRows(h.organizationA)).toHaveLength(0);
  });

  it('salva con la versione letta, poi rilegge lo stesso stato; maiuscole portate in minuscolo', async () => {
    const saved = await put({ theme: 'custom', customColors: { base: '#AABBCC', 'text-2': '#5f6b58' }, expectedVersion: 0 });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ theme: 'custom', customColors: { base: '#aabbcc', 'text-2': '#5f6b58' }, version: 1, updatedAt: NOW });
    expect((await get()).body).toEqual(saved.body);
    const [row] = await storedRows(h.organizationA);
    expect(row).toMatchObject({ userId: h.userA, theme: 'custom', customColors: { base: '#aabbcc', 'text-2': '#5f6b58' }, version: 1 });
  });

  it('passando a green la mappa resta e si ritrova tornando a custom; la sostituzione è completa', async () => {
    const green = await put({ theme: 'green', customColors: { base: '#aabbcc', 'text-2': '#5f6b58' }, expectedVersion: 1 });
    expect(green.body).toMatchObject({ theme: 'green', customColors: { base: '#aabbcc', 'text-2': '#5f6b58' }, version: 2 });
    expect((await get()).body.customColors).toEqual({ base: '#aabbcc', 'text-2': '#5f6b58' });
    const blue = await put({ theme: 'blue', customColors: { base: '#aabbcc' }, expectedVersion: 2 });
    expect(blue.body).toMatchObject({ theme: 'blue', customColors: { base: '#aabbcc' }, version: 3 });
    const all = Object.fromEntries(THEME_COLOR_KEYS.map((key) => [key, '#010203']));
    const custom = await put({ theme: 'custom', customColors: all, expectedVersion: 3 });
    expect(custom.status).toBe(200);
    expect(custom.body.customColors).toEqual(all);
    expect(custom.body.version).toBe(4);
  });

  it('versione diversa da quella salvata ⇒ 409 THEME_VERSION_CONFLICT, nulla cambia', async () => {
    const before = (await get()).body;
    for (const expectedVersion of [0, before.version - 1, before.version + 1, 99]) {
      const reply = await put({ theme: 'green', customColors: {}, expectedVersion });
      expect(reply.status, String(expectedVersion)).toBe(409);
      expect(reply.body).toMatchObject({ code: 'THEME_VERSION_CONFLICT', field: 'expectedVersion' });
    }
    expect((await get()).body).toEqual(before);
  });

  it('colori non validi ⇒ 400 REQUEST_INVALID con il campo, nulla cambia', async () => {
    const before = (await get()).body;
    for (const value of [
      'red;}</style><script>alert(1)</script>',
      'red',
      '#fff',
      '#12345g',
      '#1234567',
      '#12345678',
      'url(https://example.test/x.png)',
      'rgb(1, 2, 3)',
      'var(--text)',
      '#000000;',
      ' #000000',
      '#000000\n',
      7,
      null,
    ]) {
      const reply = await put({ theme: 'custom', customColors: { base: value }, expectedVersion: before.version });
      expect(reply.status, JSON.stringify(value)).toBe(400);
      expect(reply.body, JSON.stringify(value)).toMatchObject({ code: 'REQUEST_INVALID', field: 'customColors.base' });
    }
    expect((await get()).body).toEqual(before);
  });

  it('nomi fuori elenco ⇒ 400 con il campo; tema, versione e campi in più rifiutati', async () => {
    const before = (await get()).body;
    for (const key of ['shadow-card', 'link', 'chart-in', 'Base', '--base', 'constructor']) {
      const reply = await put({ theme: 'custom', customColors: { [key]: '#000000' }, expectedVersion: before.version });
      expect(reply.status, key).toBe(400);
      expect(reply.body, key).toMatchObject({ code: 'REQUEST_INVALID', field: `customColors.${key}` });
    }
    // `__proto__` come chiave propria, così come arriva in un corpo JSON
    const proto = await put(JSON.parse(`{"theme":"custom","expectedVersion":${before.version},"customColors":{"__proto__":"#000000"}}`));
    expect(proto.status).toBe(400);
    for (const [body, field] of [
      [{ theme: 'red', customColors: {}, expectedVersion: before.version }, 'theme'],
      [{ theme: 'custom', customColors: [], expectedVersion: before.version }, 'customColors'],
      [{ theme: 'custom', customColors: {}, expectedVersion: -1 }, 'expectedVersion'],
      [{ theme: 'custom', expectedVersion: before.version }, 'customColors'],
    ] as const) {
      const reply = await put(body);
      expect(reply.status, JSON.stringify(body)).toBe(400);
      expect(reply.body, JSON.stringify(body)).toMatchObject({ code: 'REQUEST_INVALID', field });
    }
    const extra = await put({ theme: 'custom', customColors: {}, expectedVersion: before.version, userId: h.userB });
    expect(extra.status).toBe(400);
    expect((await get()).body).toEqual(before);
  });

  it('isolamento: altra azienda e altro utente della stessa azienda hanno il proprio tema', async () => {
    const mine = (await get()).body;
    expect((await get(h.sessionB)).body).toEqual(DEFAULT);
    const colleague = await otherUser(h.organizationA, 'collega@example.test');
    expect((await get(colleague.session)).body).toEqual(DEFAULT);
    const saved = await put({ theme: 'blue', customColors: { panel: '#ffffff' }, expectedVersion: 0 }, colleague.session);
    expect(saved.body).toMatchObject({ theme: 'blue', customColors: { panel: '#ffffff' }, version: 1 });
    expect((await get()).body).toEqual(mine);
    expect((await get(h.sessionB)).body).toEqual(DEFAULT);
    const rows = await h.db
      .select()
      .from(schema.userInterfaceSettings)
      .where(and(eq(schema.userInterfaceSettings.organizationId, h.organizationA), eq(schema.userInterfaceSettings.userId, colleague.userId)));
    expect(rows).toHaveLength(1);
  });

  it('due PUT concorrenti con la stessa versione: uno solo vince, sia sulla prima riga sia su una esistente', async () => {
    const first = await Promise.all([
      put({ theme: 'blue', customColors: {}, expectedVersion: 0 }, h.sessionB),
      put({ theme: 'custom', customColors: { base: '#000000' }, expectedVersion: 0 }, h.sessionB),
    ]);
    expect(first.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(first.find((r) => r.status === 409)?.body).toMatchObject({ code: 'THEME_VERSION_CONFLICT' });
    expect((await get(h.sessionB)).body.version).toBe(1);

    const second = await Promise.all(
      Array.from({ length: 4 }, (_, i) => put({ theme: 'custom', customColors: { base: `#00000${i}` }, expectedVersion: 1 }, h.sessionB)),
    );
    expect(second.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    const winner = second.find((r) => r.status === 200)?.body;
    const now = (await get(h.sessionB)).body;
    expect(now.version).toBe(2);
    expect(now).toEqual(winner);
    expect(await storedRows(h.organizationB)).toHaveLength(1);
  });
});
