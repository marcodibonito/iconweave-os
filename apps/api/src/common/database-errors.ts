import { DomainError } from './domain-error.js';

/** Errore di PostgreSQL come lo riporta il driver (anche dentro l'errore di Drizzle, in `cause`). */
interface PostgresErrorLike {
  code: string;
  constraint_name?: string | undefined;
  message?: string | undefined;
}

/** Il messaggio dei trigger comincia con il loro nome (per esempio «suppliers_kind_guard: …»). */
const raisedBy = (pg: PostgresErrorLike, trigger: string): boolean =>
  typeof pg.message === 'string' && pg.message.startsWith(`${trigger}:`);

const isPostgresError = (value: unknown): value is PostgresErrorLike =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { code?: unknown }).code === 'string' &&
  /^[0-9A-Z]{5}$/.test((value as { code: string }).code);

/** Cerca l'errore di PostgreSQL nella catena delle cause. */
export function findPostgresError(error: unknown): PostgresErrorLike | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    if (isPostgresError(current)) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

/** Vincoli di unicità: campo della richiesta e messaggio per chi ha inserito il doppione. */
const uniqueConstraints: Record<string, { field: string; message: string }> = {
  clients_vat_uq: { field: 'vatNumber', message: 'Esiste già un cliente con questa partita IVA.' },
  clients_fic_uq: { field: 'ficClientId', message: 'Esiste già un cliente con questo identificativo Fatture in Cloud.' },
  suppliers_vat_uq: { field: 'vatNumber', message: 'Esiste già un fornitore con questa partita IVA.' },
  client_contacts_primary_uq: {
    field: 'isPrimary',
    message: 'Il cliente ha già un referente principale: riprova.',
  },
  suppliers_fic_uq: {
    field: 'ficSupplierId',
    message: 'Esiste già un fornitore con questo identificativo Fatture in Cloud.',
  },
  contracts_organization_id_code_key: { field: 'code', message: 'Esiste già un contratto con questo codice.' },
  leads_source_uq: { field: 'sourceRef', message: 'Esiste già un lead con questa origine e questo riferimento.' },
  commission_payments_organization_id_proof_ref_key: {
    field: 'proofRef',
    message: 'Esiste già un pagamento registrato con questa prova.',
  },
  commission_credit_note_reviews_credit_note_uq: {
    field: 'creditNoteId',
    message: 'La nota di credito ha già un esame.',
  },
  commissions_reversal_review_uq: {
    field: 'reversals',
    message: 'La riga è già stornata da questo esame.',
  },
  outbound_emails_pending_reminder_uq: {
    field: 'clientIds',
    message: 'Il cliente ha già un sollecito in attesa del tuo consenso.',
  },
  email_templates_version_uq: {
    field: 'expectedVersion',
    message: 'Il modello è stato appena modificato: ricarica e riprova.',
  },
  model_catalog_entries_organization_id_key_uq: {
    field: 'key',
    message: 'Esiste già una voce del catalogo con questa chiave.',
  },
  service_catalog_items_code_uq: { field: 'code', message: 'Esiste già una voce del listino con questo codice.' },
  bank_accounts_iban_uq: { field: 'iban', message: 'Esiste già un conto con questo IBAN.' },
  proposals_opportunity_id_version_key: {
    field: 'version',
    message: 'Un\'altra versione dell\'offerta è stata appena creata: riprova.',
  },
};

/** Primo numero dopo «tetto di» nel messaggio dei trigger dei tetti della 0043. */
const capInMessage = (message: string | undefined): number => {
  const match = /tetto di (\d+)/.exec(message ?? '');
  return match ? Number(match[1]) : 0;
};

/**
 * Trigger della 0043 (registro delle iniziative). L'API controlla prima sotto lo stesso lock consultivo, quindi qui arriva
 * solo una scrittura che non lo fa (o una corsa che il lock non copre): stesso codice e stessi numeri del servizio.
 */
