// Organigramma degli agenti (puntata 89): il CEO in cima, le linee verso i quattro reparti con il numero dei sotto-compiti
// aperti, una scheda per agente con modello, numeri, spesa, segnali in parole e rimandi alle pagine vere. Solo
// presentazione dei dati di `GET /agents/overview`: nessun comando, nessuna scrittura. Le linee sono CSS semplice; sotto
// una certa larghezza le schede vanno in colonna e il legame col CEO resta scritto dentro la scheda del reparto.
import type { AgentOverviewAgentResponse, AgentOverviewLinkResponse, AgentOverviewResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { agentClosuresText } from '../lib/agent-task-closure-labels';
import { agentQuestionsText } from '../lib/agent-task-questions-labels';
import {
  agentFigures,
  agentLinks,
  agentName,
  AGENT_AREA,
  budgetText,
  delegationLines,
  lastActivity,
  linkText,
  messagesText,
  modelText,
  signalsSummary,
  signalText,
  skipsText,
  subtasksText,
} from '../lib/agent-overview-labels';
import { eurText, monthLabelText } from '../lib/model-budget-labels';
import { Pill } from './ui';

function AgentCard({ agent, link }: { agent: AgentOverviewAgentResponse; link?: AgentOverviewLinkResponse | undefined }) {
  const name = agentName(agent.agentKey);
  const summary = signalsSummary(agent.signals);
  const model = modelText(agent.model);
  const budget = budgetText(agent.budget);
  const subtasks = subtasksText(agent);
  const messages = messagesText(agent.messages);
  const skips = skipsText(agent.heartbeatSkips);
  const delegations = delegationLines(agent);
  const activity = lastActivity(agent);
  const linked = link ? linkText(link) : null;
  const headingId = `squadra-${agent.agentKey}`;
  return (
    <article className={`team-agent${agent.role === 'coordinator' ? ' team-agent-ceo' : ''}`} aria-labelledby={headingId}>
      <header className="team-agent-head">
        <div className="team-agent-name">
          <h3 id={headingId}>{name}</h3>
          <p className="team-agent-area">{AGENT_AREA[agent.agentKey]}</p>
        </div>
        <div className="team-agent-pills">
          {!agent.active && <Pill tone="neutral">Disattivato</Pill>}
          <Pill tone={summary.tone}>{summary.label}</Pill>
        </div>
      </header>

      <p className="team-agent-line">
        <span className="team-agent-key">Modello:</span> {model ?? 'nessuno assegnato'}
      </p>
      {linked && (
        <p className="team-agent-line team-agent-link-text">
          <span className="team-agent-key">Dal CEO:</span> {linked.count.toLowerCase()}
          {linked.delegation ? `; ${linked.delegation.toLowerCase()}` : ''}.
        </p>
      )}

      <ul className="team-figures" aria-label={`Compiti ${name === 'R&D' ? 'dell’R&D' : `del ${name}`}`}>
        {agentFigures(agent).map((figure) => (
          <li key={figure.label}>
            <Link href={figure.href} className={`team-figure${figure.value === 0 ? ' team-figure-zero' : ''}`}>
              <span className="team-figure-value">{figure.value}</span>
              <span className="team-figure-label">{figure.label}</span>
            </Link>
          </li>
        ))}
      </ul>

      <p className="team-agent-line">
        <span className="team-agent-key">Spesa del mese:</span> {budget.line} <Pill tone={budget.state.tone}>{budget.state.label}</Pill>
      </p>
      {subtasks && <p className="team-agent-line">{subtasks}</p>}
      {messages && <p className="team-agent-line">{messages}</p>}
      {agent.role === 'coordinator' && agent.proposalsToDecide > 0 && (
        <p className="team-agent-line">
          {agent.proposalsToDecide === 1 ? '1 compito proposto dal CEO aspetta la tua decisione.' : `${agent.proposalsToDecide} compiti proposti dal CEO aspettano la tua decisione.`}
        </p>
      )}
      {agentQuestionsText(agent.questionsToAnswer) && <p className="team-agent-line">{agentQuestionsText(agent.questionsToAnswer)}</p>}
      {agentClosuresText(agent.closuresToDecide) && <p className="team-agent-line">{agentClosuresText(agent.closuresToDecide)}</p>}
      {skips && <p className="team-agent-line">{skips}</p>}
      {delegations.map((line, index) => (
        <p key={`${index}-${line}`} className="team-agent-line">
          {line}
        </p>
      ))}

      {agent.signals.length > 0 && (
        <ul className="team-signals" aria-label="Da guardare">
          {agent.signals.map((code) => {
            const text = signalText(code);
            if (!text) return null;
            const target = text.link(agent.agentKey);
            return (
              <li key={code} className="team-signal">
                <Pill tone={text.tone}>{text.label}</Pill>
                <span className="team-signal-text">
                  {text.text}{' '}
                  <Link href={target.href} className="ui-row-link">
                    {target.label}
                  </Link>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {activity.length > 0 ? (
        <ul className="team-activity" aria-label="Ultima attività">
          {activity.map((item) => (
            <li key={item.label}>
              <span className="team-agent-key">{item.label}:</span>{' '}
              <Link href={item.href} className="ui-row-link">
                {item.text}
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="team-agent-line team-agent-muted">Nessun rapporto né aggiornamento finora.</p>
      )}

      <nav className="team-agent-links" aria-label={`Pagine ${name === 'R&D' ? 'dell’R&D' : `del ${name}`}`}>
        {agentLinks(agent.agentKey).map((item) => (
          <Link key={item.label} href={item.href} className="ui-row-link">
            {item.label}
          </Link>
        ))}
      </nav>
    </article>
  );
}

/** L'organigramma intero: CEO, legami, reparti. */
export function AgentOverview({ overview }: { overview: AgentOverviewResponse }) {
  const ceo = overview.agents.find((agent) => agent.role === 'coordinator');
  const departments = overview.agents.filter((agent) => agent.role === 'department');
  const linkOf = (key: string) => overview.links.find((link) => link.to === key);
  return (
    <section className="team-chart" aria-label="Organigramma degli agenti">
      <p className="team-meta">
        Spesa di {monthLabelText(overview.month)}; tetto generale del mese: {overview.generalMonthlyLimitEur === null ? 'non fissato' : eurText(overview.generalMonthlyLimitEur)}. Battito{' '}
        {overview.heartbeatEnabled ? 'acceso' : 'spento'}.
        {overview.emergencyStop ? ' Arresto di emergenza attivo: nessun modello viene chiamato.' : ''}
      </p>
      {ceo && (
        <div className="team-ceo">
          <AgentCard agent={ceo} />
        </div>
      )}
      <ul className="team-links" aria-label="Legami tra il CEO e i reparti">
        {overview.links.map((link) => {
          const text = linkText(link);
          return (
            <li key={link.to} className={`team-link${link.openSubtasks > 0 ? ' team-link-active' : ''}`}>
              <span className="team-link-label">
                <strong>{agentName(link.to)}</strong> {text.count.toLowerCase()}
                {text.delegation ? ', delega in regola' : ''}
              </span>
            </li>
          );
        })}
      </ul>
      <div className="team-departments">
        {departments.map((agent) => (
          <AgentCard key={agent.agentKey} agent={agent} link={linkOf(agent.agentKey)} />
        ))}
      </div>
    </section>
  );
}
