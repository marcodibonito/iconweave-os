// Componenti della scheda «Modelli» di Impostazioni: navigazione tra le parti, fasce dell'arresto e delle forzature,
// esiti per compito, stati delle forzature e delle chiamate, collegamenti. Solo aspetto: classe dei dati, regione ed
// esiti li calcola l'API. Testi dei dati (motivi, nomi delle voci) sempre come testo semplice.
import type {
  ModelAgentAssignmentResponse,
  ModelAssignmentsResponse,
  ModelCallStatus,
  ModelConnectionResponse,
  ModelDataRegion,
  ModelOverrideStatus,
  ModelTaskCandidateState,
  ModelTaskState,
} from '@iconweave/contracts';
import Link from 'next/link';
import { formatDateTime } from '../lib/format';
import {
  blockedBandText,
  blockedRows,
  CALL_STATUS,
  candidateText,
  CONNECTION_TEXT,
  connectionLine,
  dataClassText,
  denyText,
  entryOf,
  forcedBandText,
  forcedRows,
  forcedRowText,
  OVERRIDE_STATUS,
  REGION_TEXT,
  ROLE_TEXT,
  ROUTE_KEYS,
  ROUTE_TEXT,
} from '../lib/model-labels';
import { DataTable, FilterLinks, Pill } from './ui';

// ——— Navigazione ———

export type ModelsPart = 'agenti' | 'forzature' | 'catalogo' | 'chiamate';

export const MODELS_PARTS: ReadonlyArray<{ key: ModelsPart; href: string; label: string }> = [
  { key: 'agenti', href: '/impostazioni/modelli', label: 'Agenti' },
  { key: 'forzature', href: '/impostazioni/modelli/forzature', label: 'Forzature' },
  { key: 'catalogo', href: '/impostazioni/modelli/catalogo', label: 'Catalogo' },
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
      controlli si vedono, il registro delle chiamate resta vuoto.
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

export function CallStatusPill({ status }: { status: ModelCallStatus }) {
  return <Pill tone={CALL_STATUS[status].tone}>{CALL_STATUS[status].label}</Pill>;
}

// ——— Collegamenti ———

/** Per strada: configurata sì / no / non ancora noto, dalla dichiarazione del worker; mai valori. */
export function ModelConnections({ connection }: { connection: ModelConnectionResponse }) {
  return (
    <>
      <ul className="model-connections">
        {connection.routes.map((row) => (
          <li key={row.route} className="model-connection">
            <span className="model-connection-head">
              <strong>{ROUTE_TEXT[row.route]}</strong> <Pill tone={CONNECTION_TEXT[row.configured].tone}>{CONNECTION_TEXT[row.configured].label}</Pill>
            </span>
            <span className="gov-when-kind">{connectionLine(row)}</span>
            <span className="gov-when-kind">
              Chiave nel .env del worker: <code className="gov-code">{ROUTE_KEYS[row.route]}</code>
            </span>
          </li>
        ))}
      </ul>
      <p className="card-note">
        Le chiavi stanno solo nel file .env letto dal worker: l&apos;API e questa pagina non le vedono mai, ne conoscono solo la
        presenza dichiarata dal worker all&apos;avvio. Dopo averle aggiunte o tolte va riavviato il worker.
      </p>
    </>
  );
}