function initiativeError(pg: PostgresErrorLike): DomainError | null {
  if (raisedBy(pg, 'initiatives_research_cap')) {
    const cap = capInMessage(pg.message);
    return new DomainError(
      'INITIATIVE_RESEARCH_CAP_REACHED',
      `Tetto di ${cap} iniziative di ricerca contemporanee già raggiunto: chiudine o annullane una prima di autorizzarne un’altra.`,
      'to',
      { cap, used: cap },
    );
  }
  if (raisedBy(pg, 'initiatives_daily_cap')) {
    const cap = capInMessage(pg.message);
    return new DomainError(
      'INITIATIVE_DAILY_CAP_REACHED',
      `Tetto di ${cap} iniziative autonome al giorno già raggiunto: la richiesta è rifiutata, non messa in coda.`,
      undefined,
      { cap, used: cap },
    );
  }
  if (raisedBy(pg, 'initiatives_update_guard')) {
    const message = pg.message ?? '';
    if (message.includes('per autorizzare servono')) {
      return new DomainError('INITIATIVE_REQUIREMENTS_MISSING', 'Mancano i requisiti per autorizzare l’iniziativa.');
    }
    if (message.includes('non ammessa') || message.includes('è finale')) {
      return new DomainError('INITIATIVE_TRANSITION_NOT_ALLOWED', 'Questo cambio di stato non è ammesso.', 'to');
    }
    if (message.includes('si modifica solo')) {
      return new DomainError('INITIATIVE_NOT_EDITABLE', 'Il contenuto si modifica solo in bozza, proposta o valutazione.');
    }
  }
  return null;
}

/** Stato dell'iniziativa alla fine del messaggio del trigger della 0044 («… non in CANCELLED»). */
const statusInMessage = (message: string | undefined): string | null => /non in ([A-Z_]+)\s*$/.exec(message ?? '')?.[1] ?? null;

/**
 * Trigger e indice della 0044 (diario delle iniziative). L'API controlla prima, con l'iniziativa letta `for share` e la
 * spesa `for update`; qui arriva solo una scrittura che non lo fa: stessi codici del servizio.
 */
function initiativeJournalError(pg: PostgresErrorLike): DomainError | null {
  if (raisedBy(pg, 'initiative_journal_closed')) {
    const status = statusInMessage(pg.message);
    return new DomainError(
      'INITIATIVE_JOURNAL_CLOSED',
      'Il diario si scrive solo con l’iniziativa autorizzata, in corso, bloccata o in revisione.',
      undefined,
      undefined,
      undefined,
      status ? { status } : undefined,
    );
  }
  if (raisedBy(pg, 'initiative_journal_future_date')) {
    return new DomainError('INITIATIVE_JOURNAL_INVALID', 'Il giorno della spesa è nel futuro: si registra una spesa già sostenuta.', 'spentOn');
  }
  if (raisedBy(pg, 'initiative_journal_not_reversible')) {
    return new DomainError('INITIATIVE_JOURNAL_NOT_REVERSIBLE', 'Si storna solo una spesa della stessa iniziativa, con lo stesso importo.');
  }
  if (pg.code === '23505' && pg.constraint_name === 'initiative_journal_entries_reversal_uq') {
    return new DomainError('INITIATIVE_JOURNAL_ALREADY_REVERSED', 'La spesa è già stornata: ogni spesa si storna una volta sola.');
  }
  return null;
}

/**
 * Trigger e vincoli della 0049 (conti ed estratti conto). L'API controlla prima, con il conto bloccato; qui arriva solo
 * una scrittura che non lo fa o una corsa: stessi codici del servizio.
 */
