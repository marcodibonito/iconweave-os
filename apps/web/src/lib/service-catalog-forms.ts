// Moduli del listino dei servizi: come si leggono i campi e con quale schema dei contratti si controllano. Le regole
// sono solo quelle di @iconweave/contracts; l'autorità resta l'API (codice doppio ⇒ 409 su `code`, voce già usata in
// un'offerta ⇒ 409 `SERVICE_ITEM_IN_USE` sul campo bloccato; tipo o aliquota mancanti alla creazione ⇒ 422 su `kind` o
// `vatRate`, chiesti anche qui prima di inviare; natura con l'aliquota 0 ⇒ 422 su `vatNature`). Provato in service-catalog-forms.test.ts.
import {
  type ServiceCatalogCreateInput,
  serviceCatalogCreateSchema,
  type ServiceCatalogUpdateInput,
  serviceCatalogUpdateSchema,
} from '@iconweave/contracts';
import { type ContractSchema, type FormSpec, text } from './crm-forms';
import { SERVICE_KIND_REQUIRED_MESSAGE } from './service-catalog-labels';
import { VAT_RATE_REQUIRED_MESSAGE } from './vat-labels';
import { normalizeAmountInput } from './format';

export const SERVICE_ITEM_FIELDS = ['code', 'description', 'unitAmount', 'currency', 'unit', 'kind', 'vatRate', 'vatNature', 'notes'] as const;

/** Tipo scelto nel modulo; vuoto ⇒ assente (nessun valore predefinito silenzioso). */
function kindOf(form: FormData): ServiceCatalogCreateInput['kind'] {
  const value = text(form, 'kind');
  return value === '' ? undefined : (value as ServiceCatalogCreateInput['kind']);
}

/** Aliquota scelta nel modulo; vuota ⇒ assente. */
function vatRateOf(form: FormData): ServiceCatalogCreateInput['vatRate'] {
  const value = text(form, 'vatRate');
  return value === '' ? undefined : (value as ServiceCatalogCreateInput['vatRate']);
}

/** Natura: solo con l'aliquota 0 (il campo compare solo lì); altrimenti null, così l'API la toglie. */
function vatNatureOf(form: FormData, rate: string | undefined): string | null {
  return rate === '0' ? text(form, 'vatNature') : null;
}

/**
 * Lo schema dei contratti lascia il tipo facoltativo alla creazione perché l'API risponda 422 sul campo; il modulo lo
 * chiede subito, con lo stesso messaggio in parole, prima di inviare.
 */
const createSchemaWithKind: ContractSchema = {
  safeParse(value: unknown) {
    const parsed = serviceCatalogCreateSchema.safeParse(value);
    const record = value as { kind?: unknown; vatRate?: unknown } | null;
    const extra = [
      ...(record?.kind === undefined ? [{ path: ['kind'], message: SERVICE_KIND_REQUIRED_MESSAGE }] : []),
      ...(record?.vatRate === undefined ? [{ path: ['vatRate'], message: VAT_RATE_REQUIRED_MESSAGE }] : []),
    ];
    if (extra.length === 0) return parsed.success ? { success: true } : { success: false, error: { issues: parsed.error.issues } };
    return { success: false, error: { issues: [...(parsed.success ? [] : parsed.error.issues), ...extra] } };
  },
};

export const serviceItemCreateSpec: FormSpec<ServiceCatalogCreateInput> = {
  fields: SERVICE_ITEM_FIELDS,
  schema: createSchemaWithKind,
  read: (form) => ({
    code: text(form, 'code'),
    description: text(form, 'description'),
    unitAmount: normalizeAmountInput(text(form, 'unitAmount')),
    currency: text(form, 'currency'),
    unit: text(form, 'unit') as ServiceCatalogCreateInput['unit'],
    kind: kindOf(form),
    vatRate: vatRateOf(form),
    vatNature: vatNatureOf(form, vatRateOf(form)),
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
      // Il tipo si cambia anche su una voce usata; vuoto (voce ancora da indicare lasciata così) ⇒ non si manda.
      ...(kindOf(form) === undefined ? {} : { kind: kindOf(form) }),
      // L'aliquota si cambia anche su una voce usata; vuota (voce ancora senza aliquota lasciata così) ⇒ non si manda.
      ...(vatRateOf(form) === undefined ? {} : { vatRate: vatRateOf(form), vatNature: vatNatureOf(form, vatRateOf(form)) }),
      notes: text(form, 'notes'),
    };
  },
};

export const SERVICE_CATALOG_FORM_SPECS = {
  serviceItemCreate: serviceItemCreateSpec,
  serviceItemUpdate: serviceItemUpdateSpec,
} as const;
