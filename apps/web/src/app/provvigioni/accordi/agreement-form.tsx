'use client';

// Modulo dell'accordo provvigionale: i campi cambiano secondo l'ambito (contratto, abbonamento venduto, fatture del
// cliente) e la misura (percentuale sull'imponibile oppure importo fisso). Il valore del contratto come momento di
// maturazione vale solo con l'ambito contratto. Le regole sono quelle di @iconweave/contracts; decide l'API.
import {
  COMMISSION_BASES,
  COMMISSION_SCOPES,
  type CommissionAgreementResponse,
  type CommissionBase,
  type CommissionScope,
  scopeField,
} from '@iconweave/contracts';
import { useState } from 'react';
import {
  ActionForm,
  FieldGroup,
  FieldMessage,
  FormActions,
  type Option,
  SelectField,
  type ServerFormAction,
  SubmitButton,
  TextField,
} from '../../../components/form';
import { amountInputOf } from '../../../lib/commission-forms';
import { COMMISSION_BASE, COMMISSION_SCOPE } from '../../../lib/commission-labels';

export interface ChoiceList {
  options: readonly Option[];
  /** Suggerimento sotto l'elenco (vuoto, incompleto, non raggiungibile). */
  hint: string;
}

export function AgreementForm({
  action,
  spec,
  agents,
  objects,
  agreement,
  defaultAgentId,
  submitLabel,
  cancelHref,
}: {
  action: ServerFormAction;
  spec: 'commissionAgreementCreate' | 'commissionAgreementUpdate';
  agents: ChoiceList;
  objects: Record<CommissionScope, ChoiceList>;
  agreement?: CommissionAgreementResponse;
  defaultAgentId?: string;
  submitLabel: string;
  cancelHref: string;
}) {
  const [scope, setScope] = useState<CommissionScope>(agreement?.scope ?? 'contract');
  const [base, setBase] = useState<CommissionBase>(agreement?.base ?? 'invoiced');
  const [measure, setMeasure] = useState<'percent' | 'fixed'>(agreement?.fixedAmount ? 'fixed' : 'percent');
  const objectField = scopeField(scope);
  const objectValue = agreement ? agreement[objectField] : undefined;
  const bases = COMMISSION_BASES.filter((value) => value !== 'contract_value' || scope === 'contract');

  function chooseScope(next: CommissionScope) {
    setScope(next);
    // il valore del contratto vale solo con l'ambito contratto
    if (next !== 'contract' && base === 'contract_value') setBase('invoiced');
  }

  return (
    <ActionForm action={action} spec={spec} label={submitLabel}>
      <p className="ui-form-note">
        I campi con * sono obbligatori. Senza accordo non matura nulla; con l&apos;accordo, il maturato lo calcola il sistema dai
        fatti (firma, fatture, incassi), mai a mano.
      </p>
      <FieldGroup legend="Agente">
        <SelectField
          name="supplierId"
          label="Agente di vendita"
          required
          wide
          placeholder="Scegli l'agente"
          defaultValue={agreement?.supplierId ?? defaultAgentId}
          options={agents.options}
          hint={agents.hint}
        />
      </FieldGroup>

      <fieldset className="ui-fieldset">
        <legend className="ui-legend">Ambito</legend>
        <div className="ui-choice-row">
          {COMMISSION_SCOPES.map((value) => (
            <label key={value} className="ui-choice">
              <input type="radio" name="scope" value={value} checked={scope === value} onChange={() => chooseScope(value)} />
              <span>{COMMISSION_SCOPE[value].label}</span>
            </label>
          ))}
        </div>
        <FieldMessage name="scope" />
        <p className="ui-hint">{COMMISSION_SCOPE[scope].hint}</p>
        <div className="ui-form-grid">
          <SelectField
            key={objectField}
            name={objectField}
            label={COMMISSION_SCOPE[scope].object}
            required
            wide
            placeholder={scope === 'client_invoices' ? 'Scegli il cliente' : scope === 'contract' ? 'Scegli il contratto' : "Scegli l'abbonamento"}
            defaultValue={objectValue}
            options={objects[scope].options}
            hint={objects[scope].hint}
          />
        </div>
      </fieldset>

      <fieldset className="ui-fieldset">
        <legend className="ui-legend">Quando matura</legend>
        <div className="ui-choice-row">
          {bases.map((value) => (
            <label key={value} className="ui-choice">
              <input type="radio" name="base" value={value} checked={base === value} onChange={() => setBase(value)} />
              <span>{COMMISSION_BASE[value].label}</span>
            </label>
          ))}
        </div>
        <FieldMessage name="base" />
        <p className="ui-hint">{COMMISSION_BASE[base].rule}</p>
      </fieldset>

      <fieldset className="ui-fieldset">
        <legend className="ui-legend">Misura</legend>
        <div className="ui-choice-row">
          <label className="ui-choice">
            <input type="radio" name="measure" value="percent" checked={measure === 'percent'} onChange={() => setMeasure('percent')} />
            <span>Percentuale</span>
          </label>
          <label className="ui-choice">
            <input type="radio" name="measure" value="fixed" checked={measure === 'fixed'} onChange={() => setMeasure('fixed')} />
            <span>Importo fisso</span>
          </label>
        </div>
        <div className="ui-form-grid">
          {measure === 'percent' ? (
            <TextField
              key="ratePercent"
              name="ratePercent"
              label="Percentuale"
              required
              inputMode="decimal"
              defaultValue={agreement?.ratePercent ? agreement.ratePercent.replace('.', ',') : ''}
              hint={base === 'contract_value' ? 'Sul valore del contratto, per esempio 5 o 7,5.' : "Sull'imponibile, mai sull'IVA: per esempio 10 o 12,5."}
            />
          ) : (
            <TextField
              key="fixedAmount"
              name="fixedAmount"
              label="Importo fisso"
              required
              inputMode="decimal"
              defaultValue={agreement?.fixedAmount ? amountInputOf(agreement.fixedAmount) : ''}
              hint={
                base === 'contract_value'
                  ? 'Una volta per il contratto, per esempio 500,00.'
                  : base === 'collected'
                    ? 'Per fattura, ripartito sulle rate incassate.'
                    : 'Per ogni fattura, per esempio 150,00.'
              }
            />
          )}
          <TextField name="currency" label="Valuta" defaultValue={agreement?.currency ?? 'EUR'} hint="Codice di 3 lettere: matura solo sui documenti in questa valuta." maxLength={3} />
        </div>
      </fieldset>

      <FieldGroup legend="Validità">
        <TextField name="validFrom" label="Dal" type="date" required defaultValue={agreement?.validFrom} hint="Matura sui fatti da questa data." />
        <TextField name="validTo" label="Al" type="date" defaultValue={agreement?.validTo} hint="Vuoto: senza scadenza." />
      </FieldGroup>

      <FormActions>
        <SubmitButton>{submitLabel}</SubmitButton>
        <a className="ui-button ui-button-secondary" href={cancelHref}>
          Annulla
        </a>
      </FormActions>
    </ActionForm>
  );
}