function bankError(pg: PostgresErrorLike): DomainError | null {
  if (pg.code === '23001' && raisedBy(pg, 'bank_accounts_guard')) {
    return new DomainError('BANK_ACCOUNT_IBAN_LOCKED', 'Il conto ha già estratti caricati: l\'IBAN non si cambia più.', 'iban');
  }
  if (raisedBy(pg, 'bank_statement_imports_profile_stale')) {
    return new DomainError('BANK_PROFILE_VERSION_CONFLICT', 'Il profilo di lettura è cambiato mentre caricavi il file: ricaricalo.');
  }
  if (raisedBy(pg, 'bank_import_profiles_guard') && pg.code === '23514') {
    return new DomainError('BANK_PROFILE_VERSION_CONFLICT', 'Il profilo di lettura è cambiato nel frattempo: ricarica la pagina.', 'expectedVersion');
  }
  if (raisedBy(pg, 'bank_statement_imports_guard') && pg.code === '23514') {
    return new DomainError('BANK_ACCOUNT_UNKNOWN', 'Il conto dell\'estratto non è registrato o non è attivo.');
  }
  if (pg.code === '23505' && pg.constraint_name === 'bank_statement_imports_file_uq') {
    return new DomainError('BANK_STATEMENT_DUPLICATE', 'Questo file è già stato caricato.');
  }
  // ricaricare lo stesso file CSV o Excel con un profilo nuovo (0055): con lo stesso profilo resta un doppione
  if (pg.code === '23505' && pg.constraint_name === 'bank_statement_imports_file_profile_uq') {
    return new DomainError('BANK_STATEMENT_DUPLICATE', 'Questo file è già stato caricato con questo profilo di lettura.');
  }
  if (pg.code === '23P01' && pg.constraint_name === 'bank_statement_imports_file_account_ex') {
    return new DomainError('BANK_STATEMENT_DUPLICATE', 'Questo file è già stato caricato su un altro conto.');
  }
  // conto PayPal e giroconti (0051)
  if (raisedBy(pg, 'bank_statement_imports_camt_kind')) {
    return new DomainError('BANK_STATEMENT_FORMAT_NOT_ALLOWED', 'Il CAMT.053 si carica solo su un conto bancario: un conto PayPal si legge da CSV o Excel.', 'accountId');
  }
  if (pg.code === '23505' && pg.constraint_name === 'bank_accounts_paypal_name_uq') {
    return new DomainError('BANK_ACCOUNT_DUPLICATE', 'Esiste già un conto PayPal con questo nome.', 'name');
  }
  if (pg.code === '23505' && pg.constraint_name === 'bank_accounts_paypal_ref_uq') {
    return new DomainError('BANK_ACCOUNT_DUPLICATE', 'Esiste già un conto PayPal con questo identificativo.', 'providerAccountRef');
  }
  if (
    pg.code === '23505' &&
    (pg.constraint_name === 'internal_transfers_outgoing_confirmed_uq' ||
      pg.constraint_name === 'internal_transfers_incoming_confirmed_uq' ||
      pg.constraint_name === 'internal_transfers_discarded_uq')
  ) {
    return new DomainError(
      'INTERNAL_TRANSFER_CONFLICT',
      pg.constraint_name === 'internal_transfers_discarded_uq'
        ? 'Questa coppia è già stata scartata.'
        : 'Uno dei due movimenti è già in un giroconto confermato.',
    );
  }
  if (raisedBy(pg, 'internal_transfers_matched')) {
    return new DomainError('INTERNAL_TRANSFER_CONFLICT', 'Uno dei due movimenti è già abbinato a una fattura: annulla prima l’abbinamento.');
  }
  if (raisedBy(pg, 'internal_transfers_expense')) {
    return new DomainError('INTERNAL_TRANSFER_CONFLICT', 'Uno dei due movimenti è classificato come spesa: annulla prima la classificazione.');
  }
  if (raisedBy(pg, 'internal_transfers_guard') && pg.code === '23514') {
    return new DomainError('INTERNAL_TRANSFER_INVALID', 'I due movimenti non formano un giroconto.');
  }
  return null;
}

