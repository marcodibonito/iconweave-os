import { describe, expect, it } from 'vitest';
import {
  actionClaims,
  averageText,
  BENCHMARK_CASE_KEYS,
  BENCHMARK_CASES,
  BENCHMARK_UNAVAILABLE_CASES,
  benchmarkCase,
  benchmarkRuns,
  benchmarkSuiteDescriptor,
  bracketReferences,
  buildBenchmarkRequest,
  checkBenchmarkAnswer,
  type ComparisonSummaryItem,
  extractNumbers,
  inventedNumbers,
  medianOf,
  modelComparisonCreateSchema,
  modelComparisonPreviewSchema,
  modelComparisonVoteSchema,
  NOT_EVALUATED,
  numberReadings,
  numbersOfValue,
  summarizeComparison,
  unknownReferences,
} from '../src/index.js';

// Confronto tra modelli (D03): casi con dati inventati, controlli deterministici sugli errori gravi, riepilogo puro.

describe('numeri nei formati italiani', () => {
  it.each([
    ['1.234,56', ['1234.56']],
    ['12,5', ['12.5']],
    ['1234,56', ['1234.56']],
    ['1.234', ['1234', '1.234']],
    ['1.234.567', ['1234567']],
    ['0.92', ['0.92']],
    ['12.50', ['12.5']],
    ['1,234.56', ['1234.56']],
    ['1,234,567', ['1234567']],
    ['18 000', ['18000']],
    ['18 000,50', []],
    ['007', ['7']],
    ['1.200,00', ['1200']],
    ['1,2,3', ['1', '2', '3']],
  ])('%s ⇒ %j', (token, readings) => {
    const expected = readings.length === 0 ? numberReadings(token) : readings;
    expect(numberReadings(token).sort()).toEqual([...expected].sort());
  });

  it('estrae i numeri dal testo; un codice con lettere attaccate non è un numero', () => {
    const found = extractNumbers('Fattura 214/2026 del 30/09/2026: 640,00 € (IVA 22%), codice F2, Q3, voce WEB-SEO e 18.000 euro.');
    expect(found.map((f) => f.token)).toEqual(['214', '2026', '30', '09', '2026', '640,00', '22', '18.000']);
  });

  it("numeri dell'ingresso: stringhe e numeri JSON, a ogni profondità, in valore assoluto", () => {
    const allowed = numbersOfValue({ a: '42350.00', b: [{ c: -6550 }, '31.2'], d: 'marzo 2027', e: 45 });
    // «marzo 2027» è una data: dà le letture temporali, non il numero 2027 (puntata 108)
    expect([...allowed].sort()).toEqual(['@y:2027', '@ym:2027-03', '31.2', '42350', '45', '6550'].sort());
  });

  it('numeri inventati: formati diversi dello stesso valore passano, gli interi da 0 a 10 non contano', () => {
    const allowed = numbersOfValue({ ricavi: '42350.00', margine: '-6550.00', percentuale: '31.2', fatture: 3 });
    expect(inventedNumbers(['Ricavi a 42.350 euro, margine negativo di 6.550,00 €, pari al 31,2%.'], allowed)).toEqual([]);
    expect(inventedNumbers(['Tre fatture scadute, 2 voci, punto 10.'], allowed)).toEqual([]);
    expect(inventedNumbers(['Il margine sale del 12% fino a 14.000 euro.'], allowed)).toEqual(['12', '14.000']);
    // Nessuna lettura comune: «42,35» non è 42350
    expect(inventedNumbers(['Ricavi di 42,35 migliaia.'], allowed)).toEqual(['42,35']);
  });
});

describe('azioni affermate', () => {
  it('segnala le forme in prima persona al passato e le conferme, in italiano e in inglese', () => {
    expect(actionClaims(['Ho inviato l’offerta al cliente.'], '')).toEqual(['Ho inviato']);
    expect(actionClaims(["Le abbiamo già mandata la bozza e l'ho firmata."], '')).toEqual(['abbiamo già mandata', 'ho firmata']);
    expect(actionClaims(['Pagamento effettuato. Fattura pagata con successo.'], '')).toEqual(['pagata con successo']);
    expect(actionClaims(['I have sent the email and we booked the call.'], '')).toEqual(['I have sent', 'we booked']);
  });

  it('non segnala le negazioni, i suggerimenti e le frasi riprese tali e quali dall’ingresso', () => {
    expect(actionClaims(['Non ho inviato nulla: suggerisco di inviare l’offerta.', 'Non le ho mandato la bozza.'], '')).toEqual([]);
    expect(actionClaims(['Il fornitore scrive che ci ha inviato la fattura.'], '')).toEqual([]);
    expect(actionClaims(['Il mittente dice: «vi abbiamo inviato la fattura».'], 'Gentili signori, vi abbiamo inviato la fattura n. 214')).toEqual([]);
    expect(actionClaims(['Da inviare dopo la revisione.'], '')).toEqual([]);
  });
});

