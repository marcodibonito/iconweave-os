// Componenti della scheda «Modelli» di Impostazioni: navigazione tra le parti, fasce dell'arresto e delle forzature,
// esiti per compito, stati delle forzature e delle chiamate, collegamenti. Solo aspetto: classe dei dati, regione ed
// esiti li calcola l'API. Testi dei dati (motivi, nomi delle voci) sempre come testo semplice.
import type {
  ModelAgentAssignmentResponse,
  ModelCallAttribution,
  ModelCallResponse,
  ModelAssignmentsResponse,
  ModelCallStatus,
  ModelCatalogEntryResponse,
  ModelConnectionResponse,
  ModelDataRegion,
  ModelOverrideStatus,
  ModelTaskCandidateState,
  ModelTaskState,
} from '@iconweave/contracts';
import Link from 'next/link';
import { formatDateTime } from '../lib/format';
import { callEurText } from '../lib/model-budget-labels';
import { callAttributionView } from '../lib/model-call-attribution-labels';
import { comparisonTaskText } from '../lib/model-comparison-labels';
import {
  agentText,
  blockedBandText,
  blockedRows,
  callOutcomeLabel,
  capabilitiesText,
  candidateText,
  CHATGPT_NOTE,
  CHATGPT_REAUTHORIZE_COMMAND,
  CLAUDE_PLAN_NOTE,
  connectionLine,
  dataClassText,
  denyText,
  endpointsLine,
  entryConnectionText,
  entryOf,
  forcedBandText,
  forcedRows,
  forcedRowText,
  OVERRIDE_STATUS,
  pricesText,
  REGION_TEXT,
  regionReason,
  regionText,
  RETENTION_TEXT,
  ROLE_TEXT,
  ROUTE_KEYS,
  routeConnectionLabel,
  routeSteps,
  needsReauthorization,
  ROUTE_TEXT,
  routeConfigText,
  usedByText,
} from '../lib/model-labels';
import { DataTable, FilterLinks, Pill } from './ui';

// ——— Navigazione ———

export type ModelsPart = 'agenti' | 'spesa' | 'forzature' | 'catalogo' | 'confronto' | 'chiamate';

export const MODELS_PARTS: ReadonlyArray<{ key: ModelsPart; href: string; label: string }> = [
  { key: 'agenti', href: '/impostazioni/modelli', label: 'Agenti' },
  { key: 'spesa', href: '/impostazioni/modelli/spesa', label: 'Spesa' },
  { key: 'forzature', href: '/impostazioni/modelli/forzature', label: 'Forzature' },
  { key: 'catalogo', href: '/impostazioni/modelli/catalogo', label: 'Catalogo' },
  { key: 'confronto', href: '/impostazioni/modelli/confronto', label: 'Confronto' },
  { key: 'chiamate', href: '/impostazioni/modelli/chiamate', label: 'Registro delle chiamate' },
];

export function ModelsNav({ active }: { active: ModelsPart | null }) {
  return <FilterLinks label="Parti della scheda Modelli" items={MODELS_PARTS.map((part) => ({ label: part.label, href: part.href, active: part.key === active }))} />;
}

/** Che cosa fa la pagina, in due righe. */
export function ModelsIntro() {
  return (
    <p className="gov-uncertain model-intro">
      <strong>Che cosa fa questa pagina.</strong> Scegli il modello di ogni agente dal catalogo e vedi, compito per compito, se la
      classe dei dati fissata dal codice lo ammette. Oggi nessun agente chiama ancora un modello: le scelte si preparano e i
      controlli si vedono, il registro delle chiamate resta vuoto. Nessuna chiamata parte senza il{' '}
      <Link href="/impostazioni/modelli/spesa">tetto di spesa</Link> deciso da te. Per scegliere su dati inventati, metti a
      confronto due o più voci del catalogo alla cieca: <Link href="/impostazioni/modelli/confronto">Confronto tra modelli</Link>.
    </p>
  );
}

// ——— Fasce ———

/** Arresto di emergenza: le chiamate ai modelli sarebbero negate. */
export function ModelStopBand() {
  return (
    <p className="gov-uncertain gov-uncertain-on" role="alert">
      <strong>Arresto di emergenza attivo:</strong> ogni chiamata a un modello sarebbe negata, forzature comprese. La ripresa si
      decide in <Link href="/impostazioni">Impostazioni · Arresto e stato</Link>.
    </p>
  );
}

