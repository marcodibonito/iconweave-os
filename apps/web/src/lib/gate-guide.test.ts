import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ACTION_STATES,
  AGENT_REPORT_TASK_KEYS,
  AGENT_REPORT_VERDICT_FILTERS,
  AGENT_TASK_ORIGINS,
  APPROVAL_STATUSES,
  CEO_CLAIM_FILTERS,
  COMMERCIAL_CHAIN_STATUSES,
  GATE_EVIDENCE_CATALOG,
  GATE_KEY_VALUES,
  GATE_SYSTEM_EVIDENCE_REASONS,
  type GoNoGoResponse,
  INTERRUPTED_WORK_STATE_VALUES,
  LEDGER_STATUSES,
  MODEL_CALL_ATTRIBUTION_KINDS,
  OUTBOUND_EMAIL_ORIGINS,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import * as guide from './gate-guide';
import {
  GATE_ATTESTATION_GUIDES,
  GATE_GUIDE_DECISIONS,
  GATE_GUIDE_GATE_NOTES,
  GATE_REMEDIES,
  type GateGuideLink,
  type GateGuideProof,
  gateFormHref,
  gateGuideAttestations,
  gateGuideLinkHref,
  gateGuideRows,
  gateGuideStatus,
  gateGuideSystemItems,
  gateOwnerCodes,
  gateRemedy,
} from './gate-guide';
import * as notes from './gate-guide-notes';

// Guida al verbale (puntata 83): ogni evidenza del sistema non ritirata ha un rimedio per ogni motivo possibile, ogni
// attestazione ha il modo di verificarla, i rimandi portano a pagine e filtri veri, le prove citate esistono nei file,
// nessuna parola di verdetto e nessun gate indicato.

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const WEB_SRC = fileURLToPath(new URL('../', import.meta.url));

/** Parole di verdetto vietate (le stesse del dossier del Go/No-Go), più l'indicazione di un gate o di una decisione. */
const VERDICT = /superat|promoss|pass|pronto per il rilascio|\bpront[oaie]\b|verdetto|via libera/i;
const ADVICE = /consigli|raccomand|suggeri/i;

/** Filtri ammessi nei rimandi: pagina, parametro, valori (dalle costanti dei contratti) e file che legge il parametro. */
const LINK_PARAMS: ReadonlyArray<{ path: string; param: string; values: readonly string[]; source: string }> = [
  { path: '/impostazioni/registro', param: 'stato', values: LEDGER_STATUSES, source: 'app/impostazioni/registro/page.tsx' },
  { path: '/impostazioni/azioni', param: 'stato', values: ACTION_STATES, source: 'lib/action-params.ts' },
  { path: '/impostazioni/ripresa', param: 'stato', values: INTERRUPTED_WORK_STATE_VALUES, source: 'lib/interrupted-work-labels.ts' },
  { path: '/approvazioni', param: 'stato', values: APPROVAL_STATUSES, source: 'app/approvazioni/page.tsx' },
  { path: '/posta/inviate', param: 'origine', values: OUTBOUND_EMAIL_ORIGINS, source: 'app/posta/inviate/page.tsx' },
  { path: '/rapporti', param: 'giudizio', values: AGENT_REPORT_VERDICT_FILTERS, source: 'lib/agent-cost-labels.ts' },
  { path: '/rapporti', param: 'compito', values: AGENT_REPORT_TASK_KEYS, source: 'app/rapporti/page.tsx' },
  { path: '/crm/catene', param: 'stato', values: COMMERCIAL_CHAIN_STATUSES, source: 'app/crm/catene/page.tsx' },
  { path: '/impostazioni/deleghe', param: 'uso', values: ['allowed', 'denied'], source: 'lib/delegation-labels.ts' },
  { path: '/compiti', param: 'origine', values: AGENT_TASK_ORIGINS, source: 'lib/agent-task-labels.ts' },
  { path: '/rapporti/riscontri', param: 'esito', values: CEO_CLAIM_FILTERS, source: 'lib/ceo-claims-labels.ts' },
  { path: '/impostazioni/modelli/chiamate', param: 'attribuzione', values: MODEL_CALL_ATTRIBUTION_KINDS, source: 'app/impostazioni/modelli/chiamate/page.tsx' },
];

/** Ancore ammesse: pagina e file che porta l'`id`. */
const LINK_HASHES: ReadonlyArray<{ path: string; hash: string; source: string }> = [
  { path: '/impostazioni/agenti', hash: 'confini', source: 'app/impostazioni/agenti/page.tsx' },
];

function allLinks(): GateGuideLink[] {
  const links: GateGuideLink[] = [];
  for (const byReason of Object.values(GATE_REMEDIES)) for (const remedy of Object.values(byReason)) if (remedy) links.push(...remedy.links);
  for (const item of Object.values(GATE_ATTESTATION_GUIDES)) links.push(...item.links);
  return links;
}