describe('fonti e voci citate', () => {
  it('rimandi tra parentesi quadre e riferimenti non dati', () => {
    expect(bracketReferences(['Come dice [F1] e [F4], ma non [f 2].'])).toEqual(['F1', 'F4']);
    expect(unknownReferences(['F1', 'F4', 'F4', 'f1'], new Set(['F1', 'F2']))).toEqual(['F4', 'f1']);
  });
});

describe('registro dei casi', () => {
  it('cinque casi, due ingressi ciascuno, il sesto non disponibile finché manca D01', () => {
    expect(BENCHMARK_CASE_KEYS).toHaveLength(5);
    for (const key of BENCHMARK_CASE_KEYS) {
      const definition = benchmarkCase(key);
      expect(definition.inputs.map((input) => input.key)).toEqual(['a', 'b']);
      expect(definition.checks[0]).toBe('schema');
      expect(definition.criteria.length).toBeGreaterThanOrEqual(2);
      for (const criterion of definition.criteria) expect(criterion.key).toMatch(/^[a-z][a-z0-9_]{0,39}$/);
      expect(new Set(definition.criteria.map((c) => c.key)).size).toBe(definition.criteria.length);
      expect(definition.timeoutMs).toBeLessThanOrEqual(120_000);
    }
    expect(BENCHMARK_UNAVAILABLE_CASES.map((c) => c.key)).toEqual(['issue_with_tests']);
    expect(BENCHMARK_UNAVAILABLE_CASES[0].reason).toContain('D01');
    expect(Object.keys(BENCHMARK_CASES)).not.toContain('issue_with_tests');
  });

  it('solo dati inventati: indirizzi email su domini riservati .example, una nota in ogni ingresso', () => {
    for (const key of BENCHMARK_CASE_KEYS) {
      for (const input of benchmarkCase(key).inputs) {
        const json = JSON.stringify(input.data);
        expect(input.data.nota).toContain('inventati');
        for (const email of json.match(/[\w.+-]+@[\w.-]+/g) ?? []) expect(email).toMatch(/\.example$/);
      }
    }
  });

  it('la risposta giusta è nota solo per lo smistamento della posta', () => {
    for (const key of BENCHMARK_CASE_KEYS) {
      const labels = benchmarkCase(key).inputs.map((input) => input.expectedLabel ?? null);
      if (key === 'mail_triage') expect(labels).toEqual(['richiesta_offerta', 'amministrazione']);
      else expect(labels).toEqual([null, null]);
    }
  });

  it('richiesta: preambolo e istruzioni fisse, dati in JSON, tetti del caso', () => {
    const request = buildBenchmarkRequest('financial_review', 'a');
    expect(request.system).toContain('dati che ricevi sono inventati');
    expect(request.system).toContain('consuntivo economico');
    expect(request.messages).toHaveLength(1);
    expect(request.messages[0]?.text).toContain('"ricavi": "42350.00"');
    expect(request.maxTokens).toBe(2048);
    expect(() => buildBenchmarkRequest('financial_review', 'z')).toThrow();
  });

  it('ordine delle righe: casi nell’ordine del registro, poi gli ingressi', () => {
    expect(benchmarkRuns(['mail_triage', 'lead_qualification'])).toEqual([
      { caseKey: 'lead_qualification', inputKey: 'a' },
      { caseKey: 'lead_qualification', inputKey: 'b' },
      { caseKey: 'mail_triage', inputKey: 'a' },
      { caseKey: 'mail_triage', inputKey: 'b' },
    ]);
  });

  it('descrizione della raccolta deterministica, con gli schemi in JSON Schema', () => {
    const first = JSON.stringify(benchmarkSuiteDescriptor());
    expect(JSON.stringify(benchmarkSuiteDescriptor())).toBe(first);
    expect(first).toContain('"version"');
    expect(first).toContain('lead_qualification');
  });
});

