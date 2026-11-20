'use client';

// Aliquota IVA e natura dell'operazione in un modulo (voce del listino, riga d'offerta scritta a mano): la natura compare
// solo con l'aliquota 0 (con le altre non si manda). Le regole vere le controllano lo schema dei contratti e l'API.
import { useState } from 'react';
import { VAT_NATURE_OPTIONS, VAT_RATE_OPTIONS } from '../lib/vat-labels';
import { SelectField } from './form';

export function VatFields({
  rateName = 'vatRate',
  natureName = 'vatNature',
  rate,
  nature,
  hint,
  rateLabel = 'Aliquota IVA',
  placeholder,
}: {
  rateName?: string;
  natureName?: string;
  rate: string | null;
  nature: string | null;
  hint?: string;
  rateLabel?: string;
  placeholder?: string;
}) {
  const [current, setCurrent] = useState(rate ?? '');
  return (
    <>
      <SelectField
        name={rateName}
        label={rateLabel}
        required
        options={VAT_RATE_OPTIONS}
        defaultValue={rate ?? ''}
        placeholder={placeholder ?? 'Scegli l’aliquota'}
        onValueChange={setCurrent}
        {...(hint ? { hint } : {})}
      />
      {current === '0' && (
        <SelectField
          name={natureName}
          label="Natura dell’operazione"
          required
          options={VAT_NATURE_OPTIONS}
          defaultValue={nature ?? ''}
          placeholder="Scegli la natura (codice N…)"
          hint="Obbligatoria con l’aliquota 0: è il codice della fattura elettronica."
        />
      )}
    </>
  );
}
