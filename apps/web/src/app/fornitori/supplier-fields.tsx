// Campi del fornitore, comuni a inserimento e modifica. Il tipo si sceglie solo all'inserimento (regola dei contratti).
import type { SupplierResponse } from '@iconweave/contracts';
import { FieldGroup, SelectField, TextField } from '../../components/form';
import { SUPPLIER_KIND, SUPPLIER_STATUS } from '../../lib/crm-labels';

export function SupplierFields({ supplier, defaultKind }: { supplier?: SupplierResponse; defaultKind?: 'supplier' | 'sales_agent' }) {
  return (
    <>
      <FieldGroup legend="Anagrafica">
        <TextField name="name" label="Ragione sociale o nome" required wide defaultValue={supplier?.name} maxLength={200} />
        {supplier ? null : (
          <SelectField
            name="kind"
            label="Tipo"
            required
            defaultValue={defaultKind ?? 'supplier'}
            hint="Un agente di vendita è una persona che procura clienti in cambio di provvigioni. Il tipo non si cambia dopo."
            options={(['supplier', 'sales_agent'] as const).map((kind) => ({ value: kind, label: SUPPLIER_KIND[kind].label }))}
          />
        )}
        <SelectField
          name="status"
          label="Stato"
          required
          defaultValue={supplier?.status ?? 'active'}
          options={(['active', 'inactive'] as const).map((status) => ({ value: status, label: SUPPLIER_STATUS[status].label }))}
        />
      </FieldGroup>
      <FieldGroup legend="Dati fiscali e contatti">
        <TextField name="vatNumber" label="Partita IVA" defaultValue={supplier?.vatNumber} hint="11 cifre; per l'estero il prefisso del paese." maxLength={20} />
        <TextField name="taxCode" label="Codice fiscale" defaultValue={supplier?.taxCode} maxLength={16} />
        <TextField name="email" label="Email" type="email" defaultValue={supplier?.email} autoComplete="email" />
        <TextField name="phone" label="Telefono" type="tel" defaultValue={supplier?.phone} autoComplete="tel" maxLength={40} />
      </FieldGroup>
    </>
  );
}