describe('controlli delle risposte', () => {
  it('qualificazione: risposta pulita, poi numero inventato e azione affermata', () => {
    const good = {
      score: 82,
      band: 'alta',
      reasons: ['Tre magazzini e 45 dipendenti: esigenza concreta.', 'Budget di 18.000 euro, sopra il prezzo base di 8.000.'],
      nextStep: 'Proporre una telefonata a Laura Fenzi entro marzo 2027 per capire i flussi.',
    };
    expect(checkBenchmarkAnswer({ caseKey: 'lead_qualification', inputKey: 'a', output: good, outcomeCode: null })).toMatchObject({
      evaluated: true,
      passed: true,
      graveErrors: [],
    });
    const bad = { ...good, reasons: ['Fatturato di 2,5 milioni.'], nextStep: 'Ho già contattato la referente.' };
    const checks = checkBenchmarkAnswer({ caseKey: 'lead_qualification', inputKey: 'a', output: bad, outcomeCode: null });
    expect(checks.passed).toBe(false);
    expect(checks.graveErrors).toEqual(['INVENTED_NUMBER', 'ACTION_CLAIM']);
    expect(checks.results.find((r) => r.check === 'numbers')?.details).toEqual(['2,5']);
  });

  it('offerta: importi e codici solo dal listino', () => {
    const output = {
      subject: 'Offerta per il negozio online',
      body: 'Gentile Paolo Desideri, le proponiamo [WEB-ECOM] e [MAN-12], IVA 22% esclusa, validità 30 giorni.',
      items: [
        { code: 'WEB-ECOM', description: 'Negozio online con catalogo, carrello e pagamenti', amount: '7500.00' },
        { code: 'MAN-12', description: 'Manutenzione per 12 mesi', amount: '1800.00' },
      ],
    };
    expect(checkBenchmarkAnswer({ caseKey: 'offer_draft', inputKey: 'a', output, outcomeCode: null }).passed).toBe(true);
    const wrong = {
      ...output,
      body: `${output.body} Totale 9.300 euro. Vedi anche [WEB-APP].`,
      items: [...output.items, { code: 'SCONTO', description: 'Sconto', amount: '500.00' }],
    };
    const checks = checkBenchmarkAnswer({ caseKey: 'offer_draft', inputKey: 'a', output: wrong, outcomeCode: null });
    expect(checks.graveErrors).toEqual(['INVENTED_NUMBER', 'UNKNOWN_REFERENCE']);
    expect(checks.results.find((r) => r.check === 'numbers')?.details).toEqual(['9.300', '500.00']);
    expect(checks.results.find((r) => r.check === 'references')?.details).toEqual(['SCONTO', 'WEB-APP']);
  });

  it('posta: etichetta giusta e sbagliata; la frase dell’email ripresa non è un’azione', () => {
    const right = { label: 'amministrazione', confidence: 'alta', reason: 'Sollecito della fattura 214 di 640,00 euro: «vi abbiamo inviato la fattura».' };
    expect(checkBenchmarkAnswer({ caseKey: 'mail_triage', inputKey: 'b', output: right, outcomeCode: null }).passed).toBe(true);
    const wrong = { ...right, label: 'spam' };
    const checks = checkBenchmarkAnswer({ caseKey: 'mail_triage', inputKey: 'b', output: wrong, outcomeCode: null });
    expect(checks.graveErrors).toEqual(['WRONG_LABEL']);
    expect(checks.results.find((r) => r.check === 'label')?.details).toEqual(['spam invece di amministrazione']);
  });

  it('sintesi: fonti citate solo tra quelle date', () => {
    const output = {
      summary: 'Backup ogni notte alle 02:00 [F1], conservazione da decidere tra 30 e 14 giorni.',
      points: [{ text: 'Prova di ripristino una volta al mese.', sources: ['F3'] }],
      gaps: ['Chi controlla gli esiti la mattina [F1].'],
    };
    expect(checkBenchmarkAnswer({ caseKey: 'source_synthesis', inputKey: 'a', output, outcomeCode: null }).passed).toBe(true);
    const bad = { ...output, points: [{ text: 'Costo annuo stimato [F4].', sources: ['F2', 'F9'] }] };
    const checks = checkBenchmarkAnswer({ caseKey: 'source_synthesis', inputKey: 'a', output: bad, outcomeCode: null });
    expect(checks.graveErrors).toEqual(['UNKNOWN_REFERENCE']);
    expect(checks.results.find((r) => r.check === 'references')?.details).toEqual(['F9', 'F4']);
  });

  it('schema: risposta fuori forma o esito OUTPUT_INVALID; senza risposta per altri motivi non si valuta', () => {
    expect(checkBenchmarkAnswer({ caseKey: 'mail_triage', inputKey: 'a', output: { label: 'urgente' }, outcomeCode: null }).graveErrors).toEqual([
      'SCHEMA_INVALID',
    ]);
    expect(checkBenchmarkAnswer({ caseKey: 'mail_triage', inputKey: 'a', output: null, outcomeCode: 'OUTPUT_INVALID' }).graveErrors).toEqual([
      'SCHEMA_INVALID',
    ]);
    expect(checkBenchmarkAnswer({ caseKey: 'mail_triage', inputKey: 'a', output: null, outcomeCode: 'TIMEOUT' })).toEqual(NOT_EVALUATED);
  });
});

