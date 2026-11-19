'use client';

// Modulo «Scrivi una email»: destinatario scelto tra gli indirizzi del record (nessun campo libero), oggetto e testo
// semplice con il conteggio dei caratteri, avviso fisso che inviare il modulo non spedisce. Gli errori dell'API vanno
// accanto al campo; un rifiuto del Governor in cima, con il rimando giusto, senza perdere ciò che è stato scritto.
import type { OutboundRecipientOption } from '@iconweave/contracts';
import Link from 'next/link';
import { createOutboundEmail } from '../app/posta/invio-actions';
import { BODY_COUNTER, SUBJECT_COUNTER } from '../lib/outbound-email-forms';
import { COUNTERPARTY_KIND, deniedKind, recipientValue } from '../lib/outbound-email-labels';
import { ActionForm, FieldMessage, FormActions, SubmitButton, TextAreaField, TextField, useFormResult } from './form';
import { Pill } from './ui';

/** Rimando accanto a un rifiuto del Governor: permesso da concedere, arresto di emergenza, altro. */
export function DeniedHelp({ operationType, resource, keeps = true }: { operationType: string; resource: string; keeps?: boolean }) {
  const state = useFormResult();
  if (state.status !== 'error' || state.errorCode !== 'OUTBOUND_EMAIL_DENIED') return null;
  const kind = deniedKind(state.ruleCode);
  return (
    <div className="em-denied" role="note">
      {kind === 'capability' && (
        <p>
          Nessuna email preparata: l&apos;agente commerciale <strong>cmo</strong> non ha il permesso d&apos;invio. Concedilo (o riattivalo, se è sospeso) in{' '}
          <Link href="/impostazioni/agenti">Impostazioni · Agenti e permessi</Link>: operazione <code className="gov-code">{operationType}</code>, livello
          L2, risorsa <code className="gov-code">{resource}</code>. Poi invia di nuovo questo modulo{keeps ? ': il testo è rimasto qui' : ''}.
        </p>
      )}
      {kind === 'emergency-stop' && (
        <p>
          Nessuna email preparata: l&apos;arresto di emergenza è attivo e il Governor nega tutto. Lo stato è in{' '}
          <Link href="/impostazioni">Impostazioni</Link>; quando lo togli, invia di nuovo questo modulo{keeps ? ': il testo è rimasto qui' : ''}.
        </p>
      )}
      {kind === 'other' && (
        <p>
          Nessuna email preparata: il Governor ha negato la richiesta{state.ruleCode ? ` (regola ${state.ruleCode})` : ''}. Le regole in parole sono
          nell&apos;<Link href="/impostazioni/audit">audit</Link>.{keeps ? ' Il testo è rimasto qui.' : ''}
        </p>
      )}
    </div>
  );
}

export function OutboundEmailForm({
  options,
  operationType,
  resource,
  draft = null,
}: {
  options: readonly OutboundRecipientOption[];
  operationType: string;
  resource: string;
  /** Bozza da precompilare (per esempio quella della qualificazione del CMO): oggetto e testo restano modificabili. */
  draft?: { subject: string; body: string } | null;
}) {
  // Con un solo indirizzo la scelta è già fatta; con più indirizzi la fai tu.
  const preset = options.length === 1 ? recipientValue(options[0] as OutboundRecipientOption) : null;
  return (
    <ActionForm action={createOutboundEmail} spec="outboundEmailCreate" label="Scrivi una email">
      <DeniedHelp operationType={operationType} resource={resource} />
      <fieldset className="ui-fieldset">
        <legend className="ui-legend">A chi scrivi</legend>
        <FieldMessage name="recipient" />
        <ul className="em-pick">
          {options.map((option) => {
            const value = recipientValue(option);
            const id = `destinatario-${option.counterpartyKind}-${option.counterpartyId}`;
            return (
              <li key={value} className="em-pick-row">
                <input id={id} type="radio" name="recipient" value={value} defaultChecked={preset === value} />
                <label htmlFor={id} className="em-pick-text">
                  <span className="em-pick-title mail-text">
                    {option.label} {option.isPrimaryContact && <Pill tone="accent">Referente principale</Pill>}
                  </span>
                  <span className="em-pick-detail mail-text">
                    {COUNTERPARTY_KIND[option.counterpartyKind]} · {option.address}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
      <div className="ui-form-grid">
        <TextField
          name="subject"
          label="Oggetto"
          required
          wide
          counter={SUBJECT_COUNTER}
          hint="Una sola riga."
          autoComplete="off"
          defaultValue={draft?.subject ?? null}
        />
        <TextAreaField
          name="body"
          label="Testo"
          required
          rows={12}
          counter={BODY_COUNTER}
          defaultValue={draft?.body ?? null}
          hint="Testo semplice: parte esattamente come lo scrivi, senza formattazione né allegati. Gli indirizzi web restano testo."
        />
      </div>
      <p className="em-warning" role="note">
        La email non parte adesso: diventa una richiesta di consenso con questo testo esatto. Parte solo dopo che l&apos;hai approvata.
      </p>
      <FormActions>
        <SubmitButton pendingLabel="Preparazione…">Prepara per il consenso</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
