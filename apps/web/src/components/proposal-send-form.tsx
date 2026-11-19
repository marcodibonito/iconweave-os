'use client';

// Modulo «Prepara l'invio» di una versione dell'offerta: si sceglie solo a chi inviarla, tra gli indirizzi della
// trattativa dati dall'API (cliente, suoi referenti, lead); oggetto e testo sono quelli dell'anteprima e li compone
// l'API. Conferma con il destinatario e la versione, avviso fisso che non parte nulla; rifiuto del Governor in cima.
import type { OutboundRecipientOption } from '@iconweave/contracts';
import type { FormState } from '../lib/form-state';
import { createProposalEmail } from '../app/crm/trattative/proposal-send-actions';
import { COUNTERPARTY_KIND, parseRecipientValue, PROPOSAL_SEND_NOTE, recipientValue } from '../lib/outbound-email-labels';
import { ActionForm, FieldMessage, FormActions, SubmitButton } from './form';
import { DeniedHelp } from './outbound-email-form';
import { Pill } from './ui';

export function ProposalSendForm({
  opportunityId,
  proposalId,
  version,
  options,
  operationType,
  resource,
  action,
}: {
  opportunityId: string;
  proposalId: string;
  version: number;
  options: readonly OutboundRecipientOption[];
  operationType: string;
  resource: string;
  /** Solo per l'anteprima dello stile: un'azione dimostrativa al posto di quella vera. */
  action?: (form: FormData) => Promise<FormState>;
}) {
  // Con un solo indirizzo la scelta è già fatta; con più indirizzi la fai tu.
  const preset = options.length === 1 ? recipientValue(options[0] as OutboundRecipientOption) : null;
  return (
    <ActionForm
      action={action ?? createProposalEmail.bind(null, opportunityId)}
      spec="proposalEmailCreate"
      label={`Prepara l'invio della versione ${version}`}
      confirm={(data) => {
        const to = parseRecipientValue(String(data.get('recipient') ?? ''))?.to ?? '';
        return {
          title: `Offerta v${version}: prepara l’invio`,
          message: `Nasce una richiesta di consenso per inviare a ${to} l’oggetto e il testo dell’anteprima, esattamente come sono. La versione passa «In approvazione» e non si modifica più; parte solo se approvi. Se rifiuti o il consenso scade, torna in bozza.`,
          confirmLabel: 'Prepara per il consenso',
        };
      }}
    >
      <DeniedHelp operationType={operationType} resource={resource} keeps={false} />
      <input type="hidden" name="proposalId" value={proposalId} />
      <fieldset className="ui-fieldset">
        <legend className="ui-legend">A chi inviarla</legend>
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
      <p className="em-warning" role="note">
        {PROPOSAL_SEND_NOTE}
      </p>
      <FormActions>
        <SubmitButton pendingLabel="Preparazione…">Prepara per il consenso</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