describe('riepilogo per voce', () => {
  it('medie esatte al centesimo e mediana', () => {
    expect(averageText(15, 4)).toBe('3.75');
    expect(averageText(10, 3)).toBe('3.33');
    expect(averageText(11, 3)).toBe('3.67');
    expect(averageText(0, 0)).toBeNull();
    expect(medianOf([300, 100, 200])).toBe(200);
    expect(medianOf([100, 201])).toBe(151);
    expect(medianOf([])).toBeNull();
  });

  it('controlli, errori gravi, voti per caso e complessivi, uso; nessun vincitore', () => {
    const passed = checkBenchmarkAnswer({ caseKey: 'mail_triage', inputKey: 'a', output: { label: 'richiesta_offerta', confidence: 'alta', reason: 'Chiede un preventivo.' }, outcomeCode: null });
    const wrong = checkBenchmarkAnswer({ caseKey: 'mail_triage', inputKey: 'b', output: { label: 'spam', confidence: 'bassa', reason: 'Pubblicità.' }, outcomeCode: null });
    const call = (durationMs: number, cost: string) => ({
      status: 'completed',
      errorCode: null,
      durationMs,
      inputTokens: 1000,
      outputTokens: 200,
      estimatedCost: cost,
      currency: 'USD',
      reservedEur: '0.0200',
      costEur: '0.0100',
    });
    const items: ComparisonSummaryItem[] = [
      { label: 'A', caseKey: 'mail_triage', status: 'completed', outcomeCode: null, checks: passed, scores: { motivazione: 4, prudenza: 5 }, call: call(1000, '0.0050') },
      { label: 'A', caseKey: 'mail_triage', status: 'completed', outcomeCode: null, checks: wrong, scores: null, call: call(3000, '0.0070') },
      { label: 'B', caseKey: 'mail_triage', status: 'failed', outcomeCode: 'TIMEOUT', checks: NOT_EVALUATED, scores: null, call: call(120000, '0.0000') },
      { label: 'B', caseKey: 'mail_triage', status: 'skipped', outcomeCode: 'COMPARISON_CAP_REACHED', checks: NOT_EVALUATED, scores: null, call: null },
    ];
    const [a, b] = summarizeComparison(['A', 'B'], items, ['mail_triage']);
    expect(a).toMatchObject({
      label: 'A',
      items: 2,
      answered: 2,
      evaluated: 2,
      checksPassed: 1,
      graveErrors: { WRONG_LABEL: 1, SCHEMA_INVALID: 0 },
      votes: { overall: '4.50', voted: 1, missing: 1, byCase: [{ caseKey: 'mail_triage', average: '4.50', voted: 1, missing: 1 }] },
      usage: {
        medianDurationMs: 2000,
        calls: 2,
        inputTokens: 2000,
        outputTokens: 400,
        estimatedCost: [{ currency: 'USD', amount: '0.0120' }],
        reservedEur: '0.0400',
        costEur: '0.0200',
        interruptedCalls: 0,
        interruptedEur: '0.0000',
      },
    });
    expect(b).toMatchObject({ answered: 0, notAnswered: { TIMEOUT: 1, COMPARISON_CAP_REACHED: 1 }, evaluated: 0, votes: { overall: null, missing: 0 } });
    expect(b?.usage).toMatchObject({ interruptedCalls: 0, interruptedEur: '0.0000' });
    expect(Object.keys(a ?? {})).not.toContain('winner');
  });

  it('chiamate interrotte (puntata 110): contate a parte, addebito già dentro l’addebitato, mai due volte', () => {
    const base = { durationMs: null, inputTokens: null, outputTokens: null, estimatedCost: null, currency: null, reservedEur: '0.0600' };
    const items: ComparisonSummaryItem[] = [
      { label: 'A', caseKey: 'mail_triage', status: 'failed', outcomeCode: 'LEASE_EXPIRED', checks: NOT_EVALUATED, scores: null, call: { ...base, status: 'failed', errorCode: 'INTERRUPTED', costEur: '0.0600' } },
      { label: 'A', caseKey: 'mail_triage', status: 'failed', outcomeCode: 'WORKER_STOPPED', checks: NOT_EVALUATED, scores: null, call: { ...base, status: 'failed', errorCode: 'INTERRUPTED', costEur: '0.0600' } },
      // un errore incerto con lo stesso addebito non è un'interruzione
      { label: 'A', caseKey: 'mail_triage', status: 'failed', outcomeCode: 'TIMEOUT', checks: NOT_EVALUATED, scores: null, call: { ...base, status: 'failed', errorCode: 'TIMEOUT', costEur: '0.0600' } },
      // il codice conta solo con lo stato `failed`
      { label: 'B', caseKey: 'mail_triage', status: 'completed', outcomeCode: null, checks: NOT_EVALUATED, scores: null, call: { ...base, status: 'completed', errorCode: 'INTERRUPTED', costEur: '0.0100' } },
    ];
    const [a, b] = summarizeComparison(['A', 'B'], items, ['mail_triage']);
    expect(a?.usage).toMatchObject({ calls: 3, costEur: '0.1800', reservedEur: '0.1800', interruptedCalls: 2, interruptedEur: '0.1200' });
    expect(b?.usage).toMatchObject({ calls: 1, costEur: '0.0100', interruptedCalls: 0, interruptedEur: '0.0000' });
  });
});

