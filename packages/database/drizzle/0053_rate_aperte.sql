-- Migrazione 0053: si abbinano solo le rate ancora aperte (25/11/2026, Sprint 5, puntata 57, Prompt 3; segue la 0052,
-- che resta com'era). La riconciliazione chiude ciò che è ancora da incassare o da pagare: una rata che Fatture in Cloud
-- dà già pagata non si abbina più, e un documento stornato non è più da incassare.
--
-- Rifà il guardiano delle assegnazioni della 0052 con le stesse condizioni della regola pura `isInstallmentOpen` di core,
-- sotto lo stesso lock consultivo `iconweave:payment-matches:<azienda>` e con le stesse righe bloccate. Una rata è
-- aperta solo se:
--   - è `not_paid` (né pagata né stornata in Fatture in Cloud) e non è rimossa;
--   - il documento è ancora presente in Fatture in Cloud (`invoices.missing_since` nullo);
--   - il documento non è stornato: nessuna sua rata non rimossa è `reversed` (lo dice Fatture in Cloud: mai ricavato da
--     note di credito simili per cliente o importo);
--   - l'importo è maggiore di zero e, con questa assegnazione, la somma assegnata non lo supera (residuo, come prima).
-- Il guardiano vale solo per le assegnazioni nuove (scatta all'inserimento): gli abbinamenti confermati prima, anche su
-- rate poi pagate o stornate, restano validi e si annullano come prima (l'annullamento è un aggiornamento di
-- `payment_matches`, che questo guardiano non tocca). Il prefisso del messaggio resta
-- `payment_match_installment_not_allowed`, già tradotto dall'API nel 422 `PAYMENT_MATCH_INVALID`.
-- Nessuna tabella nuova: 72. Nessun cambio della forma dello schema.

create or replace function payment_match_allocations_guard() returns trigger language plpgsql as $$
declare
  m_status text;
  m_xact bigint;
  t_amount numeric;
  t_currency text;
  t_kind text;
  t_orig_amount numeric;
  t_orig_currency text;
  p_amount numeric;
  p_currency text;
  p_status text;
  p_removed timestamptz;
  p_invoice uuid;
  inv_direction text;
  inv_type text;
  inv_missing timestamptz;
  expected_sign integer;
  comparable numeric;
  used numeric;
begin
  if tg_op <> 'INSERT' then
    raise exception 'payment_match_allocations_guard: un''assegnazione non si modifica né si cancella: si annulla l''abbinamento';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('iconweave:payment-matches:' || new.organization_id::text, 0));
  select m.status, m.inserted_xact into m_status, m_xact from payment_matches m
    where m.organization_id = new.organization_id and m.id = new.match_id;
  -- abbinamento di un'altra azienda o inesistente: lo rifiuta la chiave esterna
  if m_status is null then
    return new;
  end if;
  if m_status <> 'confirmed' or m_xact <> pg_current_xact_id()::text::bigint then
    raise exception 'payment_match_allocations_guard: le assegnazioni entrano solo nella transazione che crea l''abbinamento'
      using errcode = 'check_violation';
  end if;
  select t.amount, t.currency, t.entry_kind, t.original_amount, t.original_currency
    into t_amount, t_currency, t_kind, t_orig_amount, t_orig_currency
    from bank_transactions t
    where t.organization_id = new.organization_id and t.id = new.bank_transaction_id
    for no key update;
  select p.amount, p.currency, p.status, p.removed_at, p.invoice_id, i.direction, i.document_type, i.missing_since
    into p_amount, p_currency, p_status, p_removed, p_invoice, inv_direction, inv_type, inv_missing
    from invoice_payments p
    join invoices i on i.organization_id = p.organization_id and i.id = p.invoice_id
    where p.organization_id = new.organization_id and p.id = new.invoice_payment_id
    for no key update of p;
  -- movimento o rata di un'altra azienda o inesistenti: lo rifiuta la chiave esterna
  if t_amount is null or p_amount is null then
    return new;
  end if;
  if t_kind <> 'transaction' then
    raise exception 'payment_match_movement_not_allowed: una commissione non si abbina a una fattura'
      using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from internal_transfers x
    where x.organization_id = new.organization_id and x.status = 'confirmed'
      and (x.outgoing_transaction_id = new.bank_transaction_id or x.incoming_transaction_id = new.bank_transaction_id)
  ) then
    raise exception 'payment_match_movement_not_allowed: il movimento è in un giroconto confermato'
      using errcode = 'check_violation';
  end if;
  if p_removed is not null or p_status = 'reversed' then
    raise exception 'payment_match_installment_not_allowed: la rata è rimossa da Fatture in Cloud o stornata'
      using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from invoice_payments q
    where q.organization_id = new.organization_id and q.invoice_id = p_invoice
      and q.status = 'reversed' and q.removed_at is null
  ) then
    raise exception 'payment_match_installment_not_allowed: il documento è stornato in Fatture in Cloud'
      using errcode = 'check_violation';
  end if;
  if p_status <> 'not_paid' then
    raise exception 'payment_match_installment_not_allowed: la rata è già pagata in Fatture in Cloud'
      using errcode = 'check_violation';
  end if;
  if inv_missing is not null then
    raise exception 'payment_match_installment_not_allowed: il documento non è più presente in Fatture in Cloud'
      using errcode = 'check_violation';
  end if;
  if p_amount <= 0 then
    raise exception 'payment_match_installment_not_allowed: la rata non ha un importo da incassare o da pagare'
      using errcode = 'check_violation';
  end if;
  if new.currency <> p_currency then
    raise exception 'payment_match_currency: l''assegnazione non è nella valuta della rata' using errcode = 'check_violation';
  end if;
  -- fattura emessa o nota di credito ricevuta ⇒ entrata; fattura ricevuta o nota di credito emessa ⇒ uscita
  expected_sign := case when (inv_direction = 'issued') = (inv_type = 'invoice') then 1 else -1 end;
  if sign(t_amount) <> expected_sign then
    raise exception 'payment_match_direction: il verso del movimento non è quello della fattura' using errcode = 'check_violation';
  end if;
  if p_currency = t_currency then
    comparable := abs(t_amount);
  elsif t_orig_currency = p_currency then
    comparable := abs(t_orig_amount);
  else
    raise exception 'payment_match_currency: il movimento non è nella valuta della rata' using errcode = 'check_violation';
  end if;
  if exists (
    select 1 from payment_match_allocations a
    join payment_matches m on m.organization_id = a.organization_id and m.id = a.match_id
    where a.organization_id = new.organization_id and a.bank_transaction_id = new.bank_transaction_id
      and m.status = 'confirmed' and a.currency <> new.currency
  ) then
    raise exception 'payment_match_currency: il movimento è già abbinato in un''altra valuta' using errcode = 'check_violation';
  end if;
  select coalesce(sum(a.amount), 0) into used from payment_match_allocations a
    join payment_matches m on m.organization_id = a.organization_id and m.id = a.match_id
    where a.organization_id = new.organization_id and a.bank_transaction_id = new.bank_transaction_id and m.status = 'confirmed';
  if used + new.amount > comparable then
    raise exception 'payment_match_movement_exceeded: le assegnazioni superano l''importo del movimento'
      using errcode = 'check_violation';
  end if;
  select coalesce(sum(a.amount), 0) into used from payment_match_allocations a
    join payment_matches m on m.organization_id = a.organization_id and m.id = a.match_id
    where a.organization_id = new.organization_id and a.invoice_payment_id = new.invoice_payment_id and m.status = 'confirmed';
  if used + new.amount > p_amount then
    raise exception 'payment_match_installment_exceeded: le assegnazioni superano l''importo della rata'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
