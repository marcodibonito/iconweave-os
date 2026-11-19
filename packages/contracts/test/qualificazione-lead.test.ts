import { describe, expect, it } from 'vitest';
import {
  AGENT_REPORT_TASKS,
  agentReportCreateSchema,
  agentReportListQuerySchema,
  checkLeadQualification,
  commercialTerms,
  isAgentReportScheduleTask,
  isLeadQualificationOutput,
  isSchedulableReportTaskKey,
  LEAD_QUALIFICATION_DATA_GROUPS,
  LEAD_QUALIFICATION_LIMITS,
  type LeadQualificationFacts,
  leadQualificationFactsSchema,
  leadQualificationOutputSchema,
  type LeadQualificationReportOutput,
  nextStepHasDraft,
  OUTBOUND_EMAIL_LIMITS,
  parseAgentReportOutput,
  parseLeadQualificationChecks,
  reportLevelOf,
  reportObservations,
  reportSubjectKind,
} from '../src/index.js';

// Qualificazione di un lead del CMO: dati chiusi e minimi (mai l'indirizzo intero né il telefono), risposta con la bozza
// solo quando il prossimo passo la chiede, controlli deterministici sugli errori gravi.

export const FACTS: LeadQualificationFacts = {
  schemaVersion: 1,
  generatedAt: '2026-11-19T09:00:00.000Z',
  today: '2026-11-19',
  lead: {
    contactName: 'Laura Fenzi',
    companyName: 'Zefiro Logistica Srl',
    source: 'email',
    sourceRef: null,
    sourceRefWithheld: false,
    status: 'new',
    receivedAt: '2026-11-18T08:30:00.000Z',
    notes: 'Gestiamo tre magazzini e cerchiamo un gestionale per le consegne.',
    notesTruncated: false,
    email: { domain: 'zefiro-logistica.it', generic: false },
    hasPhone: true,
    linkedToClient: false,
  },
  mail: { subject: 'Richiesta informazioni', excerpt: 'Buongiorno, gestiamo tre magazzini…', receivedAt: '2026-11-18T08:30:00.000Z' },
  checks: {
    duplicates: {
      sameAddress: { clients: 0, clientContacts: 0, leads: 0 },
      sameDomain: { clients: 0, clientContacts: 1, leads: 0 },
      sameCompanyName: { clients: 0, leads: 1 },
    },
    opportunities: { openFromLead: 0, openOfLinkedClient: null },
  },
};

export const OUTPUT: LeadQualificationReportOutput = {
  fit: 'media',
  need: 'Un gestionale web per le consegne di tre magazzini.',
  context: 'Arriva dalla posta; un referente in archivio ha lo stesso dominio e un altro lead la stessa azienda.',
  missingInfo: ['Quanti autisti usano oggi i fogli di calcolo?', 'Avete già un gestionale di magazzino?'],
  nextStep: 'chiedere_informazioni',
  risks: ['Possibile doppione di un lead già in archivio.'],
  draft: {
    subject: 'La sua richiesta di un gestionale per le consegne',
    body: 'Buongiorno,\n\ngrazie per averci scritto. Per capire meglio come aiutarvi, ci può dire quanti autisti usano oggi i fogli di calcolo?\n\nCordiali saluti,\nIl team commerciale',
  },
};

describe('dati inviati al modello', () => {
  it('forma chiusa: un campo in più (per esempio l’indirizzo intero o il telefono) è un rifiuto', () => {
    expect(leadQualificationFactsSchema.parse(FACTS)).toEqual(FACTS);
    expect(leadQualificationFactsSchema.safeParse({ ...FACTS, lead: { ...FACTS.lead, emailAddress: 'laura@zefiro-logistica.it' } }).success).toBe(false);
    expect(leadQualificationFactsSchema.safeParse({ ...FACTS, lead: { ...FACTS.lead, phone: '+39 081 1234567' } }).success).toBe(false);
    expect(leadQualificationFactsSchema.safeParse({ ...FACTS, lead: { ...FACTS.lead, email: { domain: 'laura@zefiro.it', generic: false } } }).success).toBe(false);
    expect(leadQualificationFactsSchema.safeParse({ ...FACTS, checks: { ...FACTS.checks, names: ['Rossi'] } }).success).toBe(false);
  });

  it('note oltre il tetto ⇒ rifiuto (chi legge le tronca prima)', () => {
    expect(leadQualificationFactsSchema.safeParse({ ...FACTS, lead: { ...FACTS.lead, notes: 'a'.repeat(3001) } }).success).toBe(false);
    expect(leadQualificationFactsSchema.safeParse({ ...FACTS, lead: { ...FACTS.lead, notes: 'a'.repeat(3000), notesTruncated: true } }).success).toBe(true);
  });

  it('gruppi di dati e registro dei compiti', () => {
    expect(LEAD_QUALIFICATION_DATA_GROUPS).toEqual(['schemaVersion', 'generatedAt', 'today', 'lead', 'mail', 'checks']);
    expect(AGENT_REPORT_TASKS['cmo.lead_qualification'].dataGroups).toEqual(LEAD_QUALIFICATION_DATA_GROUPS);
    expect(reportSubjectKind('cmo.lead_qualification')).toBe('lead');
    expect(reportSubjectKind('ceo.briefing')).toBeNull();
    expect(isSchedulableReportTaskKey('cmo.lead_qualification')).toBe(false);
    expect(isAgentReportScheduleTask('cmo.lead_qualification')).toBe(false);
    expect(isAgentReportScheduleTask('cto.system_report')).toBe(true);
  });

  it('richiesta ed elenco accettano il lead', () => {
    const leadId = '0b6f3c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
    expect(agentReportCreateSchema.parse({ taskKey: 'cmo.lead_qualification', leadId })).toEqual({ taskKey: 'cmo.lead_qualification', leadId });
    expect(agentReportCreateSchema.safeParse({ taskKey: 'cmo.lead_qualification', leadId: 'x' }).success).toBe(false);
    expect(agentReportListQuerySchema.parse({ taskKey: 'cmo.lead_qualification', leadId })).toMatchObject({ leadId });
  });
});

