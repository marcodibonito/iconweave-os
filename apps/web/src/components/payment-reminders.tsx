'use client';

// Solleciti di pagamento nel browser: scelta esplicita dei clienti (nessuno spuntato all'apertura), anteprima del testo
// esatto calcolata dall'API (non crea nulla), conferma che elenca i clienti scelti. Totali, giorni di ritardo, testo e
// rate li dà l'API: qui si mostrano e basta. Nomi, oggetti e testi sono testo semplice.
import type { PaymentReminderCandidate, PaymentReminderPreviewResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { type PreviewResult, prepareReminders, previewReminder } from '../app/posta/invio-actions';
import { MATCHES_HREF, POSSIBLE_PAYMENTS_INCOMPLETE, possiblePaymentsText, reminderBankWarning, reminderCoverageText } from '../lib/bank-coverage-labels';
import { countLabel, formatAmount, formatDate, formatDateTime } from '../lib/format';
import { isUuid, RECIPIENT_SOURCE } from '../lib/outbound-email-labels';
import { ActionForm, FieldMessage, FormActions, SubmitButton, useFormResult } from './form';
import { Pill } from './ui';

/**
 * Testo semplice, come `PlainText` di approvals.tsx (stesse classi): definito qui perché quel modulo legge dati dal
 * server e non può entrare in un componente del browser.
 */
function PlainText({ value }: { value: string }) {
  return value === '' ? <span className="approval-empty">(testo vuoto)</span> : <span className="approval-text">{value}</span>;
}

const cx = (...names: Array<string | false | undefined>): string => names.filter(Boolean).join(' ');

// ——— Anteprima ———

function PreviewBody({ preview }: { preview: PaymentReminderPreviewResponse }) {
  return (
    <div className="em-preview">
      <p className="card-note">
        {preview.templateConfirmed
          ? `Testo del modello in uso (versione ${preview.templateVersion ?? '—'}), con i dati di oggi.`
          : preview.templateVersion === null
            ? 'Anteprima con il modello predefinito proposto, non ancora confermato: finché non confermi un modello i solleciti non si preparano.'
            : `Anteprima con la versione ${preview.templateVersion}, non ancora confermata: finché non la confermi i solleciti non si preparano.`}
      </p>
      <dl className="approval-fields">
        <div className="approval-field">
          <dt>A</dt>
          <dd>
            {preview.recipient ? (
              <span className="mail-text">
                {preview.recipient.address} ({RECIPIENT_SOURCE[preview.recipient.source]})
              </span>
            ) : (
              'Nessun indirizzo: a questo cliente non si può mandare il sollecito.'
            )}
          </dd>
        </div>
        <div className="approval-field">
          <dt>Oggetto</dt>
          <dd>
            <PlainText value={preview.subject} />
          </dd>
        </div>
      </dl>
      <div className="em-body" aria-label="Testo esatto del sollecito">
        <PlainText value={preview.body} />
      </div>
      <p className="card-note">
        Comprende {countLabel(preview.items.length, 'rata', 'rate')} per {formatAmount(preview.totalAmount)}:
      </p>
      <ul className="em-facts">
        {preview.items.map((item) => (
          <li key={item.installmentId}>
            {isUuid(item.invoiceId) ? (
              <Link href={`/fatture/${encodeURIComponent(item.invoiceId)}`} className="mail-text">
                Fattura {item.invoiceNumber}
              </Link>
            ) : (
              <span className="mail-text">Fattura {item.invoiceNumber}</span>
            )}{' '}
            del {formatDate(item.issueDate)}: rata scaduta il {formatDate(item.dueDate)}, {formatAmount(item.amount)}, {countLabel(item.daysOverdue, 'giorno', 'giorni')} di ritardo
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Pulsante «Anteprima»: chiede all'API il testo esatto per il cliente (senza creare nulla) e lo mostra in una finestra.
 * Ogni apertura rilegge: il testo è quello di adesso.
 */
export function PreviewButton({ clientId, clientName, label = 'Anteprima' }: { clientId: string; clientName: string; label?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [pending, start] = useTransition();

  function open() {
    setResult(null);
    ref.current?.showModal();
    start(async () => {
      try {
        setResult(await previewReminder(clientId));
      } catch {
        setResult({ ok: false, message: 'Servizio non raggiungibile: riprova più tardi.' });
      }
    });
  }

  return (
    <>
      <button type="button" className="ui-button ui-button-secondary ui-button-sm" onClick={open} aria-haspopup="dialog">
        {label}
        <span className="sr-only"> del sollecito per {clientName}</span>
      </button>
      <dialog ref={ref} className="ui-dialog em-dialog" aria-labelledby={titleId}>
        <div className="ui-dialog-body">
          <div className="ui-dialog-head">
            <h2 id={titleId} className="ui-dialog-title mail-text">
              Anteprima del sollecito per {clientName}
            </h2>
            <button type="button" className="ui-icon-button" onClick={() => ref.current?.close()} aria-label="Chiudi">
              <span aria-hidden="true">×</span>
            </button>
          </div>
          {pending || result === null ? (
            <p className="card-note" role="status">
              Lettura dell&apos;anteprima…
            </p>
          ) : result.ok ? (
            <PreviewBody preview={result.data} />
          ) : (
            <p className="ui-notice ui-notice-error" role="alert">
              {result.message}
            </p>
          )}
          <div className="ui-dialog-actions">
            <button type="button" className="ui-button ui-button-secondary" onClick={() => ref.current?.close()}>
              Chiudi
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}

/** Anteprima su un cliente scelto da un elenco (pagina del modello). */
export function PreviewPicker({ clients }: { clients: ReadonlyArray<{ id: string; name: string }> }) {
  const [chosen, setChosen] = useState(clients[0]?.id ?? '');
  const selectId = useId();
  const current = clients.find((client) => client.id === chosen);
  if (clients.length === 0) {
    return <p className="card-note">Nessun cliente con rate scadute: l&apos;anteprima si fa su un cliente con almeno una rata scaduta.</p>;
  }
  return (
    <div className="em-preview-picker">
      <div className="ui-field">
        <label htmlFor={selectId} className="ui-label">
          Cliente dell&apos;anteprima
        </label>
        <select id={selectId} className="ui-input ui-select" value={chosen} onChange={(event) => setChosen(event.currentTarget.value)}>
          {clients.map((client) => (
            <option key={client.id} value={client.id}>
              {client.name}
            </option>
          ))}
        </select>
      </div>
      {current && <PreviewButton clientId={current.id} clientName={current.name} label="Mostra l’anteprima" />}
    </div>
  );
}

// ——— Scelta dei clienti ———

function CandidateStatus({ candidate }: { candidate: PaymentReminderCandidate }) {
  if (candidate.notRemindableReason === 'NO_ADDRESS') {
    return (
      <span className="ui-cell-stack">
        <Pill tone="danger">Senza indirizzo</Pill>
        <span className="em-pick-detail">
          Né il cliente né il referente principale hanno un indirizzo:{' '}
          <Link href={`/clienti/${encodeURIComponent(candidate.clientId)}`}>aggiungilo dalla scheda</Link>.
        </span>
      </span>
    );
  }
  if (candidate.notRemindableReason === 'PENDING_REMINDER' && candidate.pendingReminder) {
    return (
      <span className="ui-cell-stack">
        <Pill tone="warning">Sollecito già in attesa</Pill>
        <span className="em-pick-detail">
          Preparato il {formatDateTime(candidate.pendingReminder.createdAt)}:{' '}
          {isUuid(candidate.pendingReminder.approvalId) ? (
            <Link href={`/approvazioni/${encodeURIComponent(candidate.pendingReminder.approvalId)}`}>decidi nella richiesta</Link>
          ) : (
            'decidi nella richiesta'
          )}
          .
        </span>
      </span>
    );
  }
  return (
    <span className="ui-cell-stack">
      <Pill tone={candidate.sentRecently ? 'orange' : 'success'}>{candidate.sentRecently ? 'Sollecitato di recente' : 'Sollecitabile'}</Pill>
      {candidate.lastSentReminder && (
        <span className="em-pick-detail">
          Ultimo sollecito inviato il {formatDateTime(candidate.lastSentReminder.sentAt)}
          {candidate.sentRecently ? ': puoi sceglierlo lo stesso.' : '.'}{' '}
          <Link href={`/posta/inviate/${encodeURIComponent(candidate.lastSentReminder.id)}`}>Apri</Link>
        </span>
      )}
    </span>
  );
}

/**
 * Elenco dei clienti con rate scadute e scelta esplicita: caselle vuote all'apertura, «seleziona tutti i
 * sollecitabili» solo se gli incassi risultano registrati, conferma che elenca i clienti scelti e ricorda che per
 * ciascuno nasce una richiesta di consenso e che niente parte finché non approvi.
 */
export function ReminderPicker({
  candidates,
  selectable,
  allowSelectAll,
  dataWarning = null,
  matchesIncomplete = false,
}: {
  candidates: readonly PaymentReminderCandidate[];
  /** Falso se il modello non è confermato: nessuna scelta possibile. */
  selectable: boolean;
  /** Falso quando l'avviso sugli incassi non registrati è attivo. */
  allowSelectAll: boolean;
  /** Fatture lette da tempo: la conferma ricorda che qualcuno può aver già pagato. */
  dataWarning?: string | null;
  /** La ricerca delle entrate possibili si è fermata al tetto. */
  matchesIncomplete?: boolean;
}) {
  const names = Object.fromEntries(candidates.map((candidate) => [candidate.clientId, candidate.clientName]));
  return (
    <ActionForm
      action={prepareReminders.bind(null, names)}
      spec="paymentReminderPrepare"
      label="Prepara i solleciti scelti"
      confirm={(data) => {
        const ids = data.getAll('clientIds').map(String);
        const chosen = ids.map((id) => names[id] ?? 'Cliente');
        const warnings = [dataWarning, reminderBankWarning(candidates.filter((candidate) => ids.includes(candidate.clientId)))].filter((text) => text !== null);
        return {
          title: chosen.length === 1 ? 'Prepari il sollecito?' : `Prepari ${chosen.length} solleciti?`,
          message: `Clienti scelti: ${chosen.join('; ')}. Per ciascuno nasce una richiesta di consenso con il testo esatto del modello in uso; niente parte finché non approvi, una richiesta alla volta.${warnings.map((text) => ` ${text}`).join('')}`,
          confirmLabel: chosen.length === 1 ? 'Prepara il sollecito' : 'Prepara i solleciti',
        };
      }}
    >
      <PickerBody candidates={candidates} selectable={selectable} allowSelectAll={allowSelectAll} />
      {matchesIncomplete && <p className="card-note">{POSSIBLE_PAYMENTS_INCOMPLETE}</p>}
    </ActionForm>
  );
}

/** Corpo del modulo: le caselle (vuote all'apertura e di nuovo vuote dopo una preparazione riuscita). */
function PickerBody({ candidates, selectable, allowSelectAll }: { candidates: readonly PaymentReminderCandidate[]; selectable: boolean; allowSelectAll: boolean }) {
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const result = useFormResult();
  const remindable = candidates.filter((candidate) => candidate.remindable);

  // Dopo una preparazione riuscita la scelta riparte da zero: gli stati nuovi arrivano dall'API con la pagina.
  useEffect(() => {
    if (result.status === 'success') setChecked(new Set());
  }, [result]);

  function toggle(id: string, on: boolean) {
    setChecked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <>
      <fieldset className="ui-fieldset">
        <legend className="ui-legend">Clienti con rate scadute</legend>
        <FieldMessage name="clientIds" />
        {allowSelectAll && remindable.length > 1 && selectable && (
          <div className="ui-button-row">
            <button type="button" className="ui-button ui-button-ghost ui-button-sm" onClick={() => setChecked(new Set(remindable.map((c) => c.clientId)))}>
              Seleziona tutti i sollecitabili
            </button>
            {checked.size > 0 && (
              <button type="button" className="ui-button ui-button-ghost ui-button-sm" onClick={() => setChecked(new Set())}>
                Togli la scelta
              </button>
            )}
          </div>
        )}
        <ul className="em-pick">
          {candidates.map((candidate) => {
            const id = `sollecito-${candidate.clientId}`;
            const possible = possiblePaymentsText(candidate);
            const on = checked.has(candidate.clientId) && candidate.remindable;
            return (
              <li key={candidate.clientId} className={cx('em-pick-row', 'em-pick-candidate', !candidate.remindable && 'em-pick-off')} data-checked={on}>
                <input
                  id={id}
                  type="checkbox"
                  name="clientIds"
                  value={candidate.clientId}
                  checked={on}
                  disabled={!candidate.remindable || !selectable}
                  onChange={(event) => toggle(candidate.clientId, event.currentTarget.checked)}
                />
                <span className="em-pick-text">
                  <label htmlFor={id} className="em-pick-title mail-text">
                    {candidate.clientName}
                  </label>
                  <span className="em-pick-detail">
                    {formatAmount(candidate.overdueTotal, candidate.currency)} scaduti · {countLabel(candidate.invoiceCount, 'fattura', 'fatture')},{' '}
                    {countLabel(candidate.installmentCount, 'rata', 'rate')} · rata più vecchia del {formatDate(candidate.oldestDueDate)} ·{' '}
                    {countLabel(candidate.maxDaysOverdue, 'giorno', 'giorni')} di ritardo al massimo
                  </span>
                  <span className="em-pick-detail mail-text">
                    {candidate.recipient
                      ? `Andrebbe a ${candidate.recipient.address} (${RECIPIENT_SOURCE[candidate.recipient.source]})`
                      : 'Nessun indirizzo a cui mandarlo'}
                  </span>
                  <span className="em-pick-detail">
                    {reminderCoverageText(candidate.bankCoverage)}
                    {possible !== null && (
                      <>
                        {' '}
                        <strong>{possible}</strong> <Link href={MATCHES_HREF}>Apri la riconciliazione</Link>
                      </>
                    )}
                  </span>
                  <CandidateStatus candidate={candidate} />
                </span>
                <span className="em-pick-actions">
                  <PreviewButton clientId={candidate.clientId} clientName={candidate.clientName} />
                  <Link href={`/clienti/${encodeURIComponent(candidate.clientId)}`} className="ui-row-link em-pick-detail">
                    Scheda del cliente
                  </Link>
                </span>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <p className="em-warning" role="note">
        Niente parte adesso: per ogni cliente scelto nasce una richiesta di consenso con il testo esatto. Ogni sollecito parte solo dopo che
        l&apos;hai approvato.
      </p>
      {selectable && (
        <FormActions>
          <SubmitButton pendingLabel="Preparazione…">
            {checked.size === 0 ? 'Prepara i solleciti scelti' : `Prepara i solleciti scelti (${checked.size})`}
          </SubmitButton>
        </FormActions>
      )}
    </>
  );
}