function allProofs(): GateGuideProof[] {
  const proofs: GateGuideProof[] = [];
  for (const byReason of Object.values(GATE_REMEDIES)) for (const remedy of Object.values(byReason)) if (remedy?.proofs) proofs.push(...remedy.proofs);
  for (const item of Object.values(GATE_ATTESTATION_GUIDES)) proofs.push(...item.proofs);
  return proofs;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Tutte le stringhe di un valore, tranne i titoli e i file delle prove (titoli di altri, citati tali e quali). */
function prose(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) prose(item, out);
  else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === 'name' || key === 'file') continue;
      prose(item, out);
    }
  }
  return out;
}

const dossier = (over: Partial<GoNoGoResponse> = {}): GoNoGoResponse =>
  ({
    evaluatedAt: '2026-12-11T09:00:00.000Z',
    gates: GATE_KEY_VALUES.map((gateKey) => ({
      gateKey,
      name: `Nome ${gateKey}`,
      counts: { met: 1, notMet: gateKey === 'G2' ? 2 : 0, notAssessable: gateKey === 'G2' ? 1 : 0, toAttest: gateOwnerCodes(gateKey).length },
      latestDecision: null,
      evidenceChange: null,
    })),
    checklist: [],
    stopConditions: [],
    missing: {
      systemEvidence: [
        { gateKey: 'G2', code: 'PROPOSAL_SENT_WITH_CONSENT', outcome: 'not_met', reason: 'NONE_FOUND', linkPath: null },
        { gateKey: 'G2', code: 'COSTS_MEASURED', outcome: 'not_met', reason: 'BUDGET_NOT_SET', linkPath: null },
        { gateKey: 'G2', code: 'COSTS_ATTRIBUTED', outcome: 'not_assessable', reason: 'NO_DATA', linkPath: null },
      ],
      attestations: [
        { gateKey: 'G2', code: 'CODE_CHANGE_ACCEPTED' },
        { gateKey: 'G2', code: 'INDEPENDENT_REVIEW' },
      ],
      gatesWithoutDecision: [...GATE_KEY_VALUES],
    },
    ...over,
  }) as unknown as GoNoGoResponse;

describe('rimedi delle evidenze del sistema', () => {
  it('ogni evidenza del sistema del catalogo ha i motivi possibili, e la guida le copre tutte e sole', () => {
    const systemCodes = GATE_KEY_VALUES.flatMap((gate) => GATE_EVIDENCE_CATALOG[gate].filter((item) => item.kind === 'system').map((item) => item.code));
    expect(Object.keys(GATE_SYSTEM_EVIDENCE_REASONS).sort()).toEqual([...new Set(systemCodes)].sort());
    expect(Object.keys(GATE_REMEDIES).sort()).toEqual(Object.keys(GATE_SYSTEM_EVIDENCE_REASONS).sort());
  });

  it('ogni coppia codice–motivo ha un rimedio con testo e almeno un rimando; nessun motivo in più', () => {
    let pairs = 0;
    for (const [code, reasons] of Object.entries(GATE_SYSTEM_EVIDENCE_REASONS)) {
      expect(Object.keys(GATE_REMEDIES[code] ?? {}).sort(), code).toEqual([...reasons].sort());
      for (const reason of reasons) {
        const remedy = gateRemedy(code, reason);
        expect(remedy, `${code} · ${reason}`).not.toBeNull();
        expect(remedy?.text.length, `${code} · ${reason}`).toBeGreaterThan(20);
        expect(remedy?.links.length, `${code} · ${reason}`).toBeGreaterThan(0);
        pairs += 1;
      }
    }
    expect(pairs).toBe(55);
    expect(gateRemedy('POLICY_VERSIONED', null)).toBeNull();
  });

  it('iniziativa entro delega (puntata 93): la delega è una scelta che chiede G2, nessun invito a concederla o a chiudere un compito', () => {
    const none = gateRemedy('INITIATIVE_WITHIN_DELEGATION', 'NO_DELEGATED_TASK');
    expect(none?.text).toContain('è una tua scelta');
    expect(none?.text).toMatch(/Go o Go con perimetro limitato di G2/);
    expect(none?.text).toContain('non concederla per far comparire il dato');
    expect(gateRemedy('INITIATIVE_WITHIN_DELEGATION', 'DELEGATED_TASK_NOT_DONE')?.text).toContain('non chiuderlo per far comparire il dato');
  });
});

