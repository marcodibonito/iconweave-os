import { describe, expect, it } from 'vitest';
import {
  type BriefingReportOutput,
  ceoClaimNumbers,
  checkBriefingReport,
  checkEveningReport,
  checkLeadQualification,
  type EveningReportOutput,
  extractNumbers,
  inventedNumbers,
  inventedNumbersAgainstFacts,
  isTemporalReading,
  type LeadQualificationReportOutput,
  numbersOfValue,
  reviewCeoClaims,
} from '../src/index.js';
import { expectSameAsCheck } from './ceo-claims-helper.js';
import { briefingV2, eveningV2 } from './consensi-in-coda-data.js';
import { legacyInventedNumbers, legacyInventedPositions, legacyNumbersOfValue } from './numeri-prima-della-108.js';

// Numeri inventati e orari (puntata 108): le parti di una data o di un istante dei dati non rendono più ammesso un numero
// («37%» non passa perché un istante contiene «:37»); una data o un orario citati come tali si confrontano solo con le
// letture temporali dei dati, in UTC e nel fuso Europe/Rome. La regola di prima è in `numeri-prima-della-108.ts`.

/** Istante di dicembre: a Roma è un'ora avanti (17:59). */
const DECEMBER = '2026-12-18T16:59:37Z';
/** Istante di luglio: ora legale, a Roma due ore avanti (18:59). */
const JULY = '2026-07-18T16:59:00Z';

const data = (extra: Record<string, unknown> = {}) => ({ generatedAt: DECEMBER, approvals: { pending: 4 }, amountEur: '1.830,00', ...extra });

describe('con la regola di prima passavano, ora sono numeri inventati', () => {
  it.each([
    ['«37%» con i secondi di un istante', 'Il tasso di accettazione è del 37%.', data(), '37'],
    ['«59 fatture» con i minuti di 16:59', 'Restano 59 fatture da incassare.', data(), '59'],
    ['«37.884 €» con i millesimi di un istante', 'Servono 37.884 € in più.', data({ generatedAt: '2026-12-18T16:59:37.884Z' }), '37.884'],
    ['«18 clienti» con il giorno di una data', 'Ci sono 18 clienti in ritardo.', data({ today: '2026-12-18' }), '18'],
    ['«12 rate» con il mese di una data', 'Sono scadute 12 rate.', data({ today: '2026-12-18' }), '12'],
    ['un anno usato come importo', 'Il fatturato è di 2026 €.', data({ today: '2026-12-18' }), '2026'],
    ['un anno usato come conteggio', 'Ci sono 2026 fatture.', data({ today: '2026-12-18' }), '2026'],
    ['«19» dall’ora scritta nei dati', 'Restano 19 consensi.', data({ eveningAt: '19:00' }), '19'],
  ])('%s', (_name, text, facts, token) => {
    expect(legacyInventedNumbers([text], legacyNumbersOfValue(facts))).toEqual([]);
    expect(inventedNumbers([text], numbersOfValue(facts))).toEqual([token]);
    expect(inventedNumbersAgainstFacts([text], facts, {})).toEqual([token]);
  });

  it('nel controllo di un rapporto: la sera e la qualificazione segnalano il numero', () => {
    const evening: EveningReportOutput = {
      summary: 'Oggi il 37% dei consensi è stato deciso.',
      status: 'ok',
      happened: [],
      stillOpen: [],
      tomorrow: [],
      suggestions: [],
    };
    expect(checkEveningReport(evening, data()).graveErrors).toContain('INVENTED_NUMBER');
    const lead: LeadQualificationReportOutput = {
      fit: 'media',
      need: 'Hanno 18 negozi.',
      context: 'Arriva dalla posta il 18/12/2026.',
      missingInfo: [],
      nextStep: 'chiedere_informazioni',
      risks: [],
      draft: { subject: 'La sua richiesta', body: 'Buongiorno,\n\ngrazie.\n\nIl team commerciale' },
    };
    const checks = checkLeadQualification(lead, { receivedAt: '2026-12-18T09:12:00Z' });
    expect(checks.results.find((result) => result.check === 'numbers')?.details).toEqual(['18']);
  });
});

