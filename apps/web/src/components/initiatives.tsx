// Iniziative (migrazione 0043): fascia dei tetti, tabella dell'elenco, contenuto della scheda, requisiti mancanti e storia
// in parole. Solo presentazione dei dati dell'API (con le parole di `lib/initiative-labels.ts`); ogni testo scritto dal
// proprietario è testo semplice, mai markup. La tabella segue `.ui-card-table` (a schede con le etichette sotto 56rem).
import type {
  InitiativeBlocker,
  InitiativeCapsResponse,
  InitiativeDetailResponse,
  InitiativeResponse,
  InitiativeTransitionResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { formatAmount, formatDate, formatDateTime, formatOptionalAmount } from '../lib/format';
import {
  blockerLines,
  CAPS_NOTE,
  capsBandText,
  CEO_GRADE_NOTE,
  EVIDENCE_CERTAINTY,
  INITIATIVE_DECISION,
  INITIATIVE_KIND,
  INITIATIVE_ORIGIN,
  INITIATIVE_OUTCOME,
  INITIATIVE_STATUS,
  initiativeHref,
  transitionActor,
  transitionText,
} from '../lib/initiative-labels';
import { costDifferenceText, spendingCell } from '../lib/initiative-journal-labels';
import { evidenceAnchor } from '../lib/initiative-dossier-labels';
import { DataList, Pill } from './ui';

/** Fascia dei tetti della regola 6 con la nota sul grado del CEO. */
export function InitiativeCapsBand({ caps }: { caps: InitiativeCapsResponse }) {
  const dailyFull = caps.autonomousToday >= caps.dailyInitiativeCap;
  const researchFull = caps.researchActive >= caps.concurrentResearchCap;
  return (
    <div className="ini-band" aria-label="Tetti delle iniziative">
      <p className="card-note">
        <strong>{capsBandText(caps)}</strong>
        {(dailyFull || researchFull) && (
          <>
            {' '}
            <Pill tone="warning">{researchFull ? 'Ricerca al tetto' : 'Tetto del giorno raggiunto'}</Pill>
          </>
        )}
      </p>
      <p className="card-note">{CAPS_NOTE}</p>
      <p className="card-note">{CEO_GRADE_NOTE}</p>
    </div>
  );
}

export function InitiativeStatusPill({ status }: { status: InitiativeResponse['status'] }) {
  const label = INITIATIVE_STATUS[status];
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

/** Elenco delle iniziative: titolo, tipo, stato in parole, scadenza, costo massimo, responsabile, origine. */
export function InitiativeTable({ items }: { items: readonly InitiativeResponse[] }) {
  return (
    <div className="ui-table-wrap ui-card-table">
      <table className="ui-table">
        <caption className="sr-only">Iniziative, dalla più recente</caption>
        <thead>
          <tr>
            <th scope="col">Iniziativa</th>
            <th scope="col">Tipo</th>
            <th scope="col">Stato</th>
            <th scope="col">Scadenza</th>
            <th scope="col" className="ui-num">
              Costo massimo
            </th>
            <th scope="col" className="ui-num">
              Speso
            </th>
            <th scope="col">Responsabile</th>
            <th scope="col">Origine</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td data-label="Iniziativa" className="ui-cell-item">
                <Link href={initiativeHref(item.id)} className="ui-row-link">
                  {item.title}
                </Link>
              </td>
              <td data-label="Tipo">{INITIATIVE_KIND[item.kind]}</td>
              <td data-label="Stato">
                <InitiativeStatusPill status={item.status} />
              </td>
              <td data-label="Scadenza">
                {item.deadline ? formatDate(item.deadline) : '—'}
                {item.overdue && (
                  <span className="ui-cell-detail">
                    <Pill tone="danger">Scaduta</Pill>
                  </span>
                )}
              </td>
              <td data-label="Costo massimo" className="ui-num">
                {formatOptionalAmount(item.maxCostEur, 'EUR')}
                {item.overBudget && (
                  <span className="ui-cell-detail">
                    <Pill tone="danger">Oltre il costo massimo</Pill>
                  </span>
                )}
              </td>
              <td data-label="Speso" className="ui-num">
                <SpentCell item={item} />
              </td>
              <td data-label="Responsabile">{item.responsibleAgentKey.toUpperCase()}</td>
              <td data-label="Origine">{INITIATIVE_ORIGIN[item.origin]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Speso dal diario nell'elenco, con «oltre il massimo» quando supera il costo massimo. */
function SpentCell({ item }: { item: InitiativeResponse }) {
  const cell = spendingCell(item.spending);
  return (
    <>
      {cell.text}
      {cell.over && (
        <span className="ui-cell-detail">
          <Pill tone="danger">Oltre il massimo</Pill>
        </span>
      )}
    </>
  );
}

/** Elenco di testi scritti dal proprietario, uno per riga; vuoto ⇒ la frase indicata. */
function TextList({ items, empty, label }: { items: readonly string[]; empty: string; label: string }) {
  if (items.length === 0) return <p className="card-note">{empty}</p>;
  return (
    <ul className="ui-plain-list" aria-label={label}>
      {items.map((item, index) => (
        <li key={`${index}-${item}`}>{item}</li>
      ))}
    </ul>
  );
}

/** Contenuto dell'iniziativa come testo semplice. */
export function InitiativeContent({ initiative }: { initiative: InitiativeDetailResponse }) {
  return (
    <DataList
      items={[
        { label: 'Obiettivo', value: initiative.objective },
        { label: 'Tipo', value: INITIATIVE_KIND[initiative.kind] },
        { label: 'Origine', value: INITIATIVE_ORIGIN[initiative.origin] },
        { label: 'Responsabile', value: initiative.responsibleAgentKey.toUpperCase() },
        { label: 'Costo massimo', value: initiative.maxCostEur === null ? 'non indicato' : formatAmount(initiative.maxCostEur, 'EUR') },
        { label: 'Scadenza', value: initiative.deadline ? formatDate(initiative.deadline, 'long') : 'non indicata' },
        { label: 'Ambiente', value: initiative.environment },
        { label: 'Criterio di completamento', value: initiative.completionCriterion ?? 'non indicato' },
        { label: 'Regola di stop', value: initiative.stopRule ?? 'non indicata' },
        { label: 'Lead', value: initiative.lead ? <Link href={`/crm/lead/${encodeURIComponent(initiative.lead.id)}`}>{initiative.lead.name}</Link> : null },
        {
          label: 'Trattativa',
          value: initiative.opportunity ? (
            <Link href={`/crm/trattative/${encodeURIComponent(initiative.opportunity.id)}`}>{initiative.opportunity.title}</Link>
          ) : null,
        },
        { label: 'Versione', value: String(initiative.version) },
        { label: 'Creata il', value: formatDateTime(initiative.createdAt) },
      ]}
    />
  );
}

export function InitiativeEvidenceList({ initiative }: { initiative: Pick<InitiativeDetailResponse, 'evidence'> }) {
  if (initiative.evidence.length === 0) return <p className="card-note">Nessuna evidenza: per autorizzare ne serve almeno una.</p>;
  return (
    <ul className="ui-plain-list" aria-label="Evidenze">
      {initiative.evidence.map((item, index) => {
        const certainty = EVIDENCE_CERTAINTY[item.certainty];
        return (
          <li key={`${index}-${item.source}`} id={evidenceAnchor(index)}>
            <Pill tone={certainty.tone}>{certainty.label}</Pill> {item.source}
            {item.note && <span className="ui-cell-detail">{item.note}</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function InitiativeAlternatives({ initiative }: { initiative: Pick<InitiativeDetailResponse, 'alternatives'> }) {
  return <TextList items={initiative.alternatives} label="Alternative considerate" empty="Nessuna alternativa indicata: per autorizzare ne servono almeno tre." />;
}

export function InitiativeRisks({ initiative }: { initiative: Pick<InitiativeDetailResponse, 'risks'> }) {
  return <TextList items={initiative.risks} label="Rischi" empty="Nessun rischio indicato." />;
}

/** Requisiti mancanti in parole. */
export function InitiativeBlockers({ blockers, title }: { blockers: readonly InitiativeBlocker[]; title: string }) {
  if (blockers.length === 0) return null;
  return (
    <div className="ini-band" aria-label={title}>
      <p className="card-note">
        <strong>{title}</strong>
      </p>
      <ul className="ui-plain-list">
        {blockerLines(blockers).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

/** Consuntivo di un'iniziativa conclusa. */
export function InitiativeReport({ initiative }: { initiative: InitiativeDetailResponse }) {
  if (initiative.status !== 'COMPLETED') return null;
  const difference = costDifferenceText(initiative.costDifference, initiative.spending.spentEur);
  return (
    <DataList
      items={[
        { label: 'Esito', value: initiative.outcome ? INITIATIVE_OUTCOME[initiative.outcome] : null },
        { label: 'Costo effettivo', value: initiative.actualCostEur === null ? null : formatAmount(initiative.actualCostEur, 'EUR') },
        { label: 'Dal diario', value: formatAmount(initiative.spending.spentEur, 'EUR') },
        ...(difference ? [{ label: 'Diverso dal diario', value: <span className="ini-over">{difference}</span> }] : []),
        { label: 'Decisione', value: initiative.decision ? INITIATIVE_DECISION[initiative.decision] : null },
        { label: 'Resoconto', value: initiative.report },
        { label: 'Firmato da', value: initiative.reviewedBy ? 'il proprietario' : null },
        { label: 'Chiusa il', value: formatDateTime(initiative.completedAt) },
      ]}
    />
  );
}

/** Storia dei cambi di stato, dalla creazione. */
export function InitiativeHistory({ transitions }: { transitions: readonly InitiativeTransitionResponse[] }) {
  return (
    <ol className="ui-plain-list" aria-label="Storia dei cambi di stato">
      {transitions.map((transition) => (
        <li key={transition.id}>
          <strong>{transitionText(transition)}</strong>
          <span className="ui-cell-detail">
            {formatDateTime(transition.createdAt)} · {transitionActor(transition)} · versione {transition.version}
          </span>
          {transition.reason && <span className="ui-cell-detail">Motivo: {transition.reason}</span>}
        </li>
      ))}
    </ol>
  );
}

