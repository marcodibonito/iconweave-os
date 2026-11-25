// Modulo del profilo di lettura degli estratti CSV ed Excel (puntata 56): campi del modulo ⇒ profilo dei contratti, e
// ritorno (valori iniziali dal profilo salvato), con gli errori sul campo del modulo. Logica pura, provata in
// bank-profile-forms.test.ts. Il profilo lo valida lo schema dei contratti; la lettura vera la fa l'API.
import {
  BANK_ACTIVITY_COLUMNS,
  BANK_CSV_DELIMITERS,
  BANK_CSV_ENCODINGS,
  BANK_DATE_FORMATS,
  BANK_DECIMAL_SEPARATORS,
  BANK_THOUSANDS_SEPARATORS,
  type BankColumnRef,
  type BankFileFormat,
  type BankImportProfileConfig,
  bankImportProfileConfigSchema,
  BANK_PAYPAL_PRESETS,
  type BankPaypalPresetLanguage,
} from '@iconweave/contracts';

/** Campi delle colonne di base nel modulo (`col.<nome>`), nell'ordine in cui compaiono. */
export const PROFILE_BASE_COLUMN_FIELDS = ['bookingDate', 'valueDate', 'amount', 'debit', 'credit', 'description', 'counterparty', 'reference', 'details'] as const;
/** Colonne del rapporto delle attività (PayPal, puntata 56): tutte facoltative; con una di loro il file si legge riga per transazione. */
export const PROFILE_ACTIVITY_FIELDS = BANK_ACTIVITY_COLUMNS;
export const PROFILE_COLUMN_FIELDS = [...PROFILE_BASE_COLUMN_FIELDS, ...PROFILE_ACTIVITY_FIELDS] as const;
export type ProfileColumnField = (typeof PROFILE_COLUMN_FIELDS)[number];
/** Campo degli stati considerati completati: uno per riga. */
export const PROFILE_STATUSES_FIELD = 'completedStatuses';

export const PROFILE_COLUMN_LABEL: Readonly<Record<ProfileColumnField, string>> = {
  bookingDate: 'Data dell’operazione',
  valueDate: 'Data valuta',
  amount: 'Importo (col segno)',
  debit: 'Dare (uscite)',
  credit: 'Avere (entrate)',
  description: 'Causale o descrizione',
  counterparty: 'Controparte',
  reference: 'Riferimento',
  details: 'Dettagli dell’operazione',
  time: 'Ora',
  fee: 'Commissione (col segno)',
  net: 'Netto (lordo più commissione)',
  status: 'Stato',
  type: 'Tipo di transazione',
  currency: 'Valuta',
  transactionId: 'Codice della transazione',
  referenceId: 'Codice di riferimento',
  balance: 'Saldo progressivo',
};

/** Che cosa fa ogni colonna del rapporto delle attività (aiuto sotto il campo). */
export const PROFILE_ACTIVITY_HINT: Readonly<Record<(typeof PROFILE_ACTIVITY_FIELDS)[number], string>> = {
  time: 'Solo per ordinare le righe dello stesso giorno.',
  fee: 'Diventa un movimento a parte, collegato al suo (l’importo resta il lordo).',
  net: 'Se c’è, si controlla che lordo più commissione dia il netto.',
  status: 'Con lo stato si leggono solo le righe completate: le altre si saltano e si contano.',
  type: 'Si conserva come dato e aiuta a riconoscere i giroconti.',
  currency: 'Le righe in un’altra valuta si saltano e si contano; quelle convertite passano l’importo d’origine alla riga in euro.',
  transactionId: 'Evita i doppioni tra un caricamento e l’altro.',
  referenceId: 'Collega una riga alla transazione d’origine (conversioni, rimborsi).',
  balance: 'Si controlla riga per riga e dà i saldi iniziale e finale del caricamento.',
};