describe('date e orari citati come tali restano ammessi', () => {
  it.each([
    ['18/12/2026'],
    ['il 18/12'],
    ['il 18 dicembre'],
    ['il 18 dicembre 2026'],
    ['a dicembre 2026'],
    ['2026-12-18'],
    ['alle 17:59 (ora di Roma)'],
    ['alle 16:59 UTC'],
    ['alle 17:59:37'],
    ['alle 16.59'],
    ['nel 2026'],
    ['del 2026'],
  ])('«%s» dallo stesso istante di dicembre', (text) => {
    expect(inventedNumbers([text], numbersOfValue(data()))).toEqual([]);
    expect(inventedNumbersAgainstFacts([text], data(), {})).toEqual([]);
  });

  it('ora legale: a luglio Roma è UTC+2, quindi 18:59 e 16:59 sì, 17:59 no', () => {
    const allowed = numbersOfValue({ at: JULY });
    expect(inventedNumbers(['Alle 18:59 di Roma, cioè alle 16:59 UTC, il 18/07/2026.'], allowed)).toEqual([]);
    expect(inventedNumbers(['Alle 17:59.'], allowed)).toEqual(['17', '59']);
  });

  it('a cavallo della mezzanotte vale anche il giorno di Roma', () => {
    const allowed = numbersOfValue({ at: '2026-12-31T23:30:00Z' });
    expect(inventedNumbers(['Il 1 gennaio 2027 alle 00:30, cioè il 31/12/2026 alle 23:30 UTC.'], allowed)).toEqual([]);
  });

  it('un istante con lo scarto si legge nell’ora scritta, in UTC e a Roma', () => {
    const allowed = numbersOfValue({ at: '2026-12-18 17:59:37.884+01' });
    expect(inventedNumbers(['Alle 17:59 e alle 16:59.'], allowed)).toEqual([]);
  });

  it('un istante senza fuso vale solo come è scritto', () => {
    const allowed = numbersOfValue({ at: '2026-12-18T16:59:00' });
    expect(inventedNumbers(['Alle 16:59.'], allowed)).toEqual([]);
    expect(inventedNumbers(['Alle 17:59.'], allowed)).toEqual(['17', '59']);
  });

  it('numeri veri dei dati, importi italiani e interi piccoli come prima', () => {
    const facts = data({ total: '7660.00', percent: '31.2', count: 47 });
    expect(inventedNumbers(['Totale 7.660,00 €, il 31,2% su 47 fatture, 1.830 € scaduti, 3 rate.'], numbersOfValue(facts))).toEqual([]);
    expect(inventedNumbersAgainstFacts(['Totale 7.660,00 €, il 31,2% su 47 fatture e 4 consensi.'], facts, {})).toEqual([]);
  });

  it('un numero vero uguale a una parte della data resta ammesso perché è nei dati', () => {
    const facts = data({ clients: 18 });
    expect(inventedNumbers(['Ci sono 18 clienti, il 18/12/2026.'], numbersOfValue(facts))).toEqual([]);
  });

  it('identificativi: un UUID con «1659» non rende ammessa un’ora', () => {
    const facts = { id: '1659abcd-1659-4659-8659-165916591659' };
    expect(inventedNumbers(['Alle 16:59.'], numbersOfValue(facts))).toEqual(['16', '59']);
  });
});

describe('una data o un orario senza corrispondenza nei dati si leggono come numeri, come prima', () => {
  it('«il 25/12» e «alle 09:15» non sono nei dati: le cifre sono numeri', () => {
    const allowed = numbersOfValue(data());
    expect(inventedNumbers(['Il 25/12 alle 09:15.'], allowed)).toEqual(['25', '12', '15']);
    expect(legacyInventedNumbers(['Il 25/12 alle 09:15.'], legacyNumbersOfValue(data()))).toEqual(['25', '15']);
  });

  it('«3/4» resta tre e quattro, interi piccoli', () => {
    expect(inventedNumbers(['I 3/4 dei clienti.'], numbersOfValue(data()))).toEqual([]);
  });

  it('«16.59» senza una parola d’ora è un decimale', () => {
    expect(inventedNumbers(['Servono 16.59 euro.'], numbersOfValue(data()))).toEqual(['16.59']);
  });

  it('un anno da solo vale come anno solo in un contesto d’anno e mai prima di % o di una valuta', () => {
    const allowed = numbersOfValue({ today: '2026-12-18' });
    expect(inventedNumbers(['Nel 2026 e dell’anno 2026.'], allowed)).toEqual([]);
    expect(inventedNumbers(['Nel 2026 € di ricavi.'], allowed)).toEqual(['2026']);
    expect(inventedNumbers(['Nel 2027.'], allowed)).toEqual(['2027']);
    expect(inventedNumbers(['Su 2026 fatture.'], allowed)).toEqual(['2026']);
  });

  it('senza l’insieme ammesso `extractNumbers` legge come prima della puntata 108', () => {
    expect(extractNumbers('Il 18/12/2026 alle 17:59.').map((found) => found.token)).toEqual(['18', '12', '2026', '17', '59']);
  });

  it('con l’insieme ammesso la data citata è un solo elemento con le sole letture temporali', () => {
    const found = extractNumbers('Il 18/12/2026 alle 17:59, 4 consensi.', numbersOfValue(data()));
    expect(found).toEqual([
      { token: '18/12/2026', readings: ['@d:2026-12-18'] },
      { token: '17:59', readings: ['@t:17:59'] },
      { token: '4', readings: ['4'] },
    ]);
  });
});

