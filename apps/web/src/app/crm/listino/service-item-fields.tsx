// Campi di una voce del listino, nel modulo di inserimento e in quello di modifica. Con la voce già usata in un'offerta
// codice, importo, valuta e unità non sono campi: la pagina li mostra in sola lettura (`locked`). Il tipo (prodotto o
// lavoro) è sempre un campo: obbligatorio per una voce nuova, senza scelta predefinita; si cambia anche su una voce usata.
// Così l'aliquota IVA (migrazione 0035), con la natura dell'operazione solo per l'aliquota 0.
import type { ServiceCatalogItemResponse } from '@iconweave/contracts';
import { SelectField, TextAreaField, TextField } from '../../../components/form';
import { VatFields } from '../../../components/vat-fields';
import { KIND_FIELD_HINT, KIND_OPTIONS, UNIT_OPTIONS } from '../../../lib/service-catalog-labels';
import { VAT_FIELD_HINT } from '../../../lib/vat-labels';

export function ServiceItemFields({ item, locked = false }: { item?: ServiceCatalogItemResponse; locked?: boolean }) {
  return (
    <div className="ui-form-grid">
      {!locked && (
        <>
          <TextField name="code" label="Codice" required defaultValue={item?.code} maxLength={40} hint="Maiuscole, cifre e trattini, per esempio WEB-ECOM." />
          <SelectField name="unit" label="Unità" required options={UNIT_OPTIONS} defaultValue={item?.unit ?? 'forfait'} />
          <TextField name="unitAmount" label="Importo unitario" required inputMode="decimal" defaultValue={item?.unitAmount.replace('.', ',')} hint="Per esempio 1.250,00, senza IVA." />
          <TextField name="currency" label="Valuta" defaultValue={item?.currency ?? 'EUR'} maxLength={3} hint="Codice di 3 lettere." />
        </>
      )}
      <SelectField
        name="kind"
        label="Tipo"
        required
        wide
        options={KIND_OPTIONS}
        defaultValue={item?.kind ?? ''}
        {...(item?.kind ? {} : { placeholder: item ? 'Da indicare: scegli prodotto o lavoro' : 'Scegli prodotto o lavoro' })}
        hint={KIND_FIELD_HINT}
      />
      <VatFields
        rate={item?.vatRate ?? null}
        nature={item?.vatNature ?? null}
        hint={VAT_FIELD_HINT}
        {...(item && item.vatRate === null ? { placeholder: 'Da indicare: scegli l’aliquota' } : {})}
      />
      <TextField name="description" label="Descrizione" required wide defaultValue={item?.description} maxLength={200} hint="Una riga: compare nelle righe delle offerte." />
      <TextAreaField name="notes" label="Note" defaultValue={item?.notes} rows={3} maxLength={1000} hint="Solo per te: non vanno nelle offerte." />
      {locked && <input type="hidden" name="locked" value="true" />}
    </div>
  );
}
