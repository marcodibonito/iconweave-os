// Collegamenti da rinnovare (puntata 97): elenco per Impostazioni e fascia per le pagine del servizio. Server Components:
// solo testo e rimandi, nessun pulsante che chieda o mostri segreti.
import type { ConnectionHealthResponse, ConnectionKeyValue, ConnectionsResponse } from '@iconweave/contracts';
import Link from 'next/link';
import {
  CONNECTION_STATE,
  CONNECTION_TEXT,
  connectionCause,
  connectionQuietText,
  connectionSinceText,
  connectionSteps,
  toRenew,
} from '../lib/connection-labels';
import { Pill } from './ui';

function Renewal({ row }: { row: ConnectionHealthResponse }) {
  return (
    <>
      <p>{connectionSinceText(row)}</p>
      <p>{CONNECTION_TEXT[row.connection].stopped}</p>
      <p>
        {connectionCause(row.connection, row.lastCode)}
        {row.lastCode !== null && (
          <>
            {' '}
            (<code className="gov-code">{row.lastCode}</code>)
          </>
        )}
      </p>
      <ol className="conn-steps" aria-label="Che cosa fare">
        {connectionSteps(row.connection, row.lastCode).map((step) => (
          <li key={`${step.before}${step.command ?? ''}`}>
            {step.before}
            {step.command !== undefined && <code className="gov-code">{step.command}</code>}
            {step.after}
          </li>
        ))}
      </ol>
    </>
  );
}

/** Tutti i collegamenti, quelli da rinnovare in cima con che cosa fare. */
export function ConnectionList({ connections }: { connections: ConnectionsResponse | null }) {
  if (connections === null) return <p className="conn-list">Stato dei collegamenti non disponibile adesso.</p>;
  const broken = toRenew(connections);
  const rows = [...broken, ...connections.connections.filter((row) => row.state !== 'to_renew')];
  return (
    <ul className="conn-list" aria-label="Stato dei collegamenti">
      {rows.map((row) => {
        const text = CONNECTION_TEXT[row.connection];
        const state = CONNECTION_STATE[row.state];
        return (
          <li key={row.connection} className={row.state === 'to_renew' ? 'conn-row conn-row-broken' : 'conn-row'}>
            <p className="conn-head">
              <Link href={text.page.href}>{text.name}</Link> <Pill tone={state.tone}>{state.label}</Pill>
            </p>
            {row.state === 'to_renew' ? <Renewal row={row} /> : <p>{connectionQuietText(row)}</p>}
          </li>
        );
      })}
    </ul>
  );
}

/** Fascia in cima alle pagine di un servizio: niente se i suoi collegamenti non sono da rinnovare. */
export function ConnectionBanner({ connections, only }: { connections: ConnectionsResponse | null; only: readonly ConnectionKeyValue[] }) {
  const rows = connections === null ? [] : toRenew(connections).filter((row) => only.includes(row.connection));
  return rows.map((row) => (
    <section key={row.connection} className="conn-banner" aria-label={`${CONNECTION_TEXT[row.connection].name}: da rinnovare`}>
      <p className="conn-head">
        <strong>{CONNECTION_TEXT[row.connection].name}</strong> <Pill tone={CONNECTION_STATE.to_renew.tone}>{CONNECTION_STATE.to_renew.label}</Pill>
      </p>
      <Renewal row={row} />
    </section>
  ));
}