/** Aiuto sotto le colonne di base che ne hanno bisogno (puntata 57, prompt 4: un testo non si tronca mai). */
export const PROFILE_BASE_HINT: Readonly<Partial<Record<ProfileColumnField, string>>> = {
  reference: 'Un codice breve, al più 140 caratteri. Una causale lunga va nei dettagli dell’operazione.',
  details:
    'La causale lunga dell’estratto (ordinante, «SALDO FT 42»…), fino a 2000 caratteri, letta intera e mai accorciata. Non entra nella chiave dei doppioni: ' +
    'un file già caricato senza questa colonna si riconosce, e i suoi movimenti ricevono i dettagli una volta sola. Serve alla riconciliazione per trovare numero della fattura e nome del cliente.',
};

/** Colonne obbligatorie secondo il modo dell'importo; le altre si possono lasciare vuote. */
export const requiredColumns = (amountMode: 'single' | 'debit_credit'): ProfileColumnField[] =>
  amountMode === 'single' ? ['bookingDate', 'amount'] : ['bookingDate', 'debit', 'credit'];

export const DELIMITER_LABEL: Readonly<Record<(typeof BANK_CSV_DELIMITERS)[number], string>> = {
  ';': 'Punto e virgola ( ; )',
  ',': 'Virgola ( , )',
  '\t': 'Tabulazione',
  '|': 'Barra verticale ( | )',
};

export const ENCODING_LABEL: Readonly<Record<(typeof BANK_CSV_ENCODINGS)[number], string>> = {
  'utf-8': 'UTF-8 (la più comune)',
  'windows-1252': 'Windows-1252 (Excel per Windows)',
  'iso-8859-1': 'ISO-8859-1 (Latin-1)',
};

export const DATE_FORMAT_LABEL: Readonly<Record<(typeof BANK_DATE_FORMATS)[number], string>> = {
  'dd/mm/yyyy': '31/10/2026',
  'dd-mm-yyyy': '31-10-2026',
  'dd.mm.yyyy': '31.10.2026',
  'yyyy-mm-dd': '2026-10-31',
  'dd/mm/yy': '31/10/26',
  excel_serial: 'Numero di serie di Excel (46326)',
};

export const DECIMAL_LABEL: Readonly<Record<(typeof BANK_DECIMAL_SEPARATORS)[number], string>> = {
  ',': 'Virgola (1234,56)',
  '.': 'Punto (1234.56)',
};

export const THOUSANDS_LABEL: Readonly<Record<(typeof BANK_THOUSANDS_SEPARATORS)[number], string>> = {
  none: 'Nessuno (1234)',
  '.': 'Punto (1.234)',
  ',': 'Virgola (1,234)',
  ' ': 'Spazio (1 234)',
  "'": 'Apostrofo (1’234)',
};

/** Valori del modulo (testo, come nei campi). */
export interface ProfileFormValues {
  headerRow: string;
  skipTop: string;
  skipBottom: string;
  dateFormat: string;
  decimalSeparator: string;
  thousandsSeparator: string;
  delimiter: string;
  encoding: string;
  sheetKind: 'index' | 'name';
  sheetIndex: string;
  sheetName: string;
  columnsBy: 'header' | 'letter';
  amountMode: 'single' | 'debit_credit';
  columns: Record<ProfileColumnField, string>;
  /** Stati completati, uno per riga. */
  completedStatuses: string;
}

const emptyColumns = (): Record<ProfileColumnField, string> =>
  Object.fromEntries(PROFILE_COLUMN_FIELDS.map((name) => [name, ''])) as Record<ProfileColumnField, string>;

