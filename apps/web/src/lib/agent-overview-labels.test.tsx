import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENT_OVERVIEW_SIGNAL_VALUES, AGENT_TASK_AGENT_KEYS } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentOverview } from '../components/agent-overview';
import { DEMO_TEAM } from '../app/anteprima-stile/team-preview-data';
import {
  agentFigures,
  agentLinks,
  delegationLines,
  lastActivity,
  linkText,
  messagesText,
  modelText,
  SIGNAL_TEXT,
  signalsSummary,
  skipsText,
  subtasksText,
  tasksHref,
  TEAM_NOTE,
} from './agent-overview-labels';
import { AGENT_TASK_FILTERS } from './agent-task-labels';

const APP = fileURLToPath(new URL('../app', import.meta.url));
const agentOf = (key: string) => {
  const found = DEMO_TEAM.agents.find((agent) => agent.agentKey === key);
  if (!found) throw new Error(key);
  return found;
};

/** Il percorso di un rimando esiste tra le pagine dell'applicazione (anche con un segmento dinamico). */
function pageExists(href: string): boolean {
  const path = href.split(/[?#]/)[0] ?? '';
  const segments = path.split('/').filter(Boolean);
  let dir = APP;
  for (const segment of segments) {
    const exact = join(dir, segment);
    if (existsSync(exact)) {
      dir = exact;
      continue;
    }
    const dynamic = ['[id]', '[agente]'].map((name) => join(dir, name)).find((candidate) => existsSync(candidate));
    if (!dynamic) return false;
    dir = dynamic;
  }
  return existsSync(join(dir, 'page.tsx'));
}

/** I parametri di `/compiti` sono quelli che la pagina legge, con valori ammessi. */
function tasksParamsValid(href: string): boolean {
  const [path, query = ''] = href.split('?');
  if (path !== '/compiti') return true;
  for (const [param, value] of new URLSearchParams(query)) {
    const spec = AGENT_TASK_FILTERS.find((filter) => filter.param === param);
    if (!spec || !spec.values.includes(value)) return false;
  }
  return true;
}

function allHrefs(): string[] {
  const hrefs: string[] = [];
  for (const agent of DEMO_TEAM.agents) {
    hrefs.push(...agentFigures(agent).map((figure) => figure.href));
    hrefs.push(...agentLinks(agent.agentKey).map((link) => link.href));
    hrefs.push(...lastActivity(agent).map((item) => item.href));
  }
  for (const code of AGENT_OVERVIEW_SIGNAL_VALUES) for (const key of AGENT_TASK_AGENT_KEYS) hrefs.push(SIGNAL_TEXT[code].link(key).href);
  return hrefs;
}

describe('rimandi della squadra', () => {
  it('portano a pagine che esistono', () => {
    const missing = allHrefs().filter((href) => !pageExists(href));
    expect(missing).toEqual([]);
  });

  it('i filtri dei compiti sono quelli veri della pagina `/compiti`', () => {
    expect(tasksHref({ agente: 'cmo', stato: 'blocked' })).toBe('/compiti?stato=blocked&agente=cmo');
    expect(tasksHref({ agente: 'cfo', attesa: 'true' })).toBe('/compiti?agente=cfo&attesa=true');
    expect(tasksHref({})).toBe('/compiti');
    expect(allHrefs().filter((href) => !tasksParamsValid(href))).toEqual([]);
  });

  it('ogni segnale ha parole, tono e un rimando', () => {
    for (const code of AGENT_OVERVIEW_SIGNAL_VALUES) {
      expect(SIGNAL_TEXT[code].label.length).toBeGreaterThan(0);
      expect(SIGNAL_TEXT[code].text.length).toBeGreaterThan(0);
    }
    expect(SIGNAL_TEXT.BUDGET_STOPPED.link('cmo').href).toBe('/impostazioni/modelli/spesa#tetto-agenti');
    expect(SIGNAL_TEXT.NO_MODEL.link('cto').href).toBe('/impostazioni/modelli/cto');
    expect(SIGNAL_TEXT.MESSAGES_WAITING_24H.link('cfo').href).toBe('/compiti?agente=cfo&attesa=true');
    expect(SIGNAL_TEXT.PROPOSALS_TO_DECIDE.link('ceo').href).toBe('/compiti?stato=proposed');
  });
});

describe('parole della squadra', () => {
  it('nessuna parola di giudizio né di verdetto', () => {
    const texts = [TEAM_NOTE, ...Object.values(SIGNAL_TEXT).flatMap((signal) => [signal.label, signal.text])].join(' ').toLowerCase();
    for (const word of ['superat', 'promoss', 'pass', 'pronto per il rilascio', 'bravo', 'scarso', 'pigro', 'efficiente', 'migliore', 'peggiore']) {
      expect(texts).not.toContain(word);
    }
  });

  it('sintesi, modello, spesa, sotto-compiti, messaggi, salti e deleghe in parole', () => {
    expect(signalsSummary([])).toEqual({ label: 'Niente da guardare', tone: 'success' });
    expect(signalsSummary(['NO_MODEL', 'HEARTBEAT_SKIPPING']).label).toBe('2 cose da guardare');
    expect(modelText(null)).toBeNull();
    expect(modelText(agentOf('ceo').model)).toBe('Modello europeo (demo), riserva Modello locale (demo)');
    expect(subtasksText(agentOf('ceo'))).toBe('Sotto-compiti aperti affidati: 2 al CMO, 1 al CTO.');
    expect(subtasksText(agentOf('cmo'))).toBe('Ha 2 sotto-compiti aperti ricevuti da altri compiti.');
    expect(subtasksText(agentOf('rnd'))).toBeNull();
    expect(messagesText(agentOf('cfo').messages)).toMatch(/^2 tuoi messaggi aspettano una risposta \(il più vecchio dal /);
    expect(skipsText(agentOf('cmo').heartbeatSkips)).toBe('Il battito salta 2 compiti: Tetto dell’agente raggiunto (2).');
    expect(delegationLines(agentOf('ceo'))[0]).toMatch(/^Delega al CEO: in regola, scade il /);
    expect(linkText({ from: 'ceo', to: 'cmo', openSubtasks: 2, coveredByDelegation: true })).toEqual({
      count: '2 sotto-compiti aperti',
      delegation: 'Coperto da una delega in regola',
    });
    expect(linkText({ from: 'ceo', to: 'rnd', openSubtasks: 0, coveredByDelegation: false })).toEqual({ count: 'Nessun sotto-compito aperto', delegation: null });
    expect(agentLinks('rnd')[0]?.label).toBe('Compiti dell’R&D');
  });

  it('l’ultimo aggiornamento porta al compito, l’ultimo rapporto alla sua scheda', () => {
    expect(lastActivity(agentOf('cfo'))[0]?.href).toBe('/compiti/00000000-0000-4000-8000-0000000000c1#aggiornamenti');
    expect(lastActivity(agentOf('ceo'))[0]?.href).toBe('/rapporti/00000000-0000-4000-8000-0000000000b1');
  });
});

describe('organigramma reso', () => {
  const html = renderToStaticMarkup(<AgentOverview overview={DEMO_TEAM} />);

  it('una scheda per agente, il CEO prima, i legami con i conteggi', () => {
    expect(html.match(/<article /g)).toHaveLength(5);
    expect(html.indexOf('id="squadra-ceo"')).toBeLessThan(html.indexOf('id="squadra-cfo"'));
    expect(html).toContain('2 sotto-compiti aperti');
    expect(html).toContain('Fermo per il tetto');
    expect(html).toContain('Messaggi in attesa da oltre 24 ore');
    expect(html).toContain('Proposte da decidere');
    expect(html).toContain('nessuno assegnato');
  });
});
