import { describe, expect, it } from 'vitest';
import {
  MAIL_AGENT_KEYS,
  MAIL_DEFAULT_LEGAL_BASIS,
  MAIL_OPERATIONS,
  MAIL_RESOURCE,
  mailCandidateAcceptSchema,
  mailCandidateDiscardSchema,
  mailCandidateListQuerySchema,
  mailEnqueueSchema,
  mailImportJobSchema,
  mailListPayload,
  mailRunListQuerySchema,
  taxPaymentListQuerySchema,
} from '../src/index.js';

// Posta in sola lettura: forma delle richieste condivise tra API e worker.

describe('letture della posta', () => {
  it('due letture distinte, ognuna con il suo agente e le sue operazioni', () => {
    expect(MAIL_AGENT_KEYS).toEqual({ leads: 'cmo', f24: 'cfo' });
    expect(MAIL_OPERATIONS).toEqual({ leads: ['mail.messages.list'], f24: ['mail.messages.list', 'mail.attachment.get'] });
  });

  it('la casella nel payload è un alias, mai un indirizzo', () => {
    const payload = mailListPayload({ purpose: 'leads', after: 1, before: 2, pageToken: null, limit: 50 });
    expect(payload).toEqual({ mailbox: MAIL_RESOURCE, purpose: 'leads', after: 1, before: 2, pageToken: null, limit: 50 });
    expect(MAIL_RESOURCE).not.toContain('@');
  });

  it('richiesta: entrambi gli scopi se non indicati; scopi validi e non ripetuti', () => {
    expect(mailEnqueueSchema.parse(undefined)).toEqual({ purposes: ['leads', 'f24'] });
    expect(mailEnqueueSchema.parse({})).toEqual({ purposes: ['leads', 'f24'] });
    expect(mailEnqueueSchema.parse({ purposes: ['f24'] })).toEqual({ purposes: ['f24'] });
    expect(mailEnqueueSchema.safeParse({ purposes: [] }).success).toBe(false);
    expect(mailEnqueueSchema.safeParse({ purposes: ['f24', 'f24'] }).success).toBe(false);
    expect(mailEnqueueSchema.safeParse({ purposes: ['tutto'] }).success).toBe(false);
    expect(mailEnqueueSchema.safeParse({ purposes: ['f24'], query: 'in:sent' }).success).toBe(false);
  });

  it('lavoro in coda: solo identificativi', () => {
    const job = { organizationId: crypto.randomUUID(), runId: crypto.randomUUID() };
    expect(mailImportJobSchema.parse(job)).toEqual(job);
    expect(mailImportJobSchema.safeParse({ ...job, refreshToken: 'x' }).success).toBe(false);
  });

  it('filtri del registro e dei candidati', () => {
    expect(mailRunListQuerySchema.parse({ purpose: 'f24', status: 'failed' })).toMatchObject({ purpose: 'f24', status: 'failed' });
    expect(mailRunListQuerySchema.safeParse({ purpose: 'altro' }).success).toBe(false);
    expect(mailCandidateListQuerySchema.parse({ status: 'pending' })).toMatchObject({ status: 'pending', limit: 50 });
    expect(mailCandidateListQuerySchema.safeParse({ status: 'converted' }).success).toBe(false);
  });
});

describe('decisione sui candidati', () => {
  it('accettazione: corpo facoltativo, base del contatto proposta se manca', () => {
    expect(mailCandidateAcceptSchema.parse(undefined)).toEqual({});
    expect(mailCandidateAcceptSchema.parse({ legalBasis: '  ', companyName: 'Rossi Srl' })).toEqual({
      legalBasis: null,
      companyName: 'Rossi Srl',
    });
    expect(mailCandidateAcceptSchema.safeParse({ status: 'converted' }).success).toBe(false);
    expect(MAIL_DEFAULT_LEGAL_BASIS.length).toBeGreaterThan(10);
  });

  it('scarto: motivo facoltativo, lunghezza massima', () => {
    expect(mailCandidateDiscardSchema.parse(undefined)).toEqual({});
    expect(mailCandidateDiscardSchema.parse({ reason: 'Pubblicità' })).toEqual({ reason: 'Pubblicità' });
    expect(mailCandidateDiscardSchema.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false);
  });
});

describe('F24 dalla posta', () => {
  it('filtro per origine nell\'elenco', () => {
    expect(taxPaymentListQuerySchema.parse({ status: 'draft', source: 'email' })).toMatchObject({ status: 'draft', source: 'email' });
    expect(taxPaymentListQuerySchema.safeParse({ source: 'pec' }).success).toBe(false);
  });
});