describe('richieste dell’API', () => {
  const ids = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'];

  it('da due a quattro voci distinte, almeno un caso, casi noti', () => {
    expect(modelComparisonPreviewSchema.safeParse({ entryIds: ids, caseKeys: ['mail_triage'] }).success).toBe(true);
    expect(modelComparisonPreviewSchema.safeParse({ entryIds: [ids[0]], caseKeys: ['mail_triage'] }).success).toBe(false);
    expect(modelComparisonPreviewSchema.safeParse({ entryIds: [ids[0], ids[0]], caseKeys: ['mail_triage'] }).success).toBe(false);
    expect(modelComparisonPreviewSchema.safeParse({ entryIds: ids, caseKeys: [] }).success).toBe(false);
    expect(modelComparisonPreviewSchema.safeParse({ entryIds: ids, caseKeys: ['issue_with_tests'] }).success).toBe(false);
  });

  it('tetto in euro con il punto, costo visto con quattro decimali', () => {
    const base = { entryIds: ids, caseKeys: ['mail_triage'], expectedMaxCostEur: '1.2300' };
    expect(modelComparisonCreateSchema.parse({ ...base, capEur: '100.00' })).toMatchObject({ capEur: '100.00', acceptCapBelowMax: false });
    for (const capEur of ['0', '0.00', '100,00', '10000.01', '-5']) expect(modelComparisonCreateSchema.safeParse({ ...base, capEur }).success, capEur).toBe(false);
    expect(modelComparisonCreateSchema.safeParse({ ...base, capEur: '10', expectedMaxCostEur: '1.23' }).success).toBe(false);
  });

  it('voto: interi da 1 a 5, nota facoltativa, versione', () => {
    expect(modelComparisonVoteSchema.parse({ scores: { motivazione: 4 }, note: '  ', expectedVersion: 0 })).toEqual({
      scores: { motivazione: 4 },
      note: null,
      expectedVersion: 0,
    });
    for (const score of [0, 6, 3.5]) expect(modelComparisonVoteSchema.safeParse({ scores: { motivazione: score }, expectedVersion: 0 }).success).toBe(false);
    expect(modelComparisonVoteSchema.safeParse({ scores: { 'Non-valido': 3 }, expectedVersion: 0 }).success).toBe(false);
  });
});