/** Valori di partenza: quelli del profilo salvato, altrimenti i più comuni nelle banche italiane (proposti, non salvati). */
export function profileFormValues(profile: BankImportProfileConfig | null, format: BankFileFormat): ProfileFormValues {
  if (!profile) {
    return {
      headerRow: '1',
      skipTop: '0',
      skipBottom: '0',
      dateFormat: 'dd/mm/yyyy',
      decimalSeparator: ',',
      thousandsSeparator: '.',
      delimiter: ';',
      encoding: 'utf-8',
      sheetKind: 'index',
      sheetIndex: '1',
      sheetName: '',
      columnsBy: format === 'csv' ? 'header' : 'letter',
      amountMode: 'single',
      columns: emptyColumns(),
      completedStatuses: '',
    };
  }
  const columnsBy = profile.columns.bookingDate.kind;
  const text = (ref: BankColumnRef | null): string => (ref === null ? '' : ref.kind === 'header' ? ref.header : ref.letter);
  const columns = emptyColumns();
  columns.bookingDate = text(profile.columns.bookingDate);
  columns.valueDate = text(profile.columns.valueDate);
  columns.description = text(profile.columns.description);
  columns.counterparty = text(profile.columns.counterparty);
  columns.reference = text(profile.columns.reference);
  columns.details = text(profile.columns.details ?? null);
  for (const name of PROFILE_ACTIVITY_FIELDS) columns[name] = text(profile.columns[name]);
  if (profile.columns.amount.mode === 'single') columns.amount = text(profile.columns.amount.amount);
  else {
    columns.debit = text(profile.columns.amount.debit);
    columns.credit = text(profile.columns.amount.credit);
  }
  return {
    headerRow: profile.headerRow === null ? '' : String(profile.headerRow),
    skipTop: String(profile.skipTop),
    skipBottom: String(profile.skipBottom),
    dateFormat: profile.dateFormat,
    decimalSeparator: profile.decimalSeparator,
    thousandsSeparator: profile.thousandsSeparator,
    delimiter: profile.format === 'csv' ? profile.delimiter : ';',
    encoding: profile.format === 'csv' ? profile.encoding : 'utf-8',
    sheetKind: profile.format === 'xlsx' ? profile.sheet.kind : 'index',
    sheetIndex: profile.format === 'xlsx' && profile.sheet.kind === 'index' ? String(profile.sheet.index) : '1',
    sheetName: profile.format === 'xlsx' && profile.sheet.kind === 'name' ? profile.sheet.name : '',
    columnsBy,
    amountMode: profile.columns.amount.mode,
    columns,
    completedStatuses: profile.completedStatuses.join('\n'),
  };
}

/** Profilo proposto per il rapporto delle attività di PayPal nel formato della pagina (Excel: primo foglio). */
export function paypalPresetConfig(language: BankPaypalPresetLanguage, format: BankFileFormat): BankImportProfileConfig {
  const preset = BANK_PAYPAL_PRESETS[language];
  if (format === 'csv') return preset;
  const { delimiter: _delimiter, encoding: _encoding, ...rest } = preset;
  return { ...rest, format: 'xlsx', sheet: { kind: 'index', index: 1 } };
}

/** Lingua del profilo proposto chiesta nell'indirizzo (`?proposto=paypal-it|paypal-en`); altro ⇒ nessuna. */
export function presetLanguageOf(value: string | undefined): BankPaypalPresetLanguage | null {
  if (value === 'paypal-it') return 'it';
  if (value === 'paypal-en') return 'en';
  return null;
}

/** Proposta chiesta nell'indirizzo per un conto bancario: `?proposto=intesa`. */
export const isIntesaPreset = (value: string | undefined): boolean => value === 'intesa';

/**
 * Valori comuni proposti per l'estratto di Intesa Sanpaolo in Excel o CSV (colonne «Data», «Operazione», «Dettagli»,
 * «Importo», importo col segno): mai salvati da soli. Parte dal profilo salvato del formato, se c'è, così restano riga
 * delle intestazioni, righe saltate, foglio, date e separatori; cambia solo le colonne (descrizione dall'operazione,
 * dettagli interi, niente riferimento né controparte). Senza un profilo salvato: valori di partenza comuni, da
 * controllare nell'anteprima con il file vero.
 */
