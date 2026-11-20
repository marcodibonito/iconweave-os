import { describe, expect, it } from 'vitest';
import * as core from '../../core/src/outbound-mail-rules.js';
import { payloadHash } from '../../core/src/canonical.js';
import * as pdfRules from '../../core/src/proposal-pdf-rules.js';
import {
  type ApprovalEvaluation,
  OUTBOUND_EMAIL_LIMITS,
  outboundEmailCreateSchema,
  outboundEmailState,
  type OutboundEmailStateInput,
  OUTBOUND_ATTACHMENT_LIMITS,
  outboundMailPayload,
  outboundRecipientsQuerySchema,
  readOutboundMailAttachments,
  paymentReminderPrepareSchema,
  reminderTemplateConfirmSchema,
} from '../src/index.js';

// Invio di email: richieste, payload e stato in parole-codice ricavato da consenso e registro.

const base: OutboundEmailStateInput = {
  approvalStatus: 'PENDING',
  expiredByTime: false,
  ledgerStatus: null,
  ledgerManual: false,
  ledgerError: null,
  lastEvaluation: null,
  lastRequeuedAt: null,
};
const evaluation = (over: Partial<ApprovalEvaluation>): ApprovalEvaluation => ({
  outcome: 'ALLOW',
  ruleCode: 'ALLOWED_WITH_APPROVAL',
  at: '2026-11-15T10:00:00.000Z',
  providerNotRegistered: false,
  ...over,
});
const code = (over: Partial<OutboundEmailStateInput>) => outboundEmailState({ ...base, ...over });

describe('stato della email in uscita', () => {
  it('dal consenso: in attesa, rifiutata, scaduta (anche solo per il tempo), revocata', () => {
    expect(code({}).code).toBe('awaiting_approval');
    expect(code({ approvalStatus: 'REJECTED' })).toMatchObject({ code: 'rejected', final: true });
    expect(code({ approvalStatus: 'EXPIRED' }).code).toBe('approval_expired');
    expect(code({ approvalStatus: 'APPROVED', expiredByTime: true }).code).toBe('approval_expired');
    expect(code({ approvalStatus: 'REVOKED' }).code).toBe('approval_revoked');
  });

  it('approvata: in coda finché il worker non la rivaluta; non partita con il motivo; rilanciata ⇒ di nuovo in coda', () => {
    expect(code({ approvalStatus: 'APPROVED' })).toMatchObject({ code: 'approved_queued', final: false });
    expect(code({ approvalStatus: 'APPROVED', lastEvaluation: evaluation({ outcome: 'DENY', ruleCode: 'EMERGENCY_STOP' }) })).toMatchObject({
      code: 'approved_not_sent',
      reason: { code: 'EMERGENCY_STOP' },
    });
    expect(code({ approvalStatus: 'APPROVED', lastEvaluation: evaluation({ providerNotRegistered: true }) }).reason?.code).toBe('PROVIDER_NOT_REGISTERED');
    expect(
      code({
        approvalStatus: 'APPROVED',
        lastEvaluation: evaluation({ blockedBy: { code: 'RECIPIENT_NOT_IN_REGISTRY', reason: 'Indirizzo tolto' } }),
      }).reason,
    ).toEqual({ code: 'RECIPIENT_NOT_IN_REGISTRY', text: 'Indirizzo tolto' });
    expect(
      code({
        approvalStatus: 'APPROVED',
        lastEvaluation: evaluation({ outcome: 'DENY', ruleCode: 'EMERGENCY_STOP' }),
        lastRequeuedAt: '2026-11-15T11:00:00.000Z',
      }).code,
    ).toBe('approved_queued');
  });

  it('usata: in invio, inviata, chiusa a mano, incerta, fallita con il codice del fornitore, annullata', () => {
    const consumed = { approvalStatus: 'CONSUMED' as const };
    expect(code({ ...consumed, ledgerStatus: 'EXECUTING' }).code).toBe('sending');
    expect(code({ ...consumed, ledgerStatus: 'COMPLETED' })).toMatchObject({ code: 'sent', final: true });
    expect(code({ ...consumed, ledgerStatus: 'COMPLETED', ledgerManual: true }).code).toBe('sent_manual');
    expect(code({ ...consumed, ledgerStatus: 'UNKNOWN', ledgerError: 'TIMEOUT: Gmail non ha risposto' })).toMatchObject({
      code: 'uncertain',
      final: false,
      reason: { code: 'TIMEOUT' },
    });
    expect(code({ ...consumed, ledgerStatus: 'RECONCILING' }).code).toBe('uncertain');
    expect(code({ ...consumed, ledgerStatus: 'FAILED', ledgerError: 'RATE_LIMITED: Gmail chiede di rallentare' }).reason?.code).toBe('RATE_LIMITED');
    expect(code({ ...consumed, ledgerStatus: 'FAILED', ledgerManual: true }).code).toBe('not_sent_manual');
    expect(code({ ...consumed, ledgerStatus: 'CANCELLED' }).code).toBe('cancelled');
  });
});