/** Forzature attive e forzature scadute che oggi bloccano, con agente, compito, voce e scadenza. */
export function ModelOverrideBands({ assignments }: { assignments: ModelAssignmentsResponse }) {
  const forced = forcedBandText(assignments);
  const blocked = blockedBandText(assignments.blockedByExpiry);
  const forcedList = forcedRows(assignments.items);
  const blockedList = blockedRows(assignments.items);
  const itemOf = (agentKey: string) => assignments.items.find((item) => item.agent.key === agentKey);
  return (
    <>
      {blocked && (
        <section className="gov-uncertain gov-uncertain-on model-band" role="alert" aria-label="Forzature scadute che bloccano">
          <p>
            <strong>Forzature scadute.</strong> {blocked}
          </p>
          {blockedList.length > 0 && (
            <ul className="model-band-list">
              {blockedList.map((row) => {
                const item = itemOf(row.agentKey);
                return (
                  <li key={`${row.override.id}-${row.role}`}>
                    {forcedRowText(row, item ? entryOf(item, row.entryId) : null)}: scaduta il {formatDateTime(row.override.expiresAt)}
                  </li>
                );
              })}
            </ul>
          )}
          <p>
            <Link href="/impostazioni/modelli/forzature?stato=expired">Vedi le forzature scadute</Link>
          </p>
        </section>
      )}
      {forced && (
        <section className="gov-uncertain model-band model-band-forced" aria-label="Forzature attive">
          <p>
            <strong>Forzature attive.</strong> {forced} Ogni chiamata forzata sarà segnata come tale nel registro.
          </p>
          <ul className="model-band-list">
            {forcedList.map((row) => {
              const item = itemOf(row.agentKey);
              return (
                <li key={`${row.override.id}-${row.role}`}>
                  {forcedRowText(row, item ? entryOf(item, row.entryId) : null)}: fino al {formatDateTime(row.override.expiresAt)}
                </li>
              );
            })}
          </ul>
          <p>
            <Link href="/impostazioni/modelli/forzature?stato=active">Revoca o rinnova nell&apos;elenco delle forzature</Link>
          </p>
        </section>
      )}
    </>
  );
}

/** Fascia nella scheda di un agente con almeno un compito forzato. */
export function AgentForcedBand({ item }: { item: ModelAgentAssignmentResponse }) {
  const rows = forcedRows([item]);
  if (rows.length === 0) return null;
  return (
    <section className="gov-uncertain model-band model-band-forced" aria-label={`Forzature attive di ${item.agent.name}`}>
      <p>
        <strong>Forzatura attiva su questo agente.</strong>
      </p>
      <ul className="model-band-list">
        {rows.map((row) => (
          <li key={`${row.override.id}-${row.role}`}>
            {row.taskLabel}, voce {ROLE_TEXT[row.role]}: fino al {formatDateTime(row.override.expiresAt)}
          </li>
        ))}
      </ul>
      <p>
        <Link href={`/impostazioni/modelli/forzature?stato=active&agente=${item.agent.key}`}>Revoca o rinnova</Link>
      </p>
    </section>
  );
}

// ——— Compiti ed esiti ———

export function RegionPill({ region }: { region: ModelDataRegion | null }) {
  return region === null ? <Pill tone="danger">Regione non calcolabile</Pill> : <Pill tone={region === 'us' ? 'orange' : 'success'}>{REGION_TEXT[region]}</Pill>;
}

function CandidateCell({ candidate }: { candidate: ModelTaskCandidateState | undefined }) {
  if (!candidate) return <>—</>;
  const state = candidateText(candidate);
  return (
    <span className="model-candidate">
      <Pill tone={state.tone}>{state.label}</Pill>
      <span className="gov-when-kind">{state.text}</span>
    </span>
  );
}

/** Compiti di un agente con classe dei dati, regioni ammesse ed esito per principale e riserva. */
export function AgentTasksTable({ item }: { item: ModelAgentAssignmentResponse }) {
  const role = (task: ModelTaskState, which: 'primary' | 'fallback') => task.candidates.find((candidate) => candidate.role === which);
  return (
    <DataTable
      rows={item.tasks}
      rowKey={(task) => task.taskKey}
      caption={`Compiti di ${item.agent.name}`}
      columns={[
        { header: 'Compito', primary: true, cell: (task) => task.label },
        {
          header: 'Dati',
          cell: (task) => (
            <span className="model-candidate">
              <span>{dataClassText(task.dataClass)}</span>
              <span className="gov-when-kind">Ammesse: {task.allowedRegions.map((region) => REGION_TEXT[region]).join(', ')}</span>
            </span>
          ),
        },
        { header: 'Principale', cell: (task) => <CandidateCell candidate={role(task, 'primary')} /> },
        { header: 'Riserva', cell: (task) => (item.current?.fallback ? <CandidateCell candidate={role(task, 'fallback')} /> : 'Nessuna') },
        {
          header: 'Una chiamata adesso',
          cell: (task) =>
            task.decision.allowed ? <Pill tone="success">Ammessa</Pill> : (
              <span className="model-candidate">
                <Pill tone="neutral">Negata</Pill>
                <span className="gov-when-kind">perché {denyText(task.decision.denyCode)}</span>
              </span>
            ),
        },
      ]}
    />
  );
}

