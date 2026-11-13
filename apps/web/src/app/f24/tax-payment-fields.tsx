// Campi dell'F24, comuni a inserimento e modifica.
import type { TaxPaymentResponse } from '@iconweave/contracts';
import { FieldGroup, TextAreaField, TextField } from '../../components/form';

export function TaxPaymentFields({ taxPayment, defaultYear }: { taxPayment?: TaxPaymentResponse; defaultYear: string }) {
  return (
    <>
      <FieldGroup legend="Modello">
        <TextField name="title" label="Titolo" required wide defaultValue={taxPayment?.title} maxLength={200} hint="Per esempio: IVA di ottobre, acconto IRES." />
        <TextField
          name="referenceYear"
          label="Anno di riferimento"
          required
          inputMode="numeric"
          defaultValue={taxPayment ? String(taxPayment.referenceYear) : defaultYear}
          maxLength={4}
        />
        <TextField name="referencePeriod" label="Periodo di riferimento" defaultValue={taxPayment?.referencePeriod} maxLength={50} hint="Per esempio: ottobre, 3° trimestre." />
        <TextField name="dueOn" label="Scadenza del versamento" type="date" required defaultValue={taxPayment?.dueOn} />
        <TextField name="documentRef" label="Riferimento del modello" defaultValue={taxPayment?.documentRef} maxLength={500} hint="Percorso o indirizzo del PDF ricevuto." />
      </FieldGroup>
      <FieldGroup legend="Importo comunicato dal commercialista">
        <TextField
          name="amount"
          label="Importo da versare"
          required
          inputMode="decimal"
          defaultValue={taxPayment?.amount.replace('.', ',')}
          hint="Copialo dal modello: il sistema non calcola imposte."
        />
        <TextField name="currency" label="Valuta" defaultValue={taxPayment?.currency ?? 'EUR'} hint="Codice di 3 lettere." maxLength={3} />
        <TextAreaField name="note" label="Note" defaultValue={taxPayment?.note} rows={3} maxLength={2000} />
      </FieldGroup>
    </>
  );
}
