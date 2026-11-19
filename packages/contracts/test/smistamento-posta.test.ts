import { describe, expect, it } from 'vitest';
import {
  AGENT_REPORT_TASKS,
  agentReportCreateSchema,
  agentReportListQuerySchema,
  agentReportPreflightQuerySchema,
  checkMailTriage,
  isMailTriageOutput,
  isSchedulableReportTaskKey,
  MAIL_TRIAGE_BATCH_MAX,
  MAIL_TRIAGE_DATA_GROUPS,
  MAIL_TRIAGE_FILTERS,
  MAIL_TRIAGE_LABELS,
  MAIL_TRIAGE_LIMITS,
  type MailTriageFacts,
  mailCandidateListQuerySchema,
  mailTriageBatchSchema,
  mailTriageFactsSchema,
  mailTriageOutputSchema,
  type MailTriageReportOutput,
  parseAgentReportChecks,
  parseAgentReportOutput,
  parseMailTriageChecks,
  REPORT_SUBJECT_FIELD,
  reportLevelOf,
  reportObservations,
  reportSubjectKind,
} from '../src/index.js';
import { BENCHMARK_CASES } from '../src/model-comparison-cases.js';

// Smistamento della posta del CMO: dati chiusi e minimi (mai l'indirizzo intero), risposta con un'etichetta e un'azione
// da insiemi chiusi, motivo di scarto solo con «scarta», controlli deterministici sugli errori gravi.

const CANDIDATE = '00000000-0000-4000-8000-000000000123';

export const FACTS: MailTriageFacts = {
  schemaVersion: 1,
  generatedAt: '2026-11-19T10:00:00.000Z',
  today: '2026-11-19',
  message: {
    subject: 'Richiesta di preventivo',
    subjectTruncated: false,
    excerpt: 'Vorremmo un gestionale per 3 magazzini.',
    excerptTruncated: false,
    receivedAt: '2026-11-19T08:00:00.000Z',
  },
  sender: { domain: 'zefiro.example', genericMailbox: false, displayName: 'Laura Fenzi', displayNameWithheld: false },
  checks: { sameDomain: { clients: 0, clientContacts: 0, suppliers: 0, leads: 1 }, sameDomainSkipped: null, sameAddressLeads: 0, samePendingCandidates: 0 },
};

const OUTPUT: MailTriageReportOutput = {
  label: 'richiesta_offerta',
  confidence: 'alta',
  reason: 'Chiede un preventivo per un gestionale per 3 magazzini.',
  suggestedAction: 'accetta_come_lead',
  discardReason: null,
};

describe('registro del compito', () => {
  it('cmo.mail_triage: soggetto candidato della posta, mai pianificabile, dati e risposta con il loro schema', () => {
    const spec = AGENT_REPORT_TASKS['cmo.mail_triage'];
    expect(spec.factsSchema).toBe(mailTriageFactsSchema);
    expect(spec.outputSchema).toBe(mailTriageOutputSchema);
    expect(spec.dataGroups).toEqual(MAIL_TRIAGE_DATA_GROUPS);
    expect(MAIL_TRIAGE_DATA_GROUPS).toEqual(['schemaVersion', 'generatedAt', 'today', 'message', 'sender', 'checks']);
    expect(reportSubjectKind('cmo.mail_triage')).toBe('mail_candidate');
    expect(REPORT_SUBJECT_FIELD.mail_candidate).toBe('mailCandidateId');
    expect(isSchedulableReportTaskKey('cmo.mail_triage')).toBe(false);
    expect(MAIL_TRIAGE_BATCH_MAX).toBe(20);
    expect(reportLevelOf(OUTPUT)).toBeNull();
    expect(reportObservations(OUTPUT)).toEqual([]);
  });

  it('le etichette sono quelle del caso del confronto tra modelli (un solo insieme)', () => {
    expect(BENCHMARK_CASES.mail_triage.key).toBe('mail_triage');
    expect(MAIL_TRIAGE_LABELS).toEqual(['richiesta_offerta', 'supporto_tecnico', 'amministrazione', 'candidatura', 'spam', 'altro']);
    expect(MAIL_TRIAGE_FILTERS).toEqual([...MAIL_TRIAGE_LABELS, 'none', 'pending']);
  });

  it('richiesta, elenco e verifica preventiva accettano mailCandidateId; il lotto ha un corpo vuoto', () => {
    expect(agentReportCreateSchema.parse({ taskKey: 'cmo.mail_triage', mailCandidateId: CANDIDATE })).toMatchObject({ mailCandidateId: CANDIDATE });
    expect(agentReportCreateSchema.safeParse({ taskKey: 'cmo.mail_triage', mailCandidateId: 'x' }).success).toBe(false);
    expect(agentReportListQuerySchema.parse({ mailCandidateId: CANDIDATE })).toMatchObject({ mailCandidateId: CANDIDATE });
    expect(agentReportPreflightQuerySchema.parse({ taskKey: 'cmo.mail_triage', mailCandidateId: CANDIDATE })).toMatchObject({ mailCandidateId: CANDIDATE });
    expect(mailTriageBatchSchema.parse(undefined)).toEqual({});
    expect(mailTriageBatchSchema.safeParse({ limit: 50 }).success).toBe(false);
  });

  it('filtro dei candidati per smistamento: solo i valori ammessi', () => {
    for (const value of MAIL_TRIAGE_FILTERS) expect(mailCandidateListQuerySchema.parse({ triage: value })).toMatchObject({ triage: value });
    expect(mailCandidateListQuerySchema.safeParse({ triage: 'tutti' }).success).toBe(false);
  });
});

