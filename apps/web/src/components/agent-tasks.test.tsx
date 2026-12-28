import { existsSync } from 'node:fs';
import {
  AGENT_TASK_STATUSES,
  agentTaskUpdateOutputSchema,
  HEARTBEAT_INTERVAL_VALUES,
  HEARTBEAT_SKIP_CODE_VALUES,
  parseAgentTaskUpdateChecks,
} from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_HEARTBEAT,
  DEMO_HEARTBEAT_FAILING_SKIPS,
  DEMO_HEARTBEAT_OFF,
  DEMO_HEARTBEAT_SPENDING_SKIPS,
  DEMO_TASK_DETAIL,
  DEMO_TASK_FAILING,
  DEMO_TASK_NOTES,
  DEMO_TASK_RETRYING,
  DEMO_TASKS,
  DEMO_UPDATE,
  DEMO_UPDATE_OUTPUT,
} from '../app/anteprima-stile/tasks-preview-data';
import { prepare } from '../lib/crm-forms';
import { agentTaskCreateSpec, agentTaskHeartbeatSpec, agentTaskTransitionSpec, linkFields, linkValue } from '../lib/agent-task-forms';
import {
  ESTIMATE_NOTE,
  HEARTBEAT_INTERVAL_TEXT,
  HEARTBEAT_NOTE,
  HEARTBEAT_SKIP_TEXT,
  heartbeatConfirmText,
  transitionCommand,
  updateStaleness,
} from '../lib/agent-task-labels';
import { outcomeExplanation, REPORT_FILTER_ORDER, REPORT_TASK_ORDER, reportTask } from '../lib/agent-report-labels';
import { failuresWaitText, updateFailuresText } from '../lib/agent-task-failure-labels';
import { AgentTaskContent, AgentTaskHeartbeatView, AgentTaskNotes, AgentTaskTable, HeartbeatEstimate, HeartbeatSkipped } from './agent-tasks';
import { AgentTaskUpdateText } from './agent-task-update';

// Compiti degli agenti e battito nell'interfaccia: testi del proprietario e del modello sempre come testo semplice,
// moduli letti con gli schemi dei contratti, ogni intervallo e ogni motivo di salto in parole, stato suggerito mai
// presentato come applicato.
const HOSTILE = '<script>alert(1)</script> <a href="https://esempio.invalid/x">clic</a> https://esempio.invalid/y';

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

describe('compiti: testo semplice', () => {
  it('descrizione, note e aggiornamento non diventano markup né collegamenti', () => {
    const html = renderToStaticMarkup(
      <>
        <AgentTaskContent task={{ ...DEMO_TASK_DETAIL, description: HOSTILE }} />
        <AgentTaskNotes notes={[{ ...DEMO_TASK_NOTES[0]!, body: HOSTILE }]} />
        <AgentTaskUpdateText output={{ ...DEMO_UPDATE_OUTPUT, summary: HOSTILE, questions: [HOSTILE], obstacles: [HOSTILE] }} />
      </>,
    );
    expect(html).not.toContain('<script');
    expect(html).not.toContain('href="https://esempio.invalid');
    expect(html).toContain('&lt;script&gt;');
  });

  it('i dati dimostrativi passano gli schemi; i controlli dicono l’errore grave', () => {
    expect(agentTaskUpdateOutputSchema.safeParse(DEMO_UPDATE_OUTPUT).success).toBe(true);
    expect(parseAgentTaskUpdateChecks(DEMO_UPDATE.checks)).toMatchObject({ passed: false, graveErrors: ['INVENTED_NUMBER'] });
    const html = renderToStaticMarkup(<AgentTaskUpdateText output={DEMO_UPDATE_OUTPUT} checks={DEMO_UPDATE.checks} />);
    expect(html).toContain('Errori gravi: numeri inventati');
    expect(html).toContain('Stato suggerito: Continua');
    expect(html).toContain('non cambia il compito');
  });

  it('elenco: tetto raggiunto e scadenza passata in evidenza', () => {
    const html = renderToStaticMarkup(<AgentTaskTable items={DEMO_TASKS} />);
    expect(html).toContain('Tetto raggiunto');
    expect(html).toContain('scaduto da 2 giorni');
    expect(html).toContain('Proposto dal CEO');
    expect(html).toContain('Battito acceso');
    expect(html).not.toContain('data-label="Origine"');
    expect(html).not.toContain('data-label="Battito"');
  });

  it('avviso di aggiornamento superato: versione e note nuove', () => {
    expect(updateStaleness(DEMO_UPDATE.input, { version: 3, noteCount: 2 })).toEqual([
      'Il compito è cambiato dopo l’aggiornamento (versione 2, adesso 3).',
      'C’è un messaggio nuovo.',
    ]);
    expect(updateStaleness(DEMO_UPDATE.input, { version: 2, noteCount: 1 })).toEqual([]);
    expect(updateStaleness(null, { version: 2, noteCount: 1 })).toEqual([]);
  });
});

