// Campi della concessione di un permesso. L3 non compare né tra le operazioni né tra i livelli.
import { GRANTABLE_LEVELS } from '@iconweave/contracts';
import { SelectField, TextAreaField, TextField } from '../../../components/form';
import { GRANTABLE_OPERATIONS, LEVEL, levelText } from '../../../lib/governance-labels';

const OPERATION_OPTIONS = GRANTABLE_OPERATIONS.map((operation) => ({
  value: operation.type,
  label: `${operation.label} · ${operation.provider} (di base ${operation.baseLevel})`,
}));

const LEVEL_OPTIONS = GRANTABLE_LEVELS.map((level) => ({ value: level, label: `${levelText(level)}: ${LEVEL[level].text}` }));

export function GrantFields() {
  return (
    <div className="ui-form-grid">
      <SelectField
        name="operationType"
        label="Operazione"
        required
        wide
        options={OPERATION_OPTIONS}
        placeholder="Scegli l'operazione"
        hint="Le operazioni L3 (pagamenti, emissione verso SDI) sono riservate al proprietario e non si concedono."
      />
      <SelectField
        name="maxLevel"
        label="Livello massimo"
        required
        wide
        options={LEVEL_OPTIONS}
        placeholder="Scegli il livello"
        hint="Non sotto il livello di base dell'operazione. Un'azione oltre questo livello è negata; una L2 aspetta comunque il consenso."
      />
      <TextAreaField
        name="resources"
        label="Risorse ammesse"
        rows={2}
        maxLength={10000}
        hint="Una per riga: per esempio l'identificativo dell'azienda su Fatture in Cloud, la casella o il calendario; per le notifiche Telegram telegram:proprietario. Vuoto: tutte."
      />
      <TextAreaField
        name="recipients"
        label="Destinatari ammessi"
        rows={2}
        maxLength={10000}
        hint="Indirizzi (nome@dominio) o domini interi (@dominio), uno per riga. Vuoto: tutti. Vale solo per le operazioni con destinatari."
      />
      <TextField
        name="maxCost"
        label="Tetto di costo per azione (€)"
        required
        inputMode="decimal"
        defaultValue="0,00"
        maxLength={16}
        hint="Costo massimo dichiarato per una singola azione. 0,00: solo azioni senza costo."
      />
      <TextField name="expiresAt" label="Scadenza" type="datetime-local" hint="Vuoto: senza scadenza. Ora italiana." />
      <TextAreaField name="reason" label="Motivazione" required rows={2} maxLength={1000} />
      <TextAreaField
        name="evidence"
        label="Evidenze"
        required
        rows={3}
        maxLength={4000}
        hint="Concedere allenta la policy: indica su cosa ti basi (prova fatta, verbale, documento)."
      />
    </div>
  );
}
