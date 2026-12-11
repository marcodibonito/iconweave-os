// Moduli della catena commerciale (puntata 82): avvio con il tetto scritto dal proprietario e il costo massimo visto
// nell'anteprima, annullamento con il motivo. Logica pura, provata in commercial-chain-labels.test.ts. I valori arrivano
// dal browser e si ricontrollano nella Server Action e nell'API (la trattativa la lega la pagina, non il modulo).
import {
  type CommercialChainCancelRequest,
  commercialChainCancelSchema,
  type CommercialChainStartInput,
  commercialChainStartSchema,
} from '@iconweave/contracts';
import { checked, type FormSpec, text } from './crm-forms';
import { countLabel } from './format';
import { eurText } from './model-budget-labels';

export const SENDS_NOTHING_NOTE =
  'Nulla parte verso il cliente: nessuna email, nessuna richiesta di consenso, la fase della trattativa non cambia. Alla fine trovi una versione in bozza, che prepari tu per il consenso.';

/** Il tetto scritto con la virgola o il simbolo dell'euro, nella forma dell'API («5,5 €» ⇒ «5.5»). */
export function normalizeChainCap(value: string): string {
  const trimmed = value.trim().replace(/\s/g, '').replace('€', '');
  return /^\d{1,5},\d{1,2}$/.test(trimmed) ? trimmed.replace(',', '.') : trimmed;
}

/** Il tetto (forma dell'API) è sotto il costo massimo (quattro decimali)? Confronto esatto in decimillesimi. */
export function chainCapBelowMax(capEur: string, maxCostEur: string): boolean {
  const units = (value: string): bigint | null => {
    const match = /^(\d+)(?:\.(\d{1,4}))?$/.exec(value);
    return match ? BigInt(match[1] ?? '0') * 10_000n + BigInt((match[2] ?? '').padEnd(4, '0')) : null;
  };
  const cap = units(capEur);
  const max = units(maxCostEur);
  return cap !== null && max !== null && cap < max;
}

/**
 * La conferma finale dell'avvio: quanti passi (le righe le prepara la pagina con `previewStepLines`), il costo massimo,
 * il tetto scritto e che nulla parte verso il cliente.
 */
export function startConfirmText(input: { stepLines: readonly string[]; maxCostEur: string; capEur: string }): { message: string; details: string[] } {
  const below = chainCapBelowMax(input.capEur, input.maxCostEur);
  const cap = /^\d{1,5}(?:\.\d{1,2})?$/.test(input.capEur) ? eurText(input.capEur) : input.capEur || 'non scritto';
  return {
    message: `Partono ${countLabel(input.stepLines.length, 'passo', 'passi')}, uno dopo l’altro. Costo massimo in tutto: ${eurText(input.maxCostEur)}; tetto della catena: ${cap}.${
      below ? ' Il tetto è sotto il costo massimo: la catena può fermarsi prima della fine.' : ''
    } ${SENDS_NOTHING_NOTE}`,
    details: [...input.stepLines],
  };
}

export const CHAIN_START_FIELDS = ['opportunityId', 'capEur', 'expectedMaxCostEur', 'acceptCapBelowMax'] as const;

export const chainStartSpec: FormSpec<CommercialChainStartInput> = {
  fields: CHAIN_START_FIELDS,
  read: (form) => ({
    opportunityId: text(form, 'opportunityId'),
    capEur: normalizeChainCap(text(form, 'capEur')),
    expectedMaxCostEur: text(form, 'expectedMaxCostEur'),
    acceptCapBelowMax: checked(form, 'acceptCapBelowMax'),
  }),
  schema: commercialChainStartSchema,
};

export const chainCancelSpec: FormSpec<CommercialChainCancelRequest> = {
  fields: ['reason'],
  read: (form) => ({ reason: text(form, 'reason') }),
  schema: commercialChainCancelSchema,
};

export const COMMERCIAL_CHAIN_FORM_SPECS = { commercialChainStart: chainStartSpec, commercialChainCancel: chainCancelSpec } as const;