export function intesaPresetConfig(format: BankFileFormat, saved: BankImportProfileConfig | null): BankImportProfileConfig {
  const columns: BankImportProfileConfig['columns'] = {
    bookingDate: { kind: 'header', header: 'Data' },
    valueDate: null,
    amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } },
    description: { kind: 'header', header: 'Operazione' },
    counterparty: null,
    reference: null,
    details: { kind: 'header', header: 'Dettagli' },
    time: null,
    fee: null,
    net: null,
    status: null,
    type: null,
    currency: null,
    transactionId: null,
    referenceId: null,
    balance: null,
  };
  const base = {
    headerRow: saved?.headerRow ?? 1,
    skipTop: saved?.skipTop ?? 0,
    skipBottom: saved?.skipBottom ?? 0,
    dateFormat: saved?.dateFormat ?? 'dd/mm/yyyy',
    decimalSeparator: saved?.decimalSeparator ?? ',',
    thousandsSeparator: saved?.thousandsSeparator ?? '.',
    columns,
    completedStatuses: [] as string[],
  };
  // il profilo salvato vale solo se è del formato della pagina (lo è sempre: un profilo per formato)
  if (format === 'csv') {
    return { ...base, format, delimiter: saved?.format === 'csv' ? saved.delimiter : ';', encoding: saved?.format === 'csv' ? saved.encoding : 'utf-8' };
  }
  return { ...base, format, sheet: saved?.format === 'xlsx' ? saved.sheet : { kind: 'index', index: 1 } };
}

/**
 * Avviso per un profilo che legge i dettagli dell'operazione come riferimento (com'era prima della puntata 57): il
 * riferimento tiene 140 caratteri e un testo più lungo ferma il caricamento. Null se non serve.
 */
export function detailsInReferenceWarning(profile: BankImportProfileConfig | null): string | null {
  if (!profile || (profile.columns.details ?? null) !== null) return null;
  const reference = profile.columns.reference;
  if (reference === null || reference.kind !== 'header' || !/dettagl/i.test(reference.header)) return null;
  return (
    `Il profilo salvato legge la colonna «${reference.header}» come riferimento, che tiene al più 140 caratteri: una riga più lunga ferma il caricamento. ` +
    'Indicala invece in «Dettagli dell’operazione», che la legge intera fino a 2000 caratteri; i movimenti già caricati si riconoscono e ricevono i dettagli una volta sola.'
  );
}

const textOf = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
};

/** Numero intero scritto nel campo, o il testo così com'è (lo rifiuta lo schema con il suo messaggio). */
const integerOf = (raw: string): number | string => (/^\d{1,4}$/.test(raw) ? Number(raw) : raw);

/** Campo del modulo che corrisponde al percorso di un errore dello schema (`columns.amount.debit.letter` ⇒ `col.debit`). */
export function profileFieldOf(path: ReadonlyArray<string | number>): string {
  const [first, second, third] = path.map(String);
  if (first === 'columns') {
    if (second === 'amount') return third === 'debit' || third === 'credit' ? `col.${third}` : 'col.amount';
    return second ? `col.${second}` : 'col.bookingDate';
  }
  if (first === 'sheet') return second === 'name' ? 'sheetName' : 'sheetIndex';
  return first ?? 'format';
}

/** Percorso che arriva dall'API (`config.columns…` o `profile.columns…`) ⇒ campo del modulo. */
export const profileFieldOfApi = (field: string): string => profileFieldOf(field.replace(/^(config|profile)\.?/, '').split('.').filter(Boolean));

export type ProfileFromForm = { ok: true; config: BankImportProfileConfig } | { ok: false; fieldErrors: Record<string, string> };

