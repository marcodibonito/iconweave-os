// Campi dell'F24, comuni a inserimento e modifica. Per una bozza arrivata per email importo e scadenza si possono
// lasciare vuoti (restano da compilare) e il nome del PDF letto dalla posta non si modifica.
import type { TaxPaymentResponse } from '@iconweave/contracts';
import { FieldGroup, TextAreaField, TextField } from '../../components/form';

export function TaxPaymentFields({ taxPayment, defaultYear }: { taxPayment?: TaxPaymentResponse; defaultYear: string }) {
  const draft = taxPayment?.status === 'draft';
  const fromEmail = taxPayment?.source === 'email';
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
        <TextField
          name="dueOn"
          label="Scadenza del versamento"
          type="date"
          required={!draft}
          defaultValue={taxPayment?.dueOn}
          hint={draft ? 'Copiala dal modello originale. Vuota: la bozza resta da compilare e non si conferma.' : undefined}
        />
        {fromEmail ? (
          <p className="ui-field ui-hint">
            Modello: il PDF allegato al messaggio ({taxPayment?.documentRef ?? 'senza nome'}). Il nome resta quello letto dalla posta.
          </p>
        ) : (
          <TextField name="documentRef" label="Riferimento del modello" defaultValue={taxPayment?.documentRef} maxLength={500} hint="Percorso o indirizzo del PDF ricevuto." />
        )}
      </FieldGroup>
      <FieldGroup legend="Importo comunicato dal commercialista">
        <TextField
          name="amount"
          label="Importo da versare"
          required={!draft}
          inputMode="decimal"
          defaultValue={taxPayment?.amount?.replace('.', ',')}
          hint={
            draft
              ? 'Copialo dal modello originale: il sistema non calcola imposte. Vuoto: la bozza resta da compilare e non si conferma.'
              : 'Copialo dal modello: il sistema non calcola imposte.'
          }
        />
        <TextField name="currency" label="Valuta" defaultValue={taxPayment?.currency ?? 'EUR'} hint="Codice di 3 lettere." maxLength={3} />
        <TextAreaField name="note" label="Note" defaultValue={taxPayment?.note} rows={3} maxLength={2000} />
      </FieldGroup>
    </>
  );
}