// ——— Stati ———

export function OverrideStatusPill({ status }: { status: ModelOverrideStatus }) {
  return <Pill tone={OVERRIDE_STATUS[status].tone}>{OVERRIDE_STATUS[status].label}</Pill>;
}

/** Esito della chiamata: lo stato, oppure «Interrotta» per le chiamate chiuse dal sistema (puntata 106). */
export function CallStatusPill({ call }: { call: { status: ModelCallStatus; errorCode: string | null } }) {
  const label = callOutcomeLabel(call);
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

/**
 * A chi appartiene la chiamata (puntata 76): rimando al rapporto o al confronto, oppure «Nessuno» in evidenza (un costo
 * non attribuito a un compito).
 */
export function CallAttribution({ attribution, taskLabel = null }: { attribution: ModelCallAttribution; taskLabel?: string | null }) {
  const view = callAttributionView(attribution, taskLabel);
  if (view.href === null) return <Pill tone="orange">{view.label}</Pill>;
  return <Link href={view.href}>{view.label}</Link>;
}

const CALLS_BASE = '/impostazioni/modelli/chiamate';

/**
 * Registro delle chiamate (pagina e anteprima): una riga per chiamata, con a chi appartiene. Otto colonne: forma a
 * schede secondo la larghezza del riquadro (`ui-card-table calls-table`, fino a 72rem), così a 375 px e nel riquadro di
 * una finestra da 1024 px non scorre di lato.
 */
export function ModelCallsTable({ rows, taskLabels }: { rows: readonly ModelCallResponse[]; taskLabels: Readonly<Record<string, string>> }) {
  const taskText = (taskKey: string) => taskLabels[taskKey] ?? comparisonTaskText(taskKey) ?? taskKey;
  return (
    <DataTable
      rows={rows}
      rowKey={(row) => row.id}
      caption="Chiamate ai modelli, dalla più recente"
      wrapClassName="ui-card-table calls-table"
      rowClassName={(row) => (row.attribution.kind === 'none' ? 'calls-row-unattributed' : undefined)}
      columns={[
        { header: 'Quando', primary: true, cell: (row) => <Link href={`${CALLS_BASE}/${row.id}`}>{formatDateTime(row.startedAt)}</Link> },
        { header: 'Agente', cell: (row) => agentText(row.agentKey) },
        { header: 'Compito', cell: (row) => taskText(row.taskKey) },
        {
          header: 'Voce',
          cell: (row) => (row.entry ? `${row.entry.label} · ${regionText(row.region)}${row.attempt === 2 ? ' (riserva)' : ''}` : '—'),
        },
        {
          header: 'Esito',
          cell: (row) => (
            <span className="model-candidate">
              <span>
                <CallStatusPill call={row} /> {row.forced && <Pill tone="orange">Forzata</Pill>}
              </span>
              {row.denyCode && <span className="gov-when-kind">Negata perché {denyText(row.denyCode)}</span>}
            </span>
          ),
        },
        { header: 'Attribuita a', cell: (row) => <CallAttribution attribution={row.attribution} /> },
        { header: 'Costo stimato', numeric: true, cell: (row) => (row.estimatedCost === null ? '—' : `${row.estimatedCost.replace('.', ',')} ${row.currency ?? ''}`.trim()) },
        { header: 'Sul tetto (euro)', numeric: true, cell: (row) => callEurText(row) },
      ]}
    />
  );
}

// ——— Collegamenti ———

/**
 * Per strada: configurata sì / no / non ancora noto, dalla dichiarazione del worker (per ChatGPT con l'abbonamento
 * autorizzato, da riautorizzare, non configurato), gli endpoint attivi di OpenAI e OpenRouter e i passi da fare; mai
 * valori né percorsi. «Da riautorizzare» è evidenziato come cosa da fare.
 */
export function ModelConnections({ connection }: { connection: ModelConnectionResponse }) {
  return (
    <>
      <p className="card-note">{CHATGPT_NOTE}</p>
      <p className="card-note">{CLAUDE_PLAN_NOTE}</p>
      <ul className="model-connections">
        {connection.routes.map((row) => {
          const endpoints = endpointsLine(row);
          const state = routeConnectionLabel(row);
          const todo = needsReauthorization(row);
          return (
            <li key={row.route} className={todo ? 'model-connection model-connection-todo' : 'model-connection'}>
              <span className="model-connection-head">
                <strong>{ROUTE_TEXT[row.route]}</strong> <Pill tone={state.tone}>{state.label}</Pill>
              </span>
              {todo && (
                <span className="ui-error" role="status">
                  Da fare: nel tuo terminale esegui <code className="gov-code">{CHATGPT_REAUTHORIZE_COMMAND}</code>.
                </span>
              )}
              <span className="gov-when-kind">{connectionLine(row)}</span>
              {endpoints && <span className="gov-when-kind">{endpoints}</span>}
              <span className="gov-when-kind">
                Nel .env del worker: <code className="gov-code">{ROUTE_KEYS[row.route]}</code>
              </span>
              <ol className="model-steps" aria-label={`${todo ? 'Passi per riautorizzare' : 'Passi per collegare'} ${ROUTE_TEXT[row.route]}`}>
                {routeSteps(row).map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </li>
          );
        })}
      </ul>
      <p className="card-note">
        Le chiavi stanno solo nel file .env letto dal worker: l&apos;API e questa pagina non le vedono mai, ne conoscono solo la
        presenza dichiarata dal worker all&apos;avvio. Dopo averle aggiunte o tolte va riavviato il worker.
      </p>
    </>
  );
}

// ——— Catalogo ———

/**
 * Voci del catalogo: strada e configurazione in parole, regione calcolata con il perché, collegamento dalla
 * dichiarazione del worker, condizioni e chi la usa. `hrefOf` null ⇒ nessun rimando (anteprima dello stile).
 */
export function ModelCatalogTable({
  entries,
  hrefOf,
}: {
  entries: readonly ModelCatalogEntryResponse[];
  hrefOf: ((entry: ModelCatalogEntryResponse) => string) | null;
}) {
  return (
    <DataTable
      rows={entries}
      rowKey={(entry) => entry.id}
      caption="Voci del catalogo"
      columns={[
        {
          header: 'Voce',
          primary: true,
          cell: (entry) => (
            <span className="model-candidate">
              {hrefOf ? <Link href={hrefOf(entry)}>{entry.label}</Link> : <span>{entry.label}</span>}
              <code className="gov-code">{entry.key}</code>
            </span>
          ),
        },
        {
          header: 'Strada e modello',
          cell: (entry) => {
            const config = routeConfigText(entry);
            return (
              <span className="model-candidate">
                <span>{ROUTE_TEXT[entry.route]}</span>
                <code className="gov-code">{entry.modelId}</code>
                {config && <span className="gov-when-kind">{config}</span>}
              </span>
            );
          },
        },
        {
          header: 'Regione dei dati',
          cell: (entry) => (
            <span className="model-candidate">
              <RegionPill region={entry.region} />
              <span className="gov-when-kind">{regionReason(entry)}</span>
            </span>
          ),
        },
        {
          header: 'Collegamento',
          cell: (entry) => {
            const state = entryConnectionText(entry);
            return (
              <span className="model-candidate">
                <Pill tone={state.tone}>{state.label}</Pill>
                <span className="gov-when-kind">{state.text}</span>
              </span>
            );
          },
        },
        {
          header: 'Conservazione e DPA',
          cell: (entry) => (
            <span className="model-candidate">
              <span>{RETENTION_TEXT[entry.retention]}</span>
              <span className="gov-when-kind">{entry.dpa ? 'DPA firmato' : 'DPA non firmato'}</span>
            </span>
          ),
        },
        { header: 'Prezzi', cell: (entry) => pricesText(entry) },
        { header: 'Capacità', cell: (entry) => capabilitiesText(entry.capabilities) },
        { header: 'Attiva', cell: (entry) => (entry.active ? <Pill tone="success">Attiva</Pill> : <Pill tone="neutral">Disattivata</Pill>) },
        { header: 'Chi la usa', cell: (entry) => usedByText(entry.usedBy) },
      ]}
    />
  );
}