/** Campi del modulo ⇒ profilo validato dallo schema dei contratti, o gli errori sul campo del modulo (uno per campo). */
export function profileFromForm(form: FormData, format: BankFileFormat): ProfileFromForm {
  const columnsBy = textOf(form, 'columnsBy') === 'letter' ? 'letter' : 'header';
  const amountMode = textOf(form, 'amountMode') === 'debit_credit' ? 'debit_credit' : 'single';
  const ref = (name: ProfileColumnField): BankColumnRef | null => {
    const value = textOf(form, `col.${name}`);
    if (value === '') return null;
    return columnsBy === 'letter' ? { kind: 'letter', letter: value } : { kind: 'header', header: value };
  };
  const fieldErrors: Record<string, string> = {};
  for (const name of requiredColumns(amountMode)) {
    if (ref(name) === null) fieldErrors[`col.${name}`] = columnsBy === 'letter' ? 'Scrivi la lettera della colonna.' : 'Scrivi l’intestazione della colonna.';
  }
  const headerRow = textOf(form, 'headerRow');
  const common = {
    headerRow: headerRow === '' ? null : integerOf(headerRow),
    skipTop: integerOf(textOf(form, 'skipTop') || '0'),
    skipBottom: integerOf(textOf(form, 'skipBottom') || '0'),
    dateFormat: textOf(form, 'dateFormat'),
    decimalSeparator: textOf(form, 'decimalSeparator'),
    // lo spazio come separatore delle migliaia arriva intero: il campo è una scelta, non si toglie
    thousandsSeparator: (() => {
      const value = form.get('thousandsSeparator');
      return typeof value === 'string' ? value : '';
    })(),
    columns: {
      bookingDate: ref('bookingDate'),
      valueDate: ref('valueDate'),
      amount: amountMode === 'single' ? { mode: 'single', amount: ref('amount') } : { mode: 'debit_credit', debit: ref('debit'), credit: ref('credit') },
      description: ref('description'),
      counterparty: ref('counterparty'),
      reference: ref('reference'),
      details: ref('details'),
      ...Object.fromEntries(PROFILE_ACTIVITY_FIELDS.map((name) => [name, ref(name)])),
    },
    completedStatuses: (() => {
      const value = form.get(PROFILE_STATUSES_FIELD);
      return typeof value === 'string'
        ? value
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line !== '')
        : [];
    })(),
  };
  const input =
    format === 'csv'
      ? {
          format,
          delimiter: (() => {
            const value = form.get('delimiter');
            return typeof value === 'string' ? value : '';
          })(),
          encoding: textOf(form, 'encoding'),
          ...common,
        }
      : {
          format,
          sheet:
            textOf(form, 'sheetKind') === 'name'
              ? { kind: 'name', name: textOf(form, 'sheetName') }
              : { kind: 'index', index: integerOf(textOf(form, 'sheetIndex') || '1') },
          ...common,
        };
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  const parsed = bankImportProfileConfigSchema.safeParse(input);
  if (parsed.success) return { ok: true, config: parsed.data };
  for (const issue of parsed.error.issues) {
    const field = profileFieldOf(issue.path.filter((segment): segment is string | number => typeof segment !== 'symbol'));
    if (!(field in fieldErrors)) fieldErrors[field] = issue.message;
  }
  return { ok: false, fieldErrors };
}

/** Profilo in breve, in parole (elenchi e storia delle versioni). */
export function describeProfile(profile: BankImportProfileConfig): string {
  const where = profile.format === 'csv' ? `${DELIMITER_LABEL[profile.delimiter].replace(/ \(.*\)$/, '').toLowerCase()}, ${profile.encoding.toUpperCase()}` : profile.sheet.kind === 'name' ? `foglio «${profile.sheet.name}»` : `foglio ${profile.sheet.index}`;
  const header = profile.headerRow === null ? 'senza intestazioni' : `intestazioni alla riga ${profile.headerRow}`;
  const amount = profile.columns.amount.mode === 'single' ? 'importo col segno' : 'dare e avere';
  const activity = PROFILE_ACTIVITY_FIELDS.some((name) => profile.columns[name] !== null) ? '; rapporto delle attività (una riga per transazione)' : '';
  const details = (profile.columns.details ?? null) !== null ? '; dettagli dell’operazione' : '';
  return `${where}; ${header}; date ${DATE_FORMAT_LABEL[profile.dateFormat]}; ${amount}${details}${activity}`;
}
