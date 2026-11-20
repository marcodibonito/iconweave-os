import { createHash } from 'node:crypto';
import { outboundMailPayload } from '@iconweave/contracts';
import type { JsonObject } from '@iconweave/core';
import { describe, expect, it } from 'vitest';
import {
  composeMessage,
  GmailSendProvider,
  MessageCompositionError,
  multipartBoundary,
  type OutboundMessageAttachment,
  outboundMarker,
  ProviderError,
  type ProviderRequest,
} from '../../src/index.js';
import { FakeGmail } from '../../src/testing/index.js';

// Allegato PDF dell'email d'offerta (puntata 40): senza allegati il messaggio è byte per byte quello di prima; con un
// allegato `multipart/mixed` con confine deterministico; il fornitore manda solo l'allegato dichiarato nel consenso, con
// gli stessi nome, tipo, dimensione e impronta, altrimenti errore certo e nessuna richiesta a Gmail.

const KEY = 'c'.repeat(64);
const MAILBOX = 'casella-finta@ideaware.example';
const CREDENTIALS = {
  clientId: 'client-FINTO-321.apps.googleusercontent.com',
  clientSecret: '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E',
  refreshToken: '1//FINTO-lettura-NON-DEVE-USCIRE',
  mailbox: MAILBOX,
};
const SEND_CREDENTIALS = { ...CREDENTIALS, refreshToken: '1//FINTO-invio-NON-DEVE-USCIRE' };
const marker = outboundMarker(KEY);
const base = {
  from: MAILBOX,
  to: 'cliente@rossi.example',
  subject: 'Offerta',
  body: 'Buongiorno,\nla proposta.\n',
  date: new Date('2026-11-20T09:05:03.000Z'),
  marker,
};
const PDF = new Uint8Array(Buffer.concat([Buffer.from('%PDF-1.7\n', 'latin1'), Buffer.alloc(200, 7)]));
const attachment: OutboundMessageAttachment = { filename: 'offerta-2-sito.pdf', contentType: 'application/pdf', content: PDF };
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const ref = { filename: attachment.filename, contentType: 'application/pdf', sizeBytes: PDF.length, sha256: sha(PDF) };

