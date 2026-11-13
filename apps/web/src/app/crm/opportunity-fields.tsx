// Campi della trattativa (titolo, valore, chiusura prevista, agente), con un prefisso per la conversione del lead.
import type { OpportunityResponse } from '@iconweave/contracts';
import { SelectField, TextField } from '../../components/form';
import type { Choices } from '../../lib/lookups';

/** Importo dell'API ("1250.00") nel campo del modulo, in formato italiano ("1250,00"). */
const amountInput = (value: string | null | undefined): string => (value ? value.replace('.', ',') : '');

export function OpportunityFields({
  opportunity,
  agents,
  prefix = '',
  defaultTitle,
}: {
  opportunity?: OpportunityResponse;
  agents: Choices;
  prefix?: string;
  defaultTitle?: string;
}) {
  const name = (field: string) => `${prefix}${field}`;
  const agentHint = agents.unreachable
    ? 'Elenco degli agenti non disponibile: servizio non raggiungibile.'
    : agents.options.length === 0
      ? 'Nessun agente di vendita attivo: si aggiunge da Fornitori.'
      : agents.truncated
        ? 'Mostrati i primi 100 agenti attivi.'
        : 'Solo se la trattativa arriva da un agente di vendita.';
  return (
    <>
      <TextField name={name('title')} label="Titolo" required wide defaultValue={opportunity?.title ?? defaultTitle} hint="Che cosa si vende, per esempio: sito e manutenzione annuale." maxLength={200} />
      <TextField
        name={name('estimatedValue')}
        label="Valore stimato"
        inputMode="decimal"
        defaultValue={amountInput(opportunity?.estimatedValue)}
        hint="Per esempio 1.250,00"
      />
      <TextField name={name('currency')} label="Valuta" defaultValue={opportunity?.currency ?? 'EUR'} hint="Codice di 3 lettere." maxLength={3} />
      <TextField name={name('expectedCloseDate')} label="Chiusura prevista" type="date" defaultValue={opportunity?.expectedCloseDate} />
      <SelectField
        name={name('salesAgentId')}
        label="Agente di vendita"
        placeholder="Nessuno"
        defaultValue={opportunity?.salesAgentId}
        options={agents.options}
        hint={agentHint}
      />
    </>
  );
}