describe('richieste', () => {
  it('nuova email: controparte, destinatario, oggetto e testo; niente cc, allegati, azienda o agente', () => {
    const body = { counterpartyKind: 'client', counterpartyId: '00000000-0000-4000-8000-000000000001', to: ' a@b.example ', subject: 'x', body: 'y' };
    expect(outboundEmailCreateSchema.parse(body).to).toBe('a@b.example');
    for (const extra of [{ cc: ['c@d.example'] }, { attachments: [] }, { organizationId: 'x' }, { agentKey: 'cmo' }, { html: '<b>' }]) {
      expect(outboundEmailCreateSchema.safeParse({ ...body, ...extra }).success).toBe(false);
    }
  });

  it('indirizzi ammessi: esattamente una controparte; solleciti: clienti non ripetuti; conferma del modello', () => {
    expect(outboundRecipientsQuerySchema.safeParse({}).success).toBe(false);
    const id = '00000000-0000-4000-8000-000000000001';
    expect(outboundRecipientsQuerySchema.safeParse({ clientId: id, leadId: id }).success).toBe(false);
    expect(outboundRecipientsQuerySchema.safeParse({ leadId: id }).success).toBe(true);
    expect(paymentReminderPrepareSchema.safeParse({ clientIds: [id, id] }).success).toBe(false);
    expect(paymentReminderPrepareSchema.safeParse({ clientIds: [] }).success).toBe(false);
    expect(reminderTemplateConfirmSchema.parse({ expectedVersion: 0 })).toEqual({ expectedVersion: 0 });
  });

  it('payload: alias della casella e un solo destinatario', () => {
    expect(outboundMailPayload({ to: 'a@b.example', subject: 's', body: 'b' })).toEqual({
      mailbox: 'mail:casella-configurata',
      to: ['a@b.example'],
      subject: 's',
      body: 'b',
    });
  });

  it('allegato (puntata 40): solo se c’è; senza allegati payload e impronta di sempre', () => {
    const plain = outboundMailPayload({ to: 'a@b.example', subject: 's', body: 'b' });
    expect(outboundMailPayload({ to: 'a@b.example', subject: 's', body: 'b', attachments: [] })).toEqual(plain);
    expect(Object.keys(plain)).toEqual(['mailbox', 'to', 'subject', 'body']);
    // impronta di un payload a quattro chiavi scritta prima della 0034: invariata
    expect(payloadHash(plain)).toBe(payloadHash({ mailbox: 'mail:casella-configurata', to: ['a@b.example'], subject: 's', body: 'b' }));
    const ref = { filename: 'offerta-1-x.pdf', contentType: 'application/pdf' as const, sizeBytes: 10, sha256: 'a'.repeat(64) };
    const withPdf = outboundMailPayload({ to: 'a@b.example', subject: 's', body: 'b', attachments: [ref] });
    expect(withPdf.attachments).toEqual([ref]);
    expect(payloadHash(withPdf)).not.toBe(payloadHash(plain));
    expect(readOutboundMailAttachments(withPdf)).toEqual([ref]);
    expect(readOutboundMailAttachments(plain)).toEqual([]);
    expect(readOutboundMailAttachments({ attachments: 'x' })).toEqual([]);
  });

  it('i tetti dell’allegato coincidono con quelli di @iconweave/core', () => {
    expect(OUTBOUND_ATTACHMENT_LIMITS).toEqual({
      maxCount: pdfRules.OUTBOUND_MAX_ATTACHMENTS,
      maxBytes: pdfRules.PROPOSAL_PDF_MAX_BYTES,
      filenameChars: pdfRules.PROPOSAL_PDF_FILENAME_MAX,
      contentType: pdfRules.PROPOSAL_PDF_CONTENT_TYPE,
    });
  });

  it('i tetti coincidono con quelli di @iconweave/core', () => {
    expect(OUTBOUND_EMAIL_LIMITS).toEqual({
      subjectChars: core.OUTBOUND_SUBJECT_MAX,
      bodyChars: core.OUTBOUND_BODY_MAX,
      bodyLines: core.OUTBOUND_BODY_MAX_LINES,
    });
  });
});
