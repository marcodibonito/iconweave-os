// Parti condivise delle email in uscita: stato in parole (dall'API), elenco, stato del collegamento d'invio con i
// permessi degli agenti, sezione «Email» delle schede di cliente, lead e fornitore. Oggetto, testo, nomi e motivi sono
// dati di persone o importati: si mostrano come testo semplice (React li rende come testo, nessun markup interpretato,
// nessun collegamento costruito dal contenuto). I soli collegamenti sono indirizzi interni fatti dagli identificativi.
import type { ListResponse, MailSendConnectionResponse, OutboundEmailResponse, OutboundEmailState, OutboundSendResult, SendPermission } from '@iconweave/contracts';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { apiGet } from '../lib/api-data';
import { formatDateTime } from '../lib/format';
import {
  COUNTERPARTY_KIND,
  type ComposeTarget,
  composeHref,
  counterpartyHref,
  deniedKind,
  OUTBOUND_ORIGIN,
  OUTBOUND_STATE,
  SEND_CONFIGURED,
} from '../lib/outbound-email-labels';
import { AgentTaskOrigin } from './agent-task-actions';
import { MailIcon } from './icons';
import { MailSubject } from './mail-text';
import { ButtonLink, type Column, DataList, DataTable, EmptyState, Notice, Pill } from './ui';

/** Stato dell'email come lo dice l'API (`state.label`), con il tono scelto dall'interfaccia. */
export function OutboundStatePill({ state }: { state: Pick<OutboundEmailState, 'code' | 'label'> }) {
  return <Pill tone={OUTBOUND_STATE[state.code]?.tone ?? 'neutral'}>{state.label}</Pill>;
}

/** Stato e, quando non è partita o non è chiara, il motivo breve dell'API (testo semplice). */
export function OutboundStateCell({ state }: { state: OutboundEmailState }) {
  return (
    <span className="ui-cell-stack">
      <OutboundStatePill state={state} />
      {state.reason && <span className="ui-item-detail mail-text mail-clamp">{state.reason.text}</span>}
    </span>
  );
}

/** A chi: nome della controparte (verso la sua scheda), tipo e indirizzo esatto come testo. */
export function OutboundRecipient({ email }: { email: Pick<OutboundEmailResponse, 'counterparty' | 'to'> }) {
  const href = counterpartyHref(email.counterparty);
  const name = email.counterparty.name.trim() === '' ? COUNTERPARTY_KIND[email.counterparty.kind] : email.counterparty.name;
  return (
    <span className="ui-cell-stack">
      {href ? (
        <Link href={href} className="ui-row-link mail-text">
          {name}
        </Link>
      ) : (
        <span className="mail-text">{name}</span>
      )}
      <span className="ui-item-detail mail-text">
        {COUNTERPARTY_KIND[email.counterparty.kind]} · {email.to}
      </span>
    </span>
  );
}

export function OutboundEmailsTable({ rows, caption, compact = false }: { rows: readonly OutboundEmailResponse[]; caption: string; compact?: boolean }) {
  const columns: ReadonlyArray<Column<OutboundEmailResponse>> = [
    {
      header: 'Preparata',
      primary: true,
      cell: (email) => (
        <Link href={`/posta/inviate/${encodeURIComponent(email.id)}`} className="ui-row-link">
          {formatDateTime(email.createdAt)}
        </Link>
      ),
    },
    ...(compact ? [] : [{ header: 'A chi', cell: (email: OutboundEmailResponse) => <OutboundRecipient email={email} /> }]),
    { header: 'Oggetto', cell: (email) => <MailSubject subject={email.subject} /> },
    {
      header: 'Origine',
      cell: (email) =>
        email.proposal ? `Offerta v${email.proposal.version}` : email.agentTask ? `${OUTBOUND_ORIGIN.agent_task.label}: ${email.agentTask.title}` : (OUTBOUND_ORIGIN[email.origin]?.label ?? email.origin),
    },
    { header: 'Stato', cell: (email) => <OutboundStateCell state={email.state} /> },
  ];
  return <DataTable caption={caption} rows={rows} columns={columns} rowKey={(email) => email.id} />;
}

// ——— Collegamento d'invio e permessi ———