describe('compiti: stati e comandi', () => {
  it('ogni stato di arrivo ha un comando; accettare una proposta è il passo principale', () => {
    for (const to of AGENT_TASK_STATUSES) expect(transitionCommand('open', to).label).not.toBe('');
    expect(transitionCommand('proposed', 'open')).toMatchObject({ label: 'Accetta la proposta', primary: true });
    expect(transitionCommand('proposed', 'rejected').label).toBe('Rifiuta la proposta');
    expect(transitionCommand('blocked', 'in_progress').label).toBe('Sblocca');
  });

  it('il compito è nel filtro di /rapporti, mai tra le schede pianificabili; esiti in parole', () => {
    for (const key of ['ceo', 'cfo', 'cmo', 'cto', 'rnd'] as const) {
      const taskKey = `${key}.task_update` as const;
      expect(REPORT_FILTER_ORDER).toContain(taskKey);
      expect(REPORT_TASK_ORDER as readonly string[]).not.toContain(taskKey);
      expect(reportTask(taskKey).requestLabel).toBe('Chiedi un aggiornamento adesso');
    }
    expect(outcomeExplanation('SUBJECT_CLOSED', null, 'cfo.task_update')?.title).toBe('Compito chiuso');
    expect(outcomeExplanation('SUBJECT_AGENT_MISMATCH', null, 'cfo.task_update')?.title).toBe('Compito di un altro agente');
    expect(outcomeExplanation('SUBJECT_NOT_OPEN', null, 'cmo.task_update')?.title).toBe('Compito non ancora accettato');
  });
});

describe('compiti: moduli', () => {
  it('un solo collegamento, «tipo:id»; uno estraneo vale nessuno', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect(linkFields(`lead:${id}`)).toEqual({ initiativeId: '', opportunityId: '', leadId: id, clientId: '' });
    expect(linkFields(`altro:${id}`)).toEqual({ initiativeId: '', opportunityId: '', leadId: '', clientId: '' });
    expect(linkValue({ kind: 'client', id })).toBe(`client:${id}`);
    expect(linkValue(null)).toBe('');
  });

  it('nuovo compito: importo in formato italiano, battito dalla casella, errori sul campo', () => {
    const ok = prepare(agentTaskCreateSpec, form({ agentKey: 'cfo', title: 'T', description: 'D', maxCostEur: '1,50', heartbeatEnabled: 'on' }));
    expect(ok.ok && ok.input).toMatchObject({ maxCostEur: '1.50', heartbeatEnabled: true, leadId: '' });
    const bad = prepare(agentTaskCreateSpec, form({ agentKey: '', title: '', description: 'D' }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.state.fieldErrors)).toEqual(expect.arrayContaining(['agentKey', 'title']));
  });

  it('cambio di stato: versione dalla pagina, motivo solo se scritto', () => {
    const ok = prepare(agentTaskTransitionSpec, form({ to: 'done', expectedVersion: '3' }));
    expect(ok.ok && ok.input).toEqual({ to: 'done', expectedVersion: 3 });
    expect(prepare(agentTaskTransitionSpec, form({ to: 'done', expectedVersion: 'x' })).ok).toBe(false);
  });

  it('battito: acceso senza intervallo ⇒ errore sul campo; versione 0 ammessa', () => {
    const bad = prepare(agentTaskHeartbeatSpec, form({ expectedVersion: '0', enabled: 'on', interval: '', reason: 'Prova' }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.state.fieldErrors.interval).toBeDefined();
    const ok = prepare(agentTaskHeartbeatSpec, form({ expectedVersion: '0', enabled: 'on', interval: '2h', reason: 'Prova' }));
    expect(ok.ok && ok.input).toEqual({ expectedVersion: 0, enabled: true, interval: '2h', reason: 'Prova' });
  });
});