describe('i dati danno letture temporali, non numeri', () => {
  it('le parti di un istante e di una data non sono più numeri ammessi', () => {
    const allowed = numbersOfValue({ at: '2026-12-18T16:59:37.884Z', today: '2026-12-18', time: '07:30', month: 'marzo 2027' });
    expect([...allowed].filter((reading) => !isTemporalReading(reading))).toEqual([]);
    for (const reading of ['@d:2026-12-18', '@dm:12-18', '@ym:2026-12', '@y:2026', '@t:16:59', '@t:17:59', '@t:17:59:37', '@t:07:30', '@ym:2027-03']) {
      expect(allowed.has(reading), reading).toBe(true);
    }
  });

  it('un numero JSON resta un numero, anche se è un anno', () => {
    expect(numbersOfValue({ year: 2026 }).has('2026')).toBe(true);
    expect(inventedNumbers(['Ricavi del 2026: 2026 €.'], numbersOfValue({ year: 2026 }))).toEqual([]);
  });

  it('le forme ambigue nei dati restano numeri: «3/4» e «16.59»', () => {
    const allowed = numbersOfValue({ note: 'rata 3/4 da 16.59 euro' });
    expect([...allowed].sort()).toEqual(['16.59', '3', '4']);
  });
});

describe('riscontro dell’audit sui rapporti del CEO: stessa regola, ricalcolata alla lettura', () => {
  const briefing = (summary: string): BriefingReportOutput => ({ summary, status: 'ok', priorities: [], watchItems: [], suggestions: [] });
  const evening = (summary: string): EveningReportOutput => ({ summary, status: 'ok', happened: [], stillOpen: [], tomorrow: [], suggestions: [] });

  it('briefing già scritto: «12 richieste» col mese delle date era ammesso, ora è una discordanza', () => {
    // il «12» c'era solo nel mese delle date (generatedAt 2026-12-02T06:30:00.000Z, today 2026-12-02)
    const output = briefing('Il 02/12 alle 07:30 risultano 12 richieste.');
    const lists = { priorities: [], watchItems: [], suggestions: [] };
    expect(legacyInventedNumbers([output.summary], legacyNumbersOfValue(briefingV2))).toEqual([]);
    expect(inventedNumbersAgainstFacts([output.summary], briefingV2, lists)).toEqual(['12']);
    expect(checkBriefingReport(output, briefingV2).results.find((result) => result.check === 'numbers')?.details).toEqual(['12']);
    const review = reviewCeoClaims({ taskKey: 'ceo.briefing', facts: briefingV2, inputHash: 'h', recomputedHash: 'h', output, audit: null });
    expect(review.discrepancies).toEqual([{ code: 'INVENTED_NUMBER', count: 1, details: ['12'] }]);
    const numbers = ceoClaimNumbers({ taskKey: 'ceo.briefing', facts: briefingV2, output });
    expect(numbers.map((item) => [item.token, item.source])).toEqual([
      ['02/12', 'data'],
      ['07:30', 'data'],
      ['12', 'not_found'],
    ]);
    expect(numbers[1]?.paths).toEqual(['generatedAt']);
  });

  it('rapporto della sera: l’ora di Roma scritta nei dati e quella ricavata dall’istante combaciano', () => {
    const output = evening('Alle 19:00 del 2 dicembre 2026 restano 2 consensi e 6 in coda.');
    expect(checkEveningReport(output, eveningV2).graveErrors).not.toContain('INVENTED_NUMBER');
    expectSameAsCheck('ceo.evening_report', output, eveningV2, checkEveningReport(output, eveningV2));
    expect(ceoClaimNumbers({ taskKey: 'ceo.evening_report', facts: eveningV2, output }).find((item) => item.token === '19:00')?.paths).toEqual([
      'generatedAt',
      'day.generatedAtLocalTime',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Nessun allentamento, su un campione generato
// ---------------------------------------------------------------------------------------------------------------

/** Generatore deterministico (LCG): stessi casi a ogni esecuzione. */
function lcg(seed: number) {
  let state = seed >>> 0;
  return (max: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % max;
  };
}

const pad = (value: number) => String(value).padStart(2, '0');
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

interface Sample {
  facts: Record<string, unknown>;
  text: string;
}

function samples(count: number): Sample[] {
  const next = lcg(108);
  const out: Sample[] = [];
  for (let index = 0; index < count; index += 1) {
    const epoch = Date.UTC(2025, 0, 1) + next(3 * 365 * 24 * 60) * 60_000 + next(60) * 1000 + next(1000);
    const at = new Date(epoch);
    const iso = at.toISOString();
    const variant = next(3);
    const isoText = variant === 0 ? iso : variant === 1 ? iso.replace(/\.\d{3}Z$/, 'Z') : `${iso.slice(0, 10)} ${iso.slice(11, 19)}+00`;
    const [y, m, d, h, mi, s] = [at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate(), at.getUTCHours(), at.getUTCMinutes(), at.getUTCSeconds()];
    const amount = `${next(5000)}.${pad(next(100))}`;
    const facts = {
      at: isoText,
      today: iso.slice(0, 10),
      amount,
      count: next(200),
      text: `Scadenza il ${pad(next(28) + 1)}/${pad(next(12) + 1)}/${2025 + next(3)}, ${next(30)} rate, ore ${pad(next(24))}:${pad(next(60))}`,
    };
    const pieces = [
      `${d} clienti`,
      `${m} rate`,
      `${h} consensi`,
      `${mi} fatture`,
      `${s}%`,
      `${y} €`,
      `nel ${y}`,
      `il ${pad(d)}/${pad(m)}/${y}`,
      `il ${d}/${m}`,
      `il ${d} ${MONTHS[m - 1]} ${y}`,
      `alle ${pad(h)}:${pad(mi)}`,
      `alle ${pad((h + 1) % 24)}:${pad(mi)}`,
      `alle ${pad((h + 2) % 24)}.${pad(mi)}`,
      `${amount.replace('.', ',')} €`,
      `${next(100000)} euro`,
      `${next(31) + 1}/${next(12) + 1}`,
      `${next(24)}:${pad(next(60))}`,
    ];
    const chosen = Array.from({ length: 4 + next(5) }, () => pieces[next(pieces.length)]);
    out.push({ facts, text: `${chosen.join(', ')}.` });
  }
  return out;
}

describe('nessun allentamento rispetto alla regola di prima', () => {
  const cases = samples(2000);

  it('i numeri ammessi dei dati sono sempre un sottoinsieme di quelli di prima', () => {
    for (const { facts } of cases) {
      const legacy = legacyNumbersOfValue(facts);
      for (const reading of numbersOfValue(facts)) {
        if (isTemporalReading(reading)) continue;
        expect(legacy.has(reading), `${JSON.stringify(facts)} ⇒ ${reading}`).toBe(true);
      }
    }
  });

  it('un numero che la regola di prima segnalava resta segnalato, salvo dentro una data o un orario dei dati citati come tali', () => {
    let accepted = 0;
    for (const { facts, text } of cases) {
      const allowed = numbersOfValue(facts);
      const invented = new Set(inventedNumbers([text], allowed));
      const spans: Array<[number, number]> = [];
      for (const found of extractNumbers(text, allowed)) {
        if (!found.readings.some(isTemporalReading)) continue;
        accepted += 1;
        // ogni data o orario accettato combacia con una lettura temporale dei dati
        expect(found.readings.some((reading) => allowed.has(reading)), found.token).toBe(true);
        for (let from = text.indexOf(found.token); from !== -1; from = text.indexOf(found.token, from + 1)) spans.push([from, from + found.token.length]);
      }
      for (const flagged of legacyInventedPositions(text, legacyNumbersOfValue(facts))) {
        const inside = spans.some(([start, end]) => flagged.index >= start && flagged.index + flagged.token.length <= end);
        expect(inside || invented.has(flagged.token), `${text} ⇒ ${flagged.token}`).toBe(true);
      }
      // e ciò che la regola nuova ammette come numero lo ammetteva anche quella di prima
      const legacy = legacyNumbersOfValue(facts);
      for (const found of extractNumbers(text, allowed)) {
        if (found.readings.some(isTemporalReading)) continue;
        if (invented.has(found.token)) continue;
        const small = found.readings.some((reading) => /^\d{1,2}$/.test(reading) && Number(reading) <= 10);
        expect(small || found.readings.some((reading) => legacy.has(reading)), `${text} ⇒ ${found.token}`).toBe(true);
      }
    }
    expect(accepted).toBeGreaterThan(1000);
  });

  it('le parti di date e orari usate come quantità sono segnalate quando non sono numeri veri dei dati', () => {
    let flagged = 0;
    for (const { facts, text } of cases) {
      const allowed = numbersOfValue(facts);
      const invented = new Set(inventedNumbers([text], allowed));
      for (const match of text.matchAll(/(?<![\p{L}\p{N}/:.,])(\d+)(?= (?:clienti|rate|consensi|fatture)|%| €)/gu)) {
        const token = match[1] as string;
        if (Number(token) <= 10 || allowed.has(String(Number(token)))) continue;
        expect(invented.has(token), `${text} ⇒ ${token}`).toBe(true);
        flagged += 1;
      }
    }
    expect(flagged).toBeGreaterThan(1000);
  });
});