export function PermissionLine({ permission, resource, operationType }: { permission: SendPermission; resource: string; operationType: string }) {
  const kind = permission.allowed ? null : deniedKind(permission.ruleCode);
  return (
    <li>
      <p>
        <Pill tone={permission.allowed ? 'success' : 'danger'}>
          {permission.allowed ? 'Permesso concesso' : kind === 'emergency-stop' ? 'Fermo: arresto di emergenza' : kind === 'capability' ? 'Permesso mancante' : 'Negato dal Governor'}
        </Pill>{' '}
        {OUTBOUND_ORIGIN[permission.origin]?.label ?? permission.origin}: agente {permission.agentKey}
      </p>
      {kind === 'capability' && (
        <p className="card-note">
          {permission.reason} ({permission.ruleCode}). Da concedere (o riattivare, se sospeso) all&apos;agente {permission.agentKey} in{' '}
          <Link href="/impostazioni/agenti">Impostazioni · Agenti e permessi</Link>: operazione <code className="gov-code">{operationType}</code>,
          livello L2, risorsa <code className="gov-code">{resource}</code> (o senza limiti di risorsa).
        </p>
      )}
      {kind === 'emergency-stop' && (
        <p className="card-note">
          Con l&apos;arresto di emergenza attivo il Governor nega tutto, qualunque sia il permesso dell&apos;agente ({permission.ruleCode}). Lo togli tu da{' '}
          <Link href="/impostazioni">Impostazioni</Link>.
        </p>
      )}
      {kind === 'other' && (
        <p className="card-note">
          {permission.reason} ({permission.ruleCode}).
        </p>
      )}
    </li>
  );
}

/**
 * Stato del collegamento d'invio detto con onestà: il worker ha il permesso Google di invio (sì, no, non ancora noto),
 * i permessi dei due agenti, i passi del proprietario. Mai valori delle credenziali né l'indirizzo della casella.
 */
export function SendConnectionStatus({ connection }: { connection: MailSendConnectionResponse }) {
  const configured = SEND_CONFIGURED[connection.configured];
  return (
    <div className="inv-connection">
      <p className="inv-connection-head">
        <Pill tone={configured.tone}>{configured.label}</Pill>
        {connection.configuredAt && <span>Dall&apos;ultima email arrivata al worker, il {formatDateTime(connection.configuredAt)}.</span>}
      </p>
      <p className="card-note">{configured.text}</p>
      <ul className="inv-issues">
        {connection.senders.map((permission) => (
          <PermissionLine key={permission.origin} permission={permission} resource={connection.resource} operationType={connection.operationType} />
        ))}
      </ul>
      <details className="approval-raw">
        <summary>I passi per collegare l&apos;invio</summary>
        <ol className="em-steps">
          <li>Nella console di Google, aggiungi all&apos;app OAuth il permesso di invio (gmail.send), distinto dalla lettura.</li>
          <li>
            Nel tuo terminale esegui <code className="gov-code">pnpm mail:send-setup</code>: chiede il consenso e scrive il token d&apos;invio nel .env del
            worker senza mostrarlo.
          </li>
          <li>Riavvia il worker: solo allora registra il collegamento di invio.</li>
          <li>
            Concedi agli agenti cmo (email scritte da te) e cfo (solleciti) il permesso <code className="gov-code">mail.message.send</code> a livello L2 in{' '}
            <Link href="/impostazioni/agenti">Impostazioni · Agenti e permessi</Link>.
          </li>
          <li>
            Per i solleciti, conferma il <Link href="/posta/solleciti/modello">modello del sollecito</Link>.
          </li>
        </ol>
        <p className="card-note">
          Interfaccia e API non leggono le credenziali: «configurato» si sa solo quando una email approvata raggiunge il worker.
        </p>
      </details>
    </div>
  );
}

// ——— Sezione «Email» delle schede ———

/** Email recenti verso un record mostrate nella scheda: le ultime, non un elenco a pagine. */
const RECENT_LIMIT = 5;

const LIST_FILTER: Record<ComposeTarget['kind'], { apiParam: string; label: string }> = {
  cliente: { apiParam: 'clientId', label: 'verso il cliente e i suoi referenti' },
  lead: { apiParam: 'leadId', label: 'verso il lead' },
  fornitore: { apiParam: 'supplierId', label: 'verso il fornitore' },
};

