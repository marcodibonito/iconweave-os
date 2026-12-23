// Parti condivise della sezione Posta: viste (lettura e invio), stato di ciascuna lettura, pulsante «Leggi ora», registro delle letture
// ed etichette dei candidati. Permessi, esiti e conteggi vengono dall'API: qui si mostrano. Mai un valore delle
// credenziali né l'indirizzo della casella (l'API non li conosce). Il testo dei messaggi sta in mail-text.tsx.
import type { MailCandidateResponse, MailConnectionResponse, MailRunResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { startMailRead } from '../app/posta/actions';
import { formatDateTime, formatDay } from '../lib/format';
import {
  MAIL_CANDIDATE_STATUS,
  MAIL_PURPOSE,
  MAIL_RUN_STATUS,
  MAIL_TRIGGER,
  mailReadHeadline,
  mailReadIssues,
  mailRunOutcomeText,
  mailWarningsToCheck,
} from '../lib/mail-labels';
import { ActionForm, SubmitButton } from './form';
import { Button, type Column, DataList, DataTable, Pill } from './ui';
import { isSystemSlept, SYSTEM_SLEPT_STATUS } from '../lib/system-sleep-labels';

// ——— Viste ———

export type MailTab = 'candidates' | 'reads' | 'sent' | 'reminders';

const MAIL_TABS: ReadonlyArray<{ key: MailTab; href: string; label: string }> = [
  { key: 'candidates', href: '/posta', label: 'Candidati lead' },
  { key: 'reads', href: '/posta/letture', label: 'Letture' },
  { key: 'sent', href: '/posta/inviate', label: 'Email in uscita' },
  { key: 'reminders', href: '/posta/solleciti', label: 'Solleciti' },
];

/** Viste della sezione Posta: lettura (candidati, letture) e invio con il consenso (email in uscita, solleciti). */
export function MailTabs({ active }: { active: MailTab | null }) {
  return (
    <nav className="ui-tabs" aria-label="Viste della posta">
      {MAIL_TABS.map((tab) => (
        <Link key={tab.key} href={tab.href} className="ui-tab" aria-current={active === tab.key ? 'page' : undefined}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

// ——— Etichette ———

export function MailRunStatusPill({ run }: { run: Pick<MailRunResponse, 'status'> & { outcomeCode?: string | null } }) {
  const status = run.status === 'failed' && isSystemSlept(run.outcomeCode) ? SYSTEM_SLEPT_STATUS : MAIL_RUN_STATUS[run.status];
  return <Pill tone={status.tone}>{status.label}</Pill>;
}

export function CandidateStatusPill({ candidate }: { candidate: Pick<MailCandidateResponse, 'status'> }) {
  const status = MAIL_CANDIDATE_STATUS[candidate.status];
  return <Pill tone={status.tone}>{status.label}</Pill>;
}

// ——— Leggi ora ———

/**
 * «Leggi ora»: accoda le due letture per il worker. Mentre una è in coda o in corso il pulsante è spento (lo stato
 * attivo lo dice l'API); l'API comunque non ne accoda una seconda con lo stesso scopo.
 */
export function ReadButton({ activeRuns }: { activeRuns: readonly MailRunResponse[] }) {
  const [active] = activeRuns;
  if (active) {
    return (
      <Button variant="primary" disabled>
        Lettura {activeRuns.some((run) => run.status === 'running') ? 'in corso' : 'in coda'}…
      </Button>
    );
  }
  return (
    <ActionForm action={startMailRead} label="Leggi la posta" className="inv-import-form">
      <SubmitButton pendingLabel="Accodamento…">Leggi ora</SubmitButton>
    </ActionForm>
  );
}

// ——— Stato di una lettura ———

type MailRead = MailConnectionResponse['reads'][number];

/**
 * Stato di una lettura: arresto di emergenza, permesso dell'agente (con le operazioni e la risorsa da concedere),
 * credenziali configurate o no, mai provata, pronta; poi l'ultima lettura.
 */
export function ReadStatus({ read, connection }: { read: MailRead; connection: MailConnectionResponse }) {
  const headline = mailReadHeadline(read, connection.configured, connection.resource);
  const issues = mailReadIssues(read, connection.configured, connection.resource);
  const shown = read.activeRun ?? read.lastRun;
  return (
    <div className="inv-connection">
      <p className="inv-connection-head">
        <Pill tone={headline.tone}>{headline.label}</Pill>
        <span>
          Sola lettura, a nome dell&apos;agente {read.agentKey}, tramite il Tool Gateway.
        </span>
      </p>
      <p className="card-note">{MAIL_PURPOSE[read.purpose].text}</p>
      {issues.length === 0 ? (
        <p className="card-note">Permesso concesso e credenziali provate dall&apos;ultima lettura arrivata al worker.</p>
      ) : (
        <ul className="inv-issues">
          {issues.map((issue) => (
            <li key={issue.kind}>
              <p>{issue.text}</p>
              {issue.kind === 'permission' && (
                <>
                  <p className="card-note">
                    Da concedere all&apos;agente {read.agentKey} in <Link href="/impostazioni/agenti">Impostazioni · Agenti e permessi</Link>, con la
                    risorsa <code className="gov-code">{issue.resource}</code> (o senza limiti di risorsa):
                  </p>
                  <ul className="inv-issue-details">
                    {(issue.missing ?? []).map((item) => (
                      <li key={item.operationType}>
                        {item.label} <code className="gov-code">{item.operationType}</code> · {item.reason}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {issue.kind === 'emergency-stop' && (
                <p className="card-note">
                  Lo stato dell&apos;arresto è in <Link href="/impostazioni">Impostazioni</Link>.
                </p>
              )}
              {issue.kind === 'not-configured' && (
                <p className="card-note">
                  Le credenziali di Gmail vanno nel .env del worker con il comando di consenso, eseguito dal proprietario nel suo terminale (vedi
                  .env.example); poi il worker va riavviato. Interfaccia e API non le leggono.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {shown && (
        <DataList
          items={[
            { label: read.activeRun ? 'Lettura attiva' : 'Ultima lettura', value: <MailRunStatusPill run={shown} /> },
            {
              label: 'Richiesta',
              value: (
                <Link href={`/posta/letture/${encodeURIComponent(shown.id)}`} className="ui-row-link">
                  {formatDateTime(shown.requestedAt)}
                </Link>
              ),
            },
            { label: 'Esito', value: mailRunOutcomeText(shown) },
          ]}
        />
      )}
    </div>
  );
}

// ——— Registro delle letture ———

export function MailRunsTable({ runs, caption }: { runs: readonly MailRunResponse[]; caption: string }) {
  const columns: ReadonlyArray<Column<MailRunResponse>> = [
    {
      header: 'Richiesta',
      primary: true,
      cell: (run) => (
        <span className="ui-cell-stack">
          <Link href={`/posta/letture/${encodeURIComponent(run.id)}`} className="ui-row-link">
            {formatDateTime(run.requestedAt)}
          </Link>
          <span className="ui-item-detail">{MAIL_TRIGGER[run.trigger]}</span>
        </span>
      ),
    },
    {
      header: 'Lettura',
      cell: (run) => (
        <span className="ui-cell-stack">
          <span>{MAIL_PURPOSE[run.purpose].label}</span>
          <span className="ui-item-detail">Agente {run.agentKey}</span>
        </span>
      ),
    },
    { header: 'Stato', cell: (run) => <MailRunStatusPill run={run} /> },
    {
      header: 'Finestra',
      cell: (run) => (run.windowFrom || run.windowTo ? `${formatDay(run.windowFrom)} – ${formatDay(run.windowTo)}` : '—'),
    },
    { header: 'Esito', cell: (run) => mailRunOutcomeText(run) },
    {
      header: 'Avvisi',
      numeric: true,
      cell: (run) =>
        // Gli avvisi informativi (scarti per motivo) non si contano: si leggono nella scheda della lettura.
        mailWarningsToCheck(run.warnings) === 0 ? (
          '0'
        ) : (
          <Link href={`/posta/letture/${encodeURIComponent(run.id)}#avvisi`}>{mailWarningsToCheck(run.warnings)}</Link>
        ),
    },
  ];
  return <DataTable caption={caption} rows={runs} columns={columns} rowKey={(run) => run.id} />;
}