describe('composizione con e senza allegato', () => {
  it('senza allegati: byte per byte il messaggio di solo testo di sempre', () => {
    const expected =
      [
        `From: ${MAILBOX}`,
        'To: cliente@rossi.example',
        'Subject: Offerta',
        'Date: Fri, 20 Nov 2026 09:05:03 +0000',
        `X-Iconweave-Action: ${marker}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: base64',
      ].join('\r\n') +
      '\r\n\r\n' +
      Buffer.from('Buongiorno,\r\nla proposta.\r\n', 'utf8').toString('base64') +
      '\r\n';
    expect(composeMessage(base)).toBe(expected);
    expect(composeMessage({ ...base, attachments: [] })).toBe(expected);
  });

  it('con il PDF: multipart/mixed, testo poi PDF in base64 a righe di 76, confine dal contrassegno', () => {
    const message = composeMessage({ ...base, attachments: [attachment] });
    const boundary = multipartBoundary(marker);
    expect(boundary).toBe(`iconweave-${marker}`);
    expect(composeMessage({ ...base, attachments: [attachment] })).toBe(message);
    expect(message).not.toMatch(/[^\r]\n/);
    const [head = '', ...rest] = message.split('\r\n\r\n');
    expect(head).toContain(`Content-Type: multipart/mixed;\r\n boundary="${boundary}"`);
    expect(head).not.toContain('Content-Transfer-Encoding');
    const body = rest.join('\r\n\r\n');
    const parts = body.split(`--${boundary}`);
    // '', testo, pdf, '--\r\n'
    expect(parts).toHaveLength(4);
    expect(parts[3]).toBe('--\r\n');
    expect(parts[1]).toContain('Content-Type: text/plain; charset=utf-8');
    const text = (parts[1] ?? '').split('\r\n\r\n')[1]?.replace(/\r\n/g, '') ?? '';
    expect(Buffer.from(text, 'base64').toString('utf8')).toBe('Buongiorno,\r\nla proposta.\r\n');
    expect(parts[2]).toContain('Content-Type: application/pdf; name="offerta-2-sito.pdf"');
    expect(parts[2]).toContain('Content-Disposition: attachment; filename="offerta-2-sito.pdf"');
    expect(parts[2]).toContain('Content-Transfer-Encoding: base64');
    const encoded = (parts[2] ?? '').split('\r\n\r\n')[1] ?? '';
    for (const line of encoded.split('\r\n').filter(Boolean)) expect(line.length).toBeLessThanOrEqual(76);
    expect(sha(Buffer.from(encoded.replace(/\r\n/g, ''), 'base64'))).toBe(ref.sha256);
    for (const line of message.split('\r\n')) expect(line.length).toBeLessThanOrEqual(78);
  });

  it('allegati non ammessi ⇒ errore di composizione', () => {
    expect(() => composeMessage({ ...base, attachments: [attachment, attachment] })).toThrow(MessageCompositionError);
    expect(() => composeMessage({ ...base, attachments: [{ ...attachment, filename: 'x"\r\nBcc: a@b.example.pdf' }] })).toThrow(/Nome del file/);
    expect(() => composeMessage({ ...base, attachments: [{ ...attachment, contentType: 'text/html' as 'application/pdf' }] })).toThrow(/PDF/);
    expect(() => composeMessage({ ...base, attachments: [{ ...attachment, content: new Uint8Array() }] })).toThrow(/vuoto/);
  });
});

const request = (attachments?: unknown): ProviderRequest => ({
  organizationId: '00000000-0000-4000-8000-000000000001',
  operationType: 'mail.message.send',
  payload: {
    ...outboundMailPayload({ to: 'cliente@rossi.example', subject: 'Offerta', body: 'Testo' }),
    ...(attachments === undefined ? {} : { attachments }),
  } as JsonObject,
  idempotencyKey: KEY,
  ledgerId: '00000000-0000-4000-8000-000000000002',
});

const sender = (fake: FakeGmail, loader?: (request: ProviderRequest) => Promise<readonly OutboundMessageAttachment[]>) =>
  new GmailSendProvider({
    credentials: SEND_CREDENTIALS,
    readCredentials: CREDENTIALS,
    fetch: fake.fetch,
    timeoutMs: 200,
    ...(loader ? { attachments: loader } : {}),
  });

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ProviderError) return error;
    throw error;
  }
  throw new Error('nessun errore');
}

describe('fornitore d’invio con l’allegato', () => {
  it('allegato dichiarato e uguale ⇒ parte il messaggio multipart con il PDF', async () => {
    const fake = new FakeGmail({ ...CREDENTIALS, sendRefreshToken: SEND_CREDENTIALS.refreshToken });
    await sender(fake, async () => [attachment]).execute(request([ref]));
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]?.raw).toContain('Content-Disposition: attachment; filename="offerta-2-sito.pdf"');
  });

  it('senza allegato dichiarato e nulla di salvato: messaggio di solo testo', async () => {
    const fake = new FakeGmail({ ...CREDENTIALS, sendRefreshToken: SEND_CREDENTIALS.refreshToken });
    await sender(fake, async () => []).execute(request());
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]?.raw).not.toContain('multipart');
  });

  it('allegato non dichiarato, diverso, mancante o senza caricatore ⇒ errore certo, nessuna richiesta a Gmail', async () => {
    const cases: Array<[unknown, ((r: ProviderRequest) => Promise<readonly OutboundMessageAttachment[]>) | undefined]> = [
      [[ref], undefined],
      [[ref], async () => []],
      [[ref], async () => [{ ...attachment, filename: 'offerta-3-altro.pdf' }]],
      [[ref], async () => [{ ...attachment, content: new Uint8Array([...PDF, 0]) }]],
      [[{ ...ref, sha256: 'd'.repeat(64) }], async () => [attachment]],
      [[ref, ref], async () => [attachment, attachment]],
      [[{ ...ref, contentType: 'text/html' }], async () => [attachment]],
      [[{ ...ref, data: 'JVBERi0=' }], async () => [attachment]],
    ];
    for (const [declared, loader] of cases) {
      const fake = new FakeGmail({ ...CREDENTIALS, sendRefreshToken: SEND_CREDENTIALS.refreshToken });
      const error = await failure(sender(fake, loader).execute(request(declared)));
      expect(error).toMatchObject({ code: 'REQUEST_REJECTED', certain: true });
      expect(fake.requests).toHaveLength(0);
    }
    // file salvato ma non dichiarato nel consenso: rifiutato, mai inviato un file non approvato
    const fake = new FakeGmail({ ...CREDENTIALS, sendRefreshToken: SEND_CREDENTIALS.refreshToken });
    expect(await failure(sender(fake, async () => [attachment]).execute(request()))).toMatchObject({ code: 'REQUEST_REJECTED', certain: true });
    expect(fake.requests).toHaveLength(0);
  });

  it('lettura dell’allegato non riuscita ⇒ errore certo senza richiesta a Gmail', async () => {
    const fake = new FakeGmail({ ...CREDENTIALS, sendRefreshToken: SEND_CREDENTIALS.refreshToken });
    const error = await failure(
      sender(fake, async () => {
        throw new Error('database spento');
      }).execute(request([ref])),
    );
    expect(error).toMatchObject({ code: 'ATTACHMENT_UNAVAILABLE', certain: true });
    expect(error.message).not.toContain('database spento');
    expect(fake.requests).toHaveLength(0);
  });
});
