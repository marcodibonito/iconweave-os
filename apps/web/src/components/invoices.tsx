// Parti condivise della sezione Fatture: viste, etichette dei documenti, stato del collegamento a Fatture in Cloud,
// pulsante "Importa ora" ed elenco delle importazioni. Saldo, stato di pagamento e stato del collegamento vengono
// dall'API: qui si mostrano.
import type { FicConnectionResponse, ImportRunResponse, InvoiceResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { startImport } from '../app/fatture/actions';
import { formatDateTime, formatDate } from '../lib/format';
import {
  connectionHeadline,
  connectionIssues,
  DOCUMENT_TYPE,
  IMPORT_OUTCOME,
  IMPORT_STATUS,
  IMPORT_TRIGGER,
  importCountsText,
  paymentStatusLabel,
} from '../lib/invoice-labels';
import { ActionForm, SubmitButton } from './form';
import { Button, buttonClass, type Column, DataTable, Pill } from './ui';
import { isSystemSlept, SYSTEM_SLEPT_STATUS } from '../lib/system-sleep-labels';

// ——— Viste ———

export type InvoiceTab = 'issued' | 'received' | 'imports';

export function InvoiceTabs({ active }: { active: InvoiceTab }) {
  const items: ReadonlyArray<{ key: InvoiceTab; href: string; label: string }> = [
    { key: 'issued', href: '/fatture', label: 'Emesse' },
    { key: 'received', href: '/fatture?verso=received', label: 'Ricevute' },
    { key: 'imports', href: '/fatture/importazioni', label: 'Importazioni' },
  ];
  return (
    <nav className="ui-tabs" aria-label="Viste delle fatture">
      {items.map((item) => (
        <Link key={item.key} href={item.href} className="ui-tab" aria-current={item.key === active ? 'page' : undefined}>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

// ——— Etichette del documento ———

/** Tipo del documento: la nota di credito ha la sua etichetta, ben distinta dalla fattura. */
export function DocumentTypePill({ type }: { type: InvoiceResponse['documentType'] }) {
  return <Pill tone={type === 'credit_note' ? 'high' : 'neutral'}>{DOCUMENT_TYPE[type].label}</Pill>;
}

export function PaymentStatusPill({ invoice }: { invoice: Pick<InvoiceResponse, 'direction' | 'documentType' | 'paymentStatus'> }) {
  const label = paymentStatusLabel(invoice.direction, invoice.documentType, invoice.paymentStatus);
  return <Pill tone={label.tone}>{label.label}</Pill>;
}

/** Documento non più restituito da Fatture in Cloud: segnalato, non nascosto. */
export function MissingPill({ since }: { since: string | null }) {
  if (since === null) return null;
  return <Pill tone="orange">Non più in Fatture in Cloud</Pill>;
}

// ——— Stato del collegamento ———

/**
 * Stato del collegamento a Fatture in Cloud con ciò che l'API restituisce: arresto di emergenza, permesso dell'agente,
 * chiave configurata o no (dall'ultima importazione arrivata al worker). Mai un valore della chiave.
 */
export function ConnectionStatus({ connection, compact = false }: { connection: FicConnectionResponse; compact?: boolean }) {
  const headline = connectionHeadline(connection);
  const issues = connectionIssues(connection);
  return (
    <div className="inv-connection">
      <p className="inv-connection-head">
        <Pill tone={headline.tone}>{headline.label}</Pill>
        <span>Sola lettura, a nome dell&apos;agente {connection.agentKey}, tramite il Tool Gateway.</span>
      </p>
      {issues.length === 0 ? (
        <p className="card-note">
          Permesso concesso e chiave provata dall&apos;ultima importazione. Le credenziali le conosce solo il worker: qui non
          compaiono.
        </p>
      ) : (
        <ul className="inv-issues">
          {issues.map((issue) => (
            <li key={issue.kind}>
              <p>{issue.text}</p>
              {issue.details && !compact && (
                <ul className="inv-issue-details">
                  {issue.details.map((detail) => (
                    <li key={detail}>{detail}</li>
                  ))}
                </ul>
              )}
              {issue.kind === 'permission' && (
                <p className="card-note">
                  Concedi le letture all&apos;agente {connection.agentKey} da{' '}
                  <Link href="/impostazioni/agenti">Impostazioni · Agenti e permessi</Link>
                  {!compact && (
                    <>
                      , con la risorsa <code className="gov-code">{connection.resource}</code> o senza limiti di risorsa
                    </>
                  )}
                  .
                </p>
              )}
              {issue.kind === 'emergency-stop' && (
                <p className="card-note">
                  Lo stato dell&apos;arresto è in <Link href="/impostazioni">Impostazioni</Link>.
                </p>
              )}
              {issue.kind === 'not-configured' && !compact && (
                <p className="card-note">
                  Le due variabili vanno nel .env del worker, che poi va riavviato (vedi .env.example). L&apos;interfaccia e
                  l&apos;API non le leggono.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ——— Importa ora ———

/**
 * Pulsante "Importa ora": accoda un'importazione per il worker. Mentre una è in coda o in corso il pulsante è spento
 * (lo stato attivo lo dice l'API); l'API comunque non ne accoda una seconda.
 */
export function ImportButton({ activeRun }: { activeRun: ImportRunResponse | null }) {
  if (activeRun) {
    return (
      <Button variant="primary" disabled>
        Importazione {activeRun.status === 'queued' ? 'in coda' : 'in corso'}…
      </Button>
    );
  }
  return (
    <ActionForm action={startImport} label="Importa da Fatture in Cloud" className="inv-import-form">
      <SubmitButton pendingLabel="Accodamento…">Importa ora</SubmitButton>
    </ActionForm>
  );
}

// ——— Importazioni ———

export function ImportStatusPill({ run }: { run: Pick<ImportRunResponse, 'status'> & { outcomeCode?: string | null } }) {
  const status = run.status === 'failed' && isSystemSlept(run.outcomeCode) ? SYSTEM_SLEPT_STATUS : IMPORT_STATUS[run.status];
  return <Pill tone={status.tone}>{status.label}</Pill>;
}

/** Esito in una riga: conteggi se completata, motivo se non completata o saltata. */
export function importOutcomeText(run: ImportRunResponse): string {
  if (run.status === 'queued') return 'In attesa del worker.';
  if (run.outcomeCode !== null) return run.message ?? IMPORT_OUTCOME[run.outcomeCode];
  return importCountsText(run.counts);
}

export function ImportRunsTable({ runs, caption }: { runs: readonly ImportRunResponse[]; caption: string }) {
  const columns: ReadonlyArray<Column<ImportRunResponse>> = [
    {
      header: 'Richiesta',
      primary: true,
      cell: (run) => (
        <span className="ui-cell-stack">
          <Link href={`/fatture/importazioni/${encodeURIComponent(run.id)}`} className="ui-row-link">
            {formatDateTime(run.requestedAt)}
          </Link>
          <span className="ui-item-detail">{IMPORT_TRIGGER[run.trigger]}</span>
        </span>
      ),
    },
    { header: 'Stato', cell: (run) => <ImportStatusPill run={run} /> },
    {
      header: 'Finestra',
      cell: (run) => (run.windowFrom || run.windowTo ? `${formatDate(run.windowFrom)} – ${formatDate(run.windowTo)}` : '—'),
    },
    { header: 'Esito', cell: (run) => importOutcomeText(run) },
    {
      header: 'Avvisi',
      numeric: true,
      cell: (run) =>
        run.warnings.length === 0 ? (
          '0'
        ) : (
          <Link href={`/fatture/importazioni/${encodeURIComponent(run.id)}#avvisi`}>{run.warnings.length}</Link>
        ),
    },
  ];
  return <DataTable caption={caption} rows={runs} columns={columns} rowKey={(run) => run.id} />;
}

/** Collegamento con l'aspetto di un pulsante verso le importazioni. */
export function ImportsLink({ label = 'Importazioni' }: { label?: string }) {
  return (
    <Link href="/fatture/importazioni" className={buttonClass('secondary', 'sm')}>
      {label}
    </Link>
  );
}