/** Riconciliazione (0052): i controlli del database che il servizio fa anche prima, in corsa o per sicurezza. */
function paymentMatchError(pg: PostgresErrorLike): DomainError | null {
  if (pg.code === '23505' && pg.constraint_name === 'payment_match_discards_uq') {
    return new DomainError('PAYMENT_MATCH_CONFLICT', 'Questa proposta è già stata scartata.');
  }
  if (raisedBy(pg, 'payment_match_movement_exceeded')) {
    return new DomainError('PAYMENT_MATCH_RESIDUAL_EXCEEDED', 'Le assegnazioni superano quanto resta del movimento: ricarica la pagina.');
  }
  if (raisedBy(pg, 'payment_match_installment_exceeded')) {
    return new DomainError('PAYMENT_MATCH_RESIDUAL_EXCEEDED', 'Le assegnazioni superano quanto resta della rata: ricarica la pagina.');
  }
  if (
    raisedBy(pg, 'payment_match_movement_not_allowed') ||
    raisedBy(pg, 'payment_match_installment_not_allowed') ||
    raisedBy(pg, 'payment_match_currency') ||
    raisedBy(pg, 'payment_match_direction') ||
    raisedBy(pg, 'payment_matches_complete')
  ) {
    return new DomainError('PAYMENT_MATCH_INVALID', 'Il movimento e le rate scelti non si possono abbinare: ricarica la pagina.');
  }
  if (raisedBy(pg, 'payment_matches_guard') || raisedBy(pg, 'payment_match_allocations_guard')) {
    return new DomainError('PAYMENT_MATCH_CONFLICT', 'L’abbinamento è cambiato nel frattempo: ricarica la pagina.');
  }
  return null;
}

/** Registrazione su Fatture in Cloud (0056): i controlli che il servizio fa anche prima, qui per le corse. */
function ficPaymentError(pg: PostgresErrorLike): DomainError | null {
  if (pg.code === '23505' && pg.constraint_name === 'invoice_payment_updates_active_uq') {
    return new DomainError('FIC_PAYMENT_PENDING', 'La rata ha già una registrazione in attesa del consenso o in scrittura.', 'invoicePaymentId');
  }
  if (raisedBy(pg, 'invoice_payment_updates_installment_not_open')) {
    return new DomainError('FIC_PAYMENT_NOT_ALLOWED', 'La rata non è più aperta: rileggi la fattura.', 'invoicePaymentId');
  }
  if (raisedBy(pg, 'invoice_payment_updates_insert_guard')) {
    return new DomainError('FIC_PAYMENT_NOT_ALLOWED', 'La rata, il conto o l’abbinamento sono cambiati: rileggi e riprova.');
  }
  return null;
}

/** Spese (0058): i controlli che il servizio fa anche prima, sotto il blocco della riga del movimento, qui per le corse. */
function expenseError(pg: PostgresErrorLike): DomainError | null {
  if (pg.code === '23505' && pg.constraint_name === 'bank_transaction_classifications_version_uq') {
    return new DomainError('EXPENSE_CLASSIFICATION_VERSION_CONFLICT', 'La classificazione è appena cambiata: ricarica e riprova.', 'expectedVersion');
  }
  if (raisedBy(pg, 'bank_transaction_classifications_version')) {
    return new DomainError('EXPENSE_CLASSIFICATION_VERSION_CONFLICT', 'La classificazione è appena cambiata: ricarica e riprova.', 'expectedVersion');
  }
  if (raisedBy(pg, 'bank_transaction_classifications_not_classified')) {
    return new DomainError('EXPENSE_NOT_CLASSIFIED', 'Il movimento non ha un esito da annullare.');
  }
  if (raisedBy(pg, 'bank_transaction_classifications_not_allowed')) {
    return new DomainError('EXPENSE_NOT_CLASSIFIABLE', 'Il movimento non si può classificare: ricarica la pagina.');
  }
  if (raisedBy(pg, 'bank_transaction_classifications_category') || raisedBy(pg, 'manual_expenses_category')) {
    return new DomainError('EXPENSE_CATEGORY_INVALID', 'La categoria non è più in Fatture in Cloud: scegline un’altra.', 'categoryId');
  }
  if (pg.code === '23505' && pg.constraint_name === 'manual_expenses_transaction_active_uq') {
    return new DomainError('EXPENSE_PAYMENT_NOT_ALLOWED', 'Il movimento è già il pagamento di un’altra spesa.', 'bankTransactionId');
  }
  if (raisedBy(pg, 'manual_expenses_payment')) {
    return new DomainError('EXPENSE_PAYMENT_NOT_ALLOWED', 'Il movimento non può essere il pagamento di questa spesa: ricarica la pagina.', 'bankTransactionId');
  }
  if (raisedBy(pg, 'manual_expenses_date')) {
    return new DomainError('EXPENSE_DATE_INVALID', 'Il giorno della spesa è nel futuro.', 'spentOn');
  }
  if (
    (pg.code === '23505' && pg.constraint_name === 'expense_category_vat_rates_version_uq') ||
    raisedBy(pg, 'expense_category_vat_rates_version')
  ) {
    return new DomainError('EXPENSE_VAT_RATE_VERSION_CONFLICT', 'L’aliquota è appena cambiata: ricarica e riprova.', 'expectedVersion');
  }
  if (raisedBy(pg, 'manual_expenses_guard')) {
    return new DomainError('EXPENSE_ALREADY_CANCELLED', 'La spesa è già annullata.');
  }
  return null;
}