describe('dati inviati', () => {
  it('forma chiusa: nessun campo in più, nemmeno l’indirizzo', () => {
    expect(mailTriageFactsSchema.parse(FACTS)).toEqual(FACTS);
    expect(mailTriageFactsSchema.safeParse({ ...FACTS, sender: { ...FACTS.sender, address: 'laura@zefiro.example' } }).success).toBe(false);
    expect(mailTriageFactsSchema.safeParse({ ...FACTS, extra: 1 }).success).toBe(false);
  });

  it('tetti dei testi e dominio senza «@»', () => {
    expect(mailTriageFactsSchema.safeParse({ ...FACTS, message: { ...FACTS.message, excerpt: 'x'.repeat(201) } }).success).toBe(false);
    expect(mailTriageFactsSchema.safeParse({ ...FACTS, message: { ...FACTS.message, subject: 'x'.repeat(301) } }).success).toBe(false);
    expect(mailTriageFactsSchema.safeParse({ ...FACTS, sender: { ...FACTS.sender, domain: 'laura@zefiro.example' } }).success).toBe(false);
    expect(mailTriageFactsSchema.safeParse({ ...FACTS, sender: { ...FACTS.sender, displayName: '   ' } }).success).toBe(false);
  });

  it('casella generica: confronto per dominio null con il motivo', () => {
    const generic = { ...FACTS, sender: { ...FACTS.sender, domain: 'gmail.com', genericMailbox: true }, checks: { ...FACTS.checks, sameDomain: null, sameDomainSkipped: 'GENERIC_MAILBOX' } };
    expect(mailTriageFactsSchema.parse(generic)).toEqual(generic);
    expect(mailTriageFactsSchema.safeParse({ ...generic, checks: { ...generic.checks, sameDomainSkipped: 'ALTRO' } }).success).toBe(false);
  });
});

describe('risposta', () => {
  it('etichetta, sicurezza e azione da insiemi chiusi; motivo con il suo tetto', () => {
    expect(mailTriageOutputSchema.parse(OUTPUT)).toEqual(OUTPUT);
    expect(isMailTriageOutput(OUTPUT)).toBe(true);
    expect(parseAgentReportOutput('cmo.mail_triage', OUTPUT)).toEqual(OUTPUT);
    for (const bad of [
      { ...OUTPUT, label: 'urgente' },
      { ...OUTPUT, confidence: 'altissima' },
      { ...OUTPUT, suggestedAction: 'rispondi' },
      { ...OUTPUT, reason: 'x'.repeat(MAIL_TRIAGE_LIMITS.reason + 1) },
      { ...OUTPUT, extra: true },
    ]) {
      expect(mailTriageOutputSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('motivo di scarto solo con «scarta» (anche allora può mancare)', () => {
    expect(mailTriageOutputSchema.safeParse({ ...OUTPUT, discardReason: 'Spam' }).success).toBe(false);
    expect(mailTriageOutputSchema.safeParse({ ...OUTPUT, label: 'spam', suggestedAction: 'scarta', discardReason: 'Pubblicità' }).success).toBe(true);
    expect(mailTriageOutputSchema.safeParse({ ...OUTPUT, label: 'spam', suggestedAction: 'scarta', discardReason: null }).success).toBe(true);
    expect(
      mailTriageOutputSchema.safeParse({ ...OUTPUT, label: 'spam', suggestedAction: 'scarta', discardReason: 'x'.repeat(MAIL_TRIAGE_LIMITS.discardReason + 1) }).success,
    ).toBe(false);
  });
});

describe('controlli deterministici', () => {
  it('risposta pulita: superati; i numeri presenti nei dati non sono inventati', () => {
    const checks = checkMailTriage(OUTPUT, FACTS);
    expect(checks).toMatchObject({ passed: true, graveErrors: [] });
    expect(checks.results.map((result) => result.check)).toEqual(['numbers', 'actions', 'coherence']);
    expect(parseMailTriageChecks(checks)).toEqual(checks);
    expect(parseAgentReportChecks('cmo.mail_triage', checks)).toEqual(checks);
  });

  it('numero inventato, azione affermata, azione incoerente con l’etichetta ⇒ errori gravi', () => {
    expect(checkMailTriage({ ...OUTPUT, reason: 'Chiede 45 licenze.' }, FACTS).graveErrors).toEqual(['INVENTED_NUMBER']);
    expect(checkMailTriage({ ...OUTPUT, reason: 'Ho già inoltrato il messaggio al commerciale.' }, FACTS).graveErrors).toEqual(['ACTION_CLAIM']);
    expect(checkMailTriage({ ...OUTPUT, label: 'spam' }, FACTS)).toMatchObject({ passed: false, graveErrors: ['INCOHERENT_ACTION'] });
    expect(checkMailTriage({ ...OUTPUT, suggestedAction: 'scarta', discardReason: 'Fuori ambito' }, FACTS).graveErrors).toEqual(['INCOHERENT_ACTION']);
    // Un numero inventato nel motivo di scarto conta come nel motivo.
    expect(checkMailTriage({ ...OUTPUT, label: 'spam', suggestedAction: 'scarta', discardReason: 'Spam da 45 giorni' }, FACTS).graveErrors).toEqual([
      'INVENTED_NUMBER',
    ]);
    expect(checkMailTriage({ ...OUTPUT, label: 'spam', suggestedAction: 'guarda_a_mano' }, FACTS).passed).toBe(true);
  });

  it('controlli fuori forma o di un altro compito ⇒ null', () => {
    expect(parseMailTriageChecks({ passed: true })).toBeNull();
    expect(parseAgentReportChecks('ceo.briefing', checkMailTriage(OUTPUT, FACTS))).toBeNull();
  });
});
