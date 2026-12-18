import { NOTIFICATION_GROUP_VALUES } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
// Solo nella prova: i rimandi scritti nei messaggi, dal registro vero delle regole.
import { NOTIFICATION_KIND_GROUP, NOTIFICATION_LINK_PATH } from '../../../../packages/core/src/notification-rules.js';
import { NotificationsPreview } from '../app/anteprima-stile/notifications-preview';
import { DEMO_NOTICES_NOW, DEMO_TASK_NOTICES } from '../app/anteprima-stile/notifications-preview-data';
import { DEMO_TASK } from '../app/anteprima-stile/tasks-preview-data';
import { QUESTIONS_FILTER_PARAM, QUESTIONS_OPEN_LABEL } from '../lib/agent-task-conversation-labels';
import { AGENT_TASK_FILTERS } from '../lib/agent-task-labels';
import { apiListQuery, listHref, readListParams } from '../lib/list-params';
import { kindLabel, NOTIFICATION_GROUP } from '../lib/notification-labels';
import { AgentTaskTable } from './agent-tasks';
import { NoticesTable } from './notifications';

// Avvisi dei compiti degli agenti (puntata 92): segno e filtro in `/compiti`, tipi e rimandi nell'elenco degli avvisi,
// gruppo nelle preferenze.

describe('domande senza risposta in /compiti', () => {
  it('segno nella riga solo quando l’API lo dice, con il rimando al riquadro delle domande', () => {
    const html = renderToStaticMarkup(<AgentTaskTable items={[{ ...DEMO_TASK, questionsOpen: true }]} />);
    expect(html).toContain(QUESTIONS_OPEN_LABEL);
    expect(html).toContain(`href="/compiti/${DEMO_TASK.id}#domande"`);
    expect(renderToStaticMarkup(<AgentTaskTable items={[{ ...DEMO_TASK, questionsOpen: false }]} />)).not.toContain(QUESTIONS_OPEN_LABEL);
  });

  it('filtro `?domande=true` ⇒ `questions=open`; valori estranei ignorati; pagine e numero per pagina lo conservano', () => {
    const params = readListParams({ [QUESTIONS_FILTER_PARAM]: 'true', perPagina: '25' }, AGENT_TASK_FILTERS);
    expect(new URLSearchParams(apiListQuery(params, AGENT_TASK_FILTERS)).get('questions')).toBe('open');
    expect(listHref('/compiti', params, { page: 2 })).toContain('domande=true');
    for (const value of ['open', 'false', '1', '<b>']) {
      expect(apiListQuery(readListParams({ domande: value }, AGENT_TASK_FILTERS), AGENT_TASK_FILTERS), value).not.toContain('questions');
    }
  });
});

describe('avvisi dei compiti nella pagina delle notifiche', () => {
  it('ogni tipo del gruppo è nella demo, in parole e con il rimando scritto nel messaggio', () => {
    const kinds = Object.entries(NOTIFICATION_KIND_GROUP).filter(([, group]) => group === 'agent_tasks').map(([kind]) => kind);
    expect(DEMO_TASK_NOTICES.map((notice) => notice.kind).sort()).toEqual(kinds.sort());
    const html = renderToStaticMarkup(<NoticesTable rows={DEMO_TASK_NOTICES} now={DEMO_NOTICES_NOW} caption="Prova" />);
    for (const notice of DEMO_TASK_NOTICES) {
      expect(notice.linkPath).toBe(NOTIFICATION_LINK_PATH[notice.kind]);
      expect(html).toContain(kindLabel(notice.kind));
      expect(html).toContain(`href="${notice.linkPath}"`);
    }
  });

  it('preferenze: un interruttore per gruppo, compreso «Compiti degli agenti»', () => {
    const html = renderToStaticMarkup(<NotificationsPreview />);
    for (const group of NOTIFICATION_GROUP_VALUES) expect(html).toContain(`name="${NOTIFICATION_GROUP[group].field}"`);
    expect(html).toContain('Compiti degli agenti');
  });
});