/**
 * Traduce gli errori previsti dei vincoli del database in errori di dominio:
 * doppione ⇒ 409 con il campo, riferimento inesistente o dato incoerente ⇒ 422. Gli altri restano come sono.
 */
export function translateDatabaseError(error: unknown): DomainError | null {
  const pg = findPostgresError(error);
  if (!pg) return null;
  const initiative = initiativeError(pg);
  if (initiative) return initiative;
  const journal = initiativeJournalError(pg);
  if (journal) return journal;
  const bank = bankError(pg);
  if (bank) return bank;
  const match = paymentMatchError(pg);
  if (match) return match;
  const fic = ficPaymentError(pg);
  if (fic) return fic;
  const expense = expenseError(pg);
  if (expense) return expense;
  switch (pg.code) {
    case '23505': {
      const known = pg.constraint_name ? uniqueConstraints[pg.constraint_name] : undefined;
      return known
        ? new DomainError('DUPLICATE', known.message, known.field)
        : new DomainError('DUPLICATE', 'Esiste già un record con questi dati.');
    }
    case '23P01':
      // vincolo di esclusione: oggi solo gli accordi provvigionali identici sovrapposti
      return pg.constraint_name === 'commission_agreements_overlap_ex'
        ? new DomainError(
            'DUPLICATE',
            'Esiste già un accordo identico (stesso agente, ambito, oggetto e base) con una validità che si sovrappone.',
            'validFrom',
          )
        : new DomainError('DUPLICATE', 'Esiste già un record che si sovrappone a questi dati.');
    case '23503':
      return new DomainError('REFERENCE_INVALID', 'Il record collegato non esiste.');
    case '23001':
      // trigger della 0015: l'API controlla prima, con la riga bloccata; qui arriva solo una scrittura che non lo fa
      if (raisedBy(pg, 'suppliers_kind_guard')) {
        return new DomainError(
          'SUPPLIER_KIND_IN_USE',
          'Resta agente di vendita: ha ancora accordi di provvigione, righe di provvigione, pagamenti o trattative seguite.',
          'kind',
        );
      }
      // trigger della 0029: anche qui l'API controlla prima; il campo preciso lo dà il servizio
      if (raisedBy(pg, 'service_catalog_items_guard')) {
        return new DomainError(
          'SERVICE_ITEM_IN_USE',
          'La voce è già usata in un\'offerta: codice, importo, valuta e unità non cambiano. Crea una voce nuova.',
        );
      }
      return null;
    case '23514':
      if (raisedBy(pg, 'sales_agent_required')) {
        return new DomainError('REFERENCE_INVALID', 'Il fornitore indicato non è (più) un agente di vendita.');
      }
      return new DomainError('DATA_INVALID', 'Dati non coerenti con le regole dell\'archivio.');
    case '23502':
      return new DomainError('DATA_INVALID', 'Dati non coerenti con le regole dell\'archivio.');
    default:
      return null;
  }
}
