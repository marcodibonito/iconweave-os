import { describe, expect, it } from 'vitest';
import {
  emailDomain,
  GENERIC_MAIL_DOMAINS,
  isGenericMailDomain,
  MODEL_TASKS,
  normalizeCompanyName,
  sourceRefIsAddress,
  tasksOfAgent,
  truncateText,
} from '../src/index.js';

describe('qualificazione dei lead: regole pure', () => {
  it('il compito del CMO è personale, con risposta strutturata', () => {
    expect(MODEL_TASKS['cmo.lead_qualification']).toEqual({
      agentKey: 'cmo',
      label: 'Qualificazione di un lead con bozza di risposta',
      dataClass: 'personal',
      needs: { structuredOutput: true },
    });
    expect(tasksOfAgent('cmo').map((task) => task.key)).toEqual(['cmo.drafting', 'cmo.initiative_review', 'cmo.lead_qualification', 'cmo.mail_triage', 'cmo.offer_draft', 'cmo.task_update']);
  });

  it("dell'indirizzo esce solo il dominio, in minuscolo", () => {
    expect(emailDomain(' Mario.Rossi@Rossi-Impianti.IT ')).toBe('rossi-impianti.it');
    expect(emailDomain('non un indirizzo')).toBeNull();
    expect(emailDomain(null)).toBeNull();
  });

  it('riconosce le caselle generiche, anche nei sottodomini, e non le aziendali', () => {
    for (const domain of GENERIC_MAIL_DOMAINS) expect(isGenericMailDomain(domain)).toBe(true);
    expect(isGenericMailDomain('Gmail.com')).toBe(true);
    expect(isGenericMailDomain('mail.libero.it')).toBe(true);
    expect(isGenericMailDomain('rossi-impianti.it')).toBe(false);
    expect(isGenericMailDomain('notgmail.com')).toBe(false);
  });

  it('un riferimento con un indirizzo o un telefono non esce', () => {
    expect(sourceRefIsAddress('mario@example.it')).toBe(true);
    expect(sourceRefIsAddress('+39 081 123 4567')).toBe(true);
    expect(sourceRefIsAddress('Fiera di Napoli 2026')).toBe(false);
    expect(sourceRefIsAddress('18c2f0a9b1')).toBe(false);
  });

  it('confronta le ragioni sociali senza forme giuridiche, accenti e punteggiatura', () => {
    expect(normalizeCompanyName('Rossi Impianti S.r.l.')).toBe('rossi impianti');
    expect(normalizeCompanyName('ROSSI IMPIANTI SRL')).toBe('rossi impianti');
    expect(normalizeCompanyName('Rossi-Impianti s.p.a.')).toBe('rossi impianti');
    expect(normalizeCompanyName('Caffè Società Cooperativa')).toBe('caffe');
    expect(normalizeCompanyName('  S.r.l. ')).toBeNull();
    expect(normalizeCompanyName(null)).toBeNull();
  });

  it('tronca per punti di codice e lo dice', () => {
    expect(truncateText('ciao', 10)).toEqual({ text: 'ciao', truncated: false });
    expect(truncateText('😀😀😀', 2)).toEqual({ text: '😀😀', truncated: true });
  });
});