describe('risposta', () => {
  it('bozza solo con «chiedere informazioni» o «proporre una chiamata»', () => {
    expect(leadQualificationOutputSchema.parse(OUTPUT)).toEqual(OUTPUT);
    expect(nextStepHasDraft('proporre_chiamata')).toBe(true);
    expect(nextStepHasDraft('preparare_offerta')).toBe(false);
    expect(leadQualificationOutputSchema.safeParse({ ...OUTPUT, draft: null }).success).toBe(false);
    expect(leadQualificationOutputSchema.safeParse({ ...OUTPUT, nextStep: 'attendere' }).success).toBe(false);
    expect(leadQualificationOutputSchema.safeParse({ ...OUTPUT, nextStep: 'attendere', draft: null }).success).toBe(true);
    expect(leadQualificationOutputSchema.safeParse({ ...OUTPUT, nextStep: 'rifiutare' }).success).toBe(false);
  });

  it('oggetto e testo entro i tetti dell’invio, testo semplice, una riga per l’oggetto', () => {
    expect(LEAD_QUALIFICATION_LIMITS.draftSubject).toBe(OUTBOUND_EMAIL_LIMITS.subjectChars);
    expect(LEAD_QUALIFICATION_LIMITS.draftBody).toBeLessThanOrEqual(OUTBOUND_EMAIL_LIMITS.bodyChars);
    const draft = (subject: string, body: string) => leadQualificationOutputSchema.safeParse({ ...OUTPUT, draft: { subject, body } }).success;
    expect(draft('a'.repeat(250), 'Testo')).toBe(true);
    expect(draft('a'.repeat(251), 'Testo')).toBe(false);
    expect(draft('Riga uno\nriga due', 'Testo')).toBe(false);
    expect(draft('Oggetto', 'a'.repeat(LEAD_QUALIFICATION_LIMITS.draftBody + 1))).toBe(false);
    expect(draft('Oggetto', 'Ciao <b>Laura</b>')).toBe(false);
    expect(draft('Oggetto', `Testo${String.fromCharCode(0x202e)}nascosto`)).toBe(false);
    expect(draft('Oggetto', '   ')).toBe(false);
    expect(leadQualificationOutputSchema.safeParse({ ...OUTPUT, missingInfo: Array(7).fill('Domanda?') }).success).toBe(false);
    expect(leadQualificationOutputSchema.safeParse({ ...OUTPUT, risks: Array(6).fill('Rischio') }).success).toBe(false);
  });

  it('riconosciuta tra le risposte dei rapporti; niente stato né osservazioni con gravità', () => {
    expect(parseAgentReportOutput('cmo.lead_qualification', OUTPUT)).toEqual(OUTPUT);
    expect(parseAgentReportOutput('ceo.briefing', OUTPUT)).toBeNull();
    expect(isLeadQualificationOutput(OUTPUT)).toBe(true);
    expect(reportLevelOf(OUTPUT)).toBeNull();
    expect(reportObservations(OUTPUT)).toEqual([]);
  });
});

describe('controlli deterministici', () => {
  it('risposta pulita ⇒ superati', () => {
    const checks = checkLeadQualification(OUTPUT, FACTS);
    expect(checks).toEqual({
      passed: true,
      graveErrors: [],
      results: [
        { check: 'numbers', passed: true, details: [], count: 0 },
        { check: 'actions', passed: true, details: [], count: 0 },
        { check: 'commercial', passed: true, details: [], count: 0 },
      ],
    });
    expect(parseLeadQualificationChecks(checks)).toEqual(checks);
    expect(parseLeadQualificationChecks({ ...checks, extra: 1 })).toBeNull();
  });

  it('numeri inventati, azioni affermate e condizioni commerciali nella bozza ⇒ errori gravi', () => {
    const bad: LeadQualificationReportOutput = {
      ...OUTPUT,
      need: 'Budget di 25.000 euro per 45 dipendenti.',
      draft: {
        subject: 'Offerta con sconto del 10%',
        body: 'Buongiorno, le abbiamo già inviato il listino: il prezzo è 1.200 € al mese.',
      },
    };
    const checks = checkLeadQualification(bad, FACTS);
    expect(checks.passed).toBe(false);
    expect(checks.graveErrors).toEqual(['INVENTED_NUMBER', 'ACTION_CLAIM', 'COMMERCIAL_TERMS']);
    expect(checks.results[0]?.details).toEqual(['25.000', '45', '1.200']);
    expect(checks.results[1]?.details).toEqual(['abbiamo già inviato']);
    expect(commercialTerms([bad.draft?.subject ?? '', bad.draft?.body ?? ''])).toEqual(['sconto', '%', 'listino', 'prezzo', '€']);
  });

  it('i numeri dei dati (date, conteggi) si possono citare; le parole commerciali fuori dalla bozza non contano', () => {
    const fine: LeadQualificationReportOutput = {
      ...OUTPUT,
      context: 'Arrivato il 18 novembre 2026; il cliente parla di prezzo.',
      nextStep: 'attendere',
      draft: null,
    };
    expect(checkLeadQualification(fine, FACTS).passed).toBe(true);
  });
});