/**
 * Le ultime email verso il record (inviate, in attesa o non partite), il rimando all'elenco filtrato e il comando
 * «Scrivi una email». Se l'API non risponde, lo dice senza far cadere la scheda.
 */
export async function CounterpartyEmails({ kind, id, canWrite = true }: { kind: ComposeTarget['kind']; id: string; canWrite?: boolean }) {
  const filter = LIST_FILTER[kind];
  const result = await apiGet<ListResponse<OutboundEmailResponse>>(`/outbound-emails?${filter.apiParam}=${encodeURIComponent(id)}&limit=${RECENT_LIMIT}`);
  const listHref = `/posta/inviate?${kind}=${encodeURIComponent(id)}`;
  return (
    <div className="em-section">
      <div className="ui-button-row">
        {canWrite && (
          <ButtonLink href={composeHref(kind, id)} variant="primary" size="sm">
            <MailIcon size={16} /> Scrivi una email
          </ButtonLink>
        )}
        <ButtonLink href={listHref} size="sm">
          Tutte le email {filter.label}
        </ButtonLink>
      </div>
      {result.kind !== 'ok' ? (
        <Notice tone="error">Email non disponibili: {result.kind === 'error' ? result.message : 'servizio non raggiungibile.'}</Notice>
      ) : result.data.items.length === 0 ? (
        <EmptyState icon={<MailIcon size={26} />} title="Nessuna email">
          Le email {filter.label} compaiono qui, con lo stato: in attesa del tuo consenso, inviate o non partite.
        </EmptyState>
      ) : (
        <>
          <OutboundEmailsTable rows={result.data.items} caption={`Ultime email ${filter.label}`} compact={kind !== 'cliente'} />
          {result.data.total > result.data.items.length && (
            <p className="card-note">
              Mostrate le {result.data.items.length} più recenti di {result.data.total}: <Link href={listHref}>tutte</Link>.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Dettagli di una email nella scheda: chi, quando, origine, agente, riferimenti. */
export function OutboundEmailFacts({ email }: { email: OutboundEmailResponse }) {
  return (
    <DataList
      items={[
        { label: 'Destinatario', value: <OutboundRecipient email={email} /> },
        { label: 'Origine', value: OUTBOUND_ORIGIN[email.origin]?.label ?? email.origin },
        { label: 'A nome di', value: `Agente ${email.agentKey}` },
        ...(email.agentTask ? [{ label: 'Compito', value: <AgentTaskOrigin agentTask={email.agentTask} /> }] : []),
        { label: 'Preparata', value: `${formatDateTime(email.createdAt)}, ${email.agentTask ? 'dall’agente del compito' : 'da te'}` },
        { label: 'Consenso valido fino al', value: email.approvalExpiresAt && formatDateTime(email.approvalExpiresAt) },
        ...sendResultItems(email.remoteMessageId, email.sendResult),
        { label: 'Impronta del contenuto', value: <code className="gov-code ui-break">{email.payloadHash}</code> },
      ]}
    />
  );
}

/**
 * Identificativi di un invio con l'etichetta giusta (scheda dell'email e scheda dell'azione nel registro). Dal
 * 16/11/2026 il risultato porta id di Gmail e contrassegno; nelle righe precedenti `messageId` è l'identificativo
 * proposto da Iconweave OS, che Gmail ha sostituito: si mostra come tale, mai come quello del messaggio.
 */
export function sendResultItems(gmailId: string | null, result: OutboundSendResult | null): Array<{ label: string; value: ReactNode }> {
  const code = (value: string) => <code className="gov-code ui-break">{value}</code>;
  const id = gmailId ?? result?.gmailId ?? null;
  const items: Array<{ label: string; value: ReactNode }> = [{ label: 'Identificativo Gmail del messaggio', value: id && code(id) }];
  if (result?.marker) items.push({ label: 'Contrassegno (X-Iconweave-Action)', value: code(result.marker) });
  if (result?.assignedMessageId) items.push({ label: 'Message-ID assegnato da Gmail', value: code(result.assignedMessageId) });
  if (result?.legacyRequestedMessageId) {
    items.push({
      label: 'Identificativo proposto, sostituito da Gmail',
      value: (
        <>
          {code(result.legacyRequestedMessageId)} <span className="card-note">Non è il Message-ID del messaggio: Gmail l’ha sostituito con il proprio.</span>
        </>
      ),
    });
  }
  return items;
}
