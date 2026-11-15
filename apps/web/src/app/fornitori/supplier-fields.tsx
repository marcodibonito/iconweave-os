// Campi del fornitore, comuni a inserimento e modifica. Il tipo si sceglie all'inserimento e si cambia in modifica:
// la regola del cambio (da agente a fornitore solo se non gli resta nulla da agente) la decide l'API.
import type { SupplierResponse } from '@iconweave/contracts';
import { FieldGroup, SelectField, TextField } from '../../components/form';
import { SUPPLIER_KIND, SUPPLIER_STATUS } from '../../lib/crm-labels';
import { SUPPLIER_KIND_HINT } from '../../lib/supplier-kind';
import { SupplierKindBlockerLinks } from './supplier-kind';

export function SupplierFields({ supplier, defaultKind }: { supplier?: SupplierResponse; defaultKind?: 'supplier' | 'sales_agent' }) {
  return (
    <>
      <FieldGroup legend="Anagrafica">
        <TextField name="name" label="Ragione sociale o nome" required wide defaultValue={supplier?.name} maxLength={200} />
        <SelectField
          name="kind"
          label="Tipo"
          required
          defaultValue={supplier?.kind ?? defaultKind ?? 'supplier'}
          hint={SUPPLIER_KIND_HINT}
          options={(['supplier', 'sales_agent'] as const).map((kind) => ({ value: kind, label: SUPPLIER_KIND[kind].label }))}
          extra={supplier ? <SupplierKindBlockerLinks supplierId={supplier.id} /> : undefined}
        />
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
