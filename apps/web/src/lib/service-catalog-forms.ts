// Moduli del listino dei servizi: come si leggono i campi e con quale schema dei contratti si controllano. Le regole
// sono solo quelle di @iconweave/contracts; l'autorità resta l'API (codice doppio ⇒ 409 su `code`, voce già usata in
// un'offerta ⇒ 409 `SERVICE_ITEM_IN_USE` sul campo bloccato). Provato in service-catalog-forms.test.ts.
import {
  type ServiceCatalogCreateInput,
  serviceCatalogCreateSchema,
  type ServiceCatalogUpdateInput,
  serviceCatalogUpdateSchema,
} from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';
import { normalizeAmountInput } from './format';

export const SERVICE_ITEM_FIELDS = ['code', 'description', 'unitAmount', 'currency', 'unit', 'notes'] as const;

export const serviceItemCreateSpec: FormSpec<ServiceCatalogCreateInput> = {
  fields: SERVICE_ITEM_FIELDS,
  schema: serviceCatalogCreateSchema,
  read: (form) => ({
    code: text(form, 'code'),
    description: text(form, 'description'),
    unitAmount: normalizeAmountInput(text(form, 'unitAmount')),
    currency: text(form, 'currency'),
    unit: text(form, 'unit') as ServiceCatalogCreateInput['unit'],
    notes: text(form, 'notes'),
  }),
};

/**
 * Modifica. I campi bloccati di una voce già usata non compaiono nel modulo (la pagina li mostra in sola lettura): non
 * si mandano. Mandarli uguali non sarebbe un cambio, ma così non si prova nemmeno.
 */
export const serviceItemUpdateSpec: FormSpec<ServiceCatalogUpdateInput> = {
  fields: SERVICE_ITEM_FIELDS,
  schema: serviceCatalogUpdateSchema,
  read: (form) => {
    const locked = text(form, 'locked') === 'true';
    return {
      ...(locked
        ? {}
        : {
            code: text(form, 'code'),
            unitAmount: normalizeAmountInput(text(form, 'unitAmount')),
            currency: text(form, 'currency'),
            unit: text(form, 'unit') as ServiceCatalogUpdateInput['unit'],
          }),
      description: text(form, 'description'),
      notes: text(form, 'notes'),
    };
  },
};

export const SERVICE_CATALOG_FORM_SPECS = {
  serviceItemCreate: serviceItemCreateSpec,
  serviceItemUpdate: serviceItemUpdateSpec,
} as const;