describe('battito in parole', () => {
  it('ogni intervallo e ogni motivo di salto hanno le loro parole', () => {
    for (const value of HEARTBEAT_INTERVAL_VALUES) expect(HEARTBEAT_INTERVAL_TEXT[value]).toBeTruthy();
    for (const code of HEARTBEAT_SKIP_CODE_VALUES) expect(HEARTBEAT_SKIP_TEXT[code].text).toBeTruthy();
  });

  it('motivi della spesa: che cosa è successo, che cosa fare e dove; alzare la spesa non è mai l’unica strada', () => {
    const t = HEARTBEAT_SKIP_TEXT;
    expect(t.CALL_BUDGET_EXCEEDED.text).toMatch(/tetto per chiamata, con il modello principale e con la riserva.*modello meno caro, principale o di riserva/);
    expect(t.COST_NOT_COMPUTABLE.text).toMatch(/principale e poi la riserva.*valuta e prezzi.*principale o di riserva, su un’altra strada/);
    expect(t.AGENT_BUDGET_TOO_LOW.text).toMatch(/con la riserva, se c’è: nemmeno il mese nuovo basta.*modello meno caro, principale o di riserva.*toglilo/);
    // Dalla puntata 111 il battito guarda anche la riserva: nessun testo dice più che conta solo il principale.
    for (const code of HEARTBEAT_SKIP_CODE_VALUES) expect(t[code].text, code).not.toMatch(/modello principale meno caro/);
    expect(ESTIMATE_NOTE).toMatch(/il principale, oppure la riserva se solo quella sta nei tetti/);
    expect(t.BUDGET_EXHAUSTED.text).toContain('riparte da solo');
    expect(t.BUDGET_EXHAUSTED.text).not.toContain('chiamata');
    expect(t.AGENT_BUDGET_REACHED.text).toMatch(/riparte da solo il mese dopo.*tetto è zero/);
    expect(t.COST_NOT_COMPUTABLE.links.map((link) => link.href)).toEqual(['/impostazioni/modelli/catalogo', '/impostazioni/modelli']);
    expect(t.CALL_BUDGET_EXCEEDED.links.map((link) => link.href)).toEqual(['/impostazioni/modelli', '/impostazioni/modelli/spesa']);
    expect(t.AGENT_BUDGET_TOO_LOW.links.map((link) => link.href)).toEqual(['/impostazioni/modelli', '/impostazioni/modelli/spesa#tetto-agenti']);
    const html = renderToStaticMarkup(<HeartbeatSkipped skipped={DEMO_HEARTBEAT_SPENDING_SKIPS} />);
    for (const { code } of DEMO_HEARTBEAT_SPENDING_SKIPS) {
      expect(html, code).toContain(t[code].label);
      for (const link of t[code].links) expect(html, code).toContain(`href="${link.href}"`);
    }
  });

  it('fermo per gli errori: che cosa è successo, che cosa fare, quanti, l’ultimo motivo in parole e il rapporto', () => {
    const t = HEARTBEAT_SKIP_TEXT.UPDATES_FAILING;
    expect(t.text).toMatch(/uno di fila all’altro.*non ne chiede altri.*Aspettare non basta.*LM Studio sia acceso e il Mac non in stop.*assegnane un altro.*a mano/);
    expect(t.links.map((link) => link.href)).toEqual(['/impostazioni/modelli']);
    const reportLink = `href="/rapporti/${DEMO_TASK_FAILING.heartbeat.failures?.lastReportId}"`;
    const list = renderToStaticMarkup(<HeartbeatSkipped skipped={DEMO_HEARTBEAT_FAILING_SKIPS} />);
    for (const text of [t.label, '3 aggiornamenti di fila non riusciti', 'Tempo scaduto: Il modello non ha risposto', reportLink]) expect(list).toContain(text);
    const stopped = renderToStaticMarkup(<AgentTaskHeartbeatView task={DEMO_TASK_FAILING} />);
    expect(stopped).toContain('fermo su questo compito per gli errori');
    expect(stopped).toContain(reportLink);
    expect(stopped).not.toContain('Prossimo giro');
    expect(stopped).not.toContain('TIMEOUT');
  });

  it('dopo uno o due errori la scheda dice che cosa aspetta e quando riprova', () => {
    const two = renderToStaticMarkup(<AgentTaskHeartbeatView task={DEMO_TASK_RETRYING} />);
    expect(two).toContain('2 aggiornamenti di fila non riusciti');
    expect(two).toContain('Prossimo giro dal');
    expect(two).toContain('aspetta più del solito');
    expect(two).not.toContain('Saltato');
    const failures = DEMO_TASK_RETRYING.heartbeat.failures;
    if (!failures) throw new Error('Demo senza errori');
    expect(updateFailuresText({ ...failures, count: 1 }, 'rnd').count).toBe('L’ultimo aggiornamento non è riuscito');
    expect(failuresWaitText(1)).toContain('riprova al giro previsto');
    expect(updateFailuresText({ ...failures, count: 50 }, 'rnd').count).toBe('Almeno 50 aggiornamenti di fila non riusciti');
    // codice assente o sconosciuto: mai una pagina vuota né un errore
    expect(updateFailuresText({ ...failures, lastOutcomeCode: null }, 'rnd').reason).toBe('Motivo non registrato.');
    expect(updateFailuresText({ ...failures, lastOutcomeCode: 'CODICE_DI_DOMANI' }, 'rnd').reason).toBeTruthy();
    // API di prima: nessun campo, nessuna riga
    const { failures: _, ...before } = DEMO_TASK_RETRYING.heartbeat;
    expect(renderToStaticMarkup(<AgentTaskHeartbeatView task={{ ...DEMO_TASK_RETRYING, heartbeat: before }} />)).not.toContain('di fila');
  });

  it('ogni rimando dei motivi porta a una pagina che esiste', () => {
    for (const code of HEARTBEAT_SKIP_CODE_VALUES) {
      for (const { href } of HEARTBEAT_SKIP_TEXT[code].links) {
        expect(existsSync(new URL(`../app${href.split('#')[0]}/page.tsx`, import.meta.url)), href).toBe(true);
      }
    }
  });

  it('la nota del battito dice dell’avviso Telegram e dei tetti', () => {
    expect(HEARTBEAT_NOTE).not.toContain('Nessuna notifica');
    expect(HEARTBEAT_NOTE).toMatch(/fermo da almeno un’ora.*«Compiti degli agenti».*avviso Telegram con il solo numero/);
    expect(HEARTBEAT_NOTE).toMatch(/gli ultimi tre aggiornamenti non sono riusciti.*Dopo due errori di fila aspetta il doppio.*al terzo si ferma/);
    expect(HEARTBEAT_NOTE).toContain('per chiamata, del giorno, del mese, dell’agente, del compito');
  });

  it('conferma: accendere, cambiare l’intervallo, spegnere', () => {
    expect(heartbeatConfirmText({ enabled: false, interval: null }, { enabled: true, interval: '1h' }).title).toBe('Accendere il battito?');
    expect(heartbeatConfirmText({ enabled: true, interval: '6h' }, { enabled: true, interval: '1h' }).message).toContain('adesso ogni 6 ore');
    expect(heartbeatConfirmText({ enabled: true, interval: '6h' }, { enabled: false, interval: null }).confirmLabel).toBe('Spegni il battito');
  });

  it('stima informativa e compiti saltati col motivo; spento ⇒ nulla da stimare', () => {
    const html = renderToStaticMarkup(
      <>
        <HeartbeatEstimate heartbeat={DEMO_HEARTBEAT} />
        <HeartbeatSkipped skipped={DEMO_HEARTBEAT.skipped} />
      </>,
    );
    expect(html).toContain('15 battiti per compito');
    expect(html).toContain('Nulla di nuovo');
    expect(html).toContain('Tetto del compito raggiunto');
    expect(renderToStaticMarkup(<HeartbeatEstimate heartbeat={DEMO_HEARTBEAT_OFF} />)).toContain('Con il battito spento');
  });
});