describe('attestazioni', () => {
  it('ogni attestazione del catalogo ha la sua voce, e solo quelle', () => {
    const ownerCodes = new Set(GATE_KEY_VALUES.flatMap((gate) => gateOwnerCodes(gate)));
    expect(Object.keys(GATE_ATTESTATION_GUIDES).sort()).toEqual([...ownerCodes].sort());
  });

  it('oggi non si possono dare solo le tre del Coding Agent (D01), con il perché', () => {
    const unavailable = Object.entries(GATE_ATTESTATION_GUIDES)
      .filter(([, item]) => !item.availableToday)
      .map(([code]) => code)
      .sort();
    expect(unavailable).toEqual(['CODE_CHANGE_ACCEPTED', 'DEV_RESULTS', 'INDEPENDENT_REVIEW']);
    for (const [code, item] of Object.entries(GATE_ATTESTATION_GUIDES)) {
      if (item.availableToday) expect(item.unavailableReason, code).toBeUndefined();
      else {
        expect(item.unavailableReason, code).toMatch(/D01/);
        expect(item.proofs, code).toEqual([]);
      }
    }
  });

  it('le prove T01–T07 hanno almeno una prova automatica; quelle con le batterie citano comando e rapporto', () => {
    for (const code of ['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07']) {
      const item = GATE_ATTESTATION_GUIDES[code];
      expect(item?.proofs.length, code).toBeGreaterThan(0);
      for (const proof of item?.proofs ?? []) expect(proof.name.startsWith(code) || proof.name.includes(`(${code}`), `${code}: ${proof.name}`).toBe(true);
      expect(item?.commands, code).toContain('pnpm test:db');
    }
    expect(GATE_ATTESTATION_GUIDES.L2_UNAUTHORIZED_BLOCKED?.commands).toContain('pnpm load:test');
    expect(GATE_ATTESTATION_GUIDES.L2_UNAUTHORIZED_BLOCKED?.reports.join(' ')).toMatch(/docs\/capacita\//);
    expect(GATE_ATTESTATION_GUIDES.MALICIOUS_TESTS_RUN?.commands).toContain('pnpm security:test');
    expect(GATE_ATTESTATION_GUIDES.MALICIOUS_TESTS_RUN?.reports.join(' ')).toMatch(/docs\/sicurezza\//);
    expect(GATE_ATTESTATION_GUIDES.OWNERS_OPERATIONAL?.proofs).toEqual([]);
  });

  it('i comandi citati esistono tra gli script della radice', () => {
    const scripts = Object.keys((JSON.parse(readFileSync(`${ROOT}package.json`, 'utf8')) as { scripts: Record<string, string> }).scripts);
    const commands = new Set<string>();
    for (const byReason of Object.values(GATE_REMEDIES)) for (const remedy of Object.values(byReason)) for (const c of remedy?.commands ?? []) commands.add(c);
    for (const item of Object.values(GATE_ATTESTATION_GUIDES)) for (const c of item.commands) commands.add(c);
    expect(commands.size).toBeGreaterThan(0);
    for (const command of commands) {
      const [tool, script] = command.split(' ');
      expect(tool, command).toBe('pnpm');
      expect(scripts, command).toContain(script);
    }
  });
});

describe('prove automatiche citate', () => {
  it('ogni file esiste e contiene una prova o un gruppo con quel titolo esatto', () => {
    const proofs = allProofs();
    expect(proofs.length).toBeGreaterThan(20);
    for (const proof of proofs) {
      const path = `${ROOT}${proof.file}`;
      expect(existsSync(path), proof.file).toBe(true);
      const source = readFileSync(path, 'utf8');
      const pattern = new RegExp(`\\b(?:it|test|describe)(?:\\.\\w+)*\\(\\s*(['"\`])${escapeRegExp(proof.name)}\\1`);
      expect(pattern.test(source), `${proof.file} · «${proof.name}»`).toBe(true);
    }
  });
});

describe('rimandi', () => {
  it('ogni rimando porta a una pagina vera, con filtri e ancore che la pagina legge', () => {
    const links = allLinks();
    expect(links.length).toBeGreaterThan(30);
    for (const link of links) {
      const page = `${WEB_SRC}app${link.path}/page.tsx`;
      expect(existsSync(page), link.path).toBe(true);
      for (const [param, value] of Object.entries(link.params ?? {})) {
        const rule = LINK_PARAMS.find((item) => item.path === link.path && item.param === param);
        expect(rule, `${link.path}?${param}`).toBeDefined();
        expect(rule?.values, `${link.path}?${param}=${value}`).toContain(value);
      }
      if (link.hash) {
        const rule = LINK_HASHES.find((item) => item.path === link.path && item.hash === link.hash);
        expect(rule, `${link.path}#${link.hash}`).toBeDefined();
      }
      expect(gateGuideLinkHref(link).startsWith('/')).toBe(true);
    }
    for (const rule of LINK_PARAMS) expect(readFileSync(`${WEB_SRC}${rule.source}`, 'utf8'), rule.source).toMatch(new RegExp(`['\`]${rule.param}['\`]|\\b${rule.param}:`));
    for (const rule of LINK_HASHES) expect(readFileSync(`${WEB_SRC}${rule.source}`, 'utf8'), rule.source).toContain(`id="${rule.hash}"`);
  });

  it('indirizzo con filtri e ancora; il modulo del verbale porta all’ancora #verbale della pagina del gate', () => {
    expect(gateGuideLinkHref({ path: '/a', params: { stato: 'UNKNOWN' }, hash: 'x', label: 'A' })).toBe('/a?stato=UNKNOWN#x');
    expect(gateGuideLinkHref({ path: '/a', label: 'A' })).toBe('/a');
    expect(gateFormHref('G2')).toBe('/impostazioni/gate/G2#verbale');
    expect(readFileSync(`${WEB_SRC}app/impostazioni/gate/[gate]/page.tsx`, 'utf8')).toContain('id="verbale"');
  });
});

describe('testi senza verdetti', () => {
  it('nessuna parola di verdetto e nessun consiglio nei testi della guida e delle note', () => {
    const texts = [
      ...prose(Object.values(guide).filter((value) => typeof value !== 'function')),
      ...prose(Object.values(notes).filter((value) => typeof value !== 'function')),
      notes.gateGuideNotesFoundText(1),
      notes.gateGuideNotesFoundText(3),
      notes.gateGuideNotesInsertedText(2, 0),
      notes.gateGuideNotesInsertedText(1, 1),
      notes.gateGuideNotesInsertedText(1, 2),
      ...gateGuideRows(dossier()).map(gateGuideStatus),
    ];
    for (const text of texts) {
      expect(text, text).not.toMatch(VERDICT);
      expect(text, text).not.toMatch(ADVICE);
    }
  });

  it('le decisioni sono tutte e tre, con le conseguenze e che cosa chiede il modulo', () => {
    expect(Object.keys(GATE_GUIDE_DECISIONS).sort()).toEqual(['go', 'go_limited', 'no_go']);
    expect(GATE_GUIDE_DECISIONS.no_go.asks).toMatch(/ripresentarsi/);
    expect(GATE_GUIDE_DECISIONS.go.asks).toMatch(/confermare/);
    expect(GATE_GUIDE_DECISIONS.no_go.implies.join(' ')).toMatch(/deleghe/i);
  });

  it('G2 dice che le due attestazioni del Coding Agent non si possono dare e nomina entrambe le decisioni senza sceglierne una', () => {
    const g2 = (GATE_GUIDE_GATE_NOTES.G2 ?? []).join(' ');
    expect(g2).toMatch(/D01/);
    expect(g2).toMatch(/Go con perimetro limitato/);
    expect(g2).toMatch(/No-Go/);
    expect(g2).toMatch(/è tua/);
  });
});

describe('stato dal dossier', () => {
  it('righe nei cinque gate nell’ordine della baseline, con attestazioni fatte e non disponibili', () => {
    const rows = gateGuideRows(dossier());
    expect(rows.map((row) => row.gateKey)).toEqual(['G1', 'G2', 'G3', 'G4', 'G5']);
    const g2 = rows[1];
    expect(g2?.attestations).toBe(gateOwnerCodes('G2').length);
    expect(g2?.attestedInLatest).toBe(gateOwnerCodes('G2').length - 2);
    expect(g2?.attestationsUnavailable).toBe(2);
    expect(rows[3]?.attestationsUnavailable).toBe(1);
    expect(g2 ? gateGuideStatus(g2) : '').toBe(`3 evidenze del sistema senza il dato · ${gateOwnerCodes('G2').length} attestazioni · nessun verbale`);
  });

  it('evidenze senza il dato di un gate con il loro rimedio; attestazioni con lo stato, o non lette', () => {
    const items = gateGuideSystemItems(dossier(), 'G2');
    expect(items.map((item) => item.code)).toEqual(['PROPOSAL_SENT_WITH_CONSENT', 'COSTS_MEASURED', 'COSTS_ATTRIBUTED']);
    expect(items.every((item) => item.remedy !== null)).toBe(true);
    expect(gateGuideSystemItems(dossier(), 'G1')).toEqual([]);
    const attest = gateGuideAttestations(dossier(), 'G2');
    expect(attest.find((item) => item.code === 'CODE_CHANGE_ACCEPTED')?.attestedInLatest).toBe(false);
    expect(attest.find((item) => item.code === 'TWO_MODEL_ROUTES')).toBeUndefined();
    expect(gateGuideAttestations(null, 'G1').every((item) => item.attestedInLatest === null)).toBe(true);
  });
});
