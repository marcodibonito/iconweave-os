-- Provvigioni degli agenti umani di vendita (passo 6): accordi, maturato, storni ed esami delle note di credito,
-- pagamenti registrati. Le tabelle esistono dalla 0001 (chiavi composte dalla 0003) e sono vuote: qui si aggiunge solo
-- ciò che serve alle regole decise il 13/11/2026 (docs/DECISIONI.md, «Provvigioni: regole di calcolo»).
--
-- 1. Accordi: coerenza di base, misura e validità; nessun accordo identico sovrapposto (stesso agente, ambito e
--    oggetto, base, validità che si toccano), con un vincolo di esclusione (btree_gist); dopo la prima riga di maturato
--    agente, ambito, oggetto, base, misura, valuta e decorrenza non cambiano; un accordo chiuso non cambia più.
-- 2. Righe di maturato: una per accordo e contratto (valore del contratto); origine obbligatoria; importi e origine
--    non cambiano mai dopo l'inserimento; transizioni di stato ammesse; anomalia segnalata dal ricalcolo; liquidabilità
--    dichiarata a mano per le righe sul valore del contratto.
-- 3. Storni: righe negative collegate alla riga stornata e all'esame della nota di credito che le ha decise. Più storni
--    parziali della stessa riga sono ammessi (da esami diversi): l'indice di unicità per riga diventa per esame e riga.
-- 4. Esami delle note di credito: uno per nota, aperti dal ricalcolo, chiusi dal proprietario (storno o nessun effetto
--    con il motivo); chiusi non cambiano più.
-- 5. Pagamenti: sola aggiunta, prova non vuota, somma delle righe coperte uguale all'importo (controllo differito alla
--    fine della transazione).
-- Nessuna cancellazione su nessuna di queste tabelle.

create extension if not exists btree_gist;
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Accordi
-- ---------------------------------------------------------------------------------------------------------------
alter table commission_agreements
  add constraint commission_agreements_base_scope_ck check (base <> 'contract_value' or scope = 'contract'),
  add constraint commission_agreements_rate_ck check (rate_percent is null or (rate_percent > 0 and rate_percent <= 100)),
  add constraint commission_agreements_fixed_ck check (fixed_amount is null or fixed_amount > 0),
  add constraint commission_agreements_validity_ck check (valid_to is null or valid_to >= valid_from),
  add constraint commission_agreements_ended_ck check (status <> 'ended' or valid_to is not null);
--> statement-breakpoint

alter table commission_agreements add constraint commission_agreements_overlap_ex exclude using gist (
  organization_id with =,
  supplier_id with =,
  scope with =,
  (case scope when 'contract' then contract_id when 'subscription' then subscription_id else client_id end) with =,
  base with =,
  daterange(valid_from, valid_to, '[]') with &&
);
--> statement-breakpoint

create function commission_agreements_guard() returns trigger language plpgsql as $$
begin
  if new.id <> old.id or new.organization_id <> old.organization_id or new.created_at <> old.created_at then
    raise exception 'commission_agreements_guard: l''identità dell''accordo non cambia';
  end if;
  if old.status = 'ended' and (new.status <> old.status or new.valid_to is distinct from old.valid_to
      or new.valid_from <> old.valid_from) then
    raise exception 'commission_agreements_guard: un accordo chiuso non cambia più';
  end if;
  if (new.supplier_id <> old.supplier_id or new.scope <> old.scope or new.base <> old.base
      or new.contract_id is distinct from old.contract_id or new.subscription_id is distinct from old.subscription_id
      or new.client_id is distinct from old.client_id or new.rate_percent is distinct from old.rate_percent
      or new.fixed_amount is distinct from old.fixed_amount or new.currency <> old.currency
      or new.valid_from <> old.valid_from)
     and exists (select 1 from commissions c where c.organization_id = old.organization_id and c.agreement_id = old.id) then
    raise exception 'commission_agreements_guard: dopo la prima riga di maturato l''accordo si chiude e se ne crea uno nuovo';
  end if;
  return new;
end $$;
--> statement-breakpoint

create trigger commission_agreements_guard before update on commission_agreements
  for each row execute function commission_agreements_guard();
--> statement-breakpoint
create trigger commission_agreements_no_delete before delete on commission_agreements
  for each row execute function accounting_no_delete();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 4. Esami delle note di credito (prima delle righe, che li riferiscono)
-- ---------------------------------------------------------------------------------------------------------------
create table commission_credit_note_reviews (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  -- nota di credito emessa (fattura importata da Fatture in Cloud)
  credit_note_id  uuid not null,
  client_id       uuid not null,
  status          text not null default 'open',
  opened_at       timestamptz not null default now(),
  closed_at       timestamptz,
  closed_by       uuid,
  -- motivo della chiusura: obbligatorio con «nessun effetto», facoltativo con lo storno
  resolution_note text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint commission_credit_note_reviews_status_ck check (status in ('open', 'reversed', 'no_effect')),
  constraint commission_credit_note_reviews_closed_ck check (
    (status = 'open') = (closed_at is null) and (status = 'open') = (closed_by is null)),
  constraint commission_credit_note_reviews_note_ck check (
    status <> 'no_effect' or btrim(coalesce(resolution_note, '')) <> ''),
  constraint commission_credit_note_reviews_credit_note_uq unique (organization_id, credit_note_id),
  constraint commission_credit_note_reviews_organization_id_id_uq unique (organization_id, id),
  constraint commission_credit_note_reviews_credit_note_id_fkey
    foreign key (organization_id, credit_note_id) references invoices (organization_id, id),
  constraint commission_credit_note_reviews_client_id_fkey
    foreign key (organization_id, client_id) references clients (organization_id, id),
  constraint commission_credit_note_reviews_closed_by_fkey
    foreign key (organization_id, closed_by) references users (organization_id, id)
);
--> statement-breakpoint
create index commission_credit_note_reviews_status_idx on commission_credit_note_reviews (organization_id, status, opened_at);
--> statement-breakpoint

-- L'esame nasce aperto, su una nota di credito emessa al cliente indicato.
create function commission_credit_note_reviews_insert_guard() returns trigger language plpgsql as $$
begin
  if new.status <> 'open' then
    raise exception 'commission_credit_note_reviews_insert_guard: un esame nasce aperto';
  end if;
  if not exists (
    select 1 from invoices i
    where i.organization_id = new.organization_id and i.id = new.credit_note_id
      and i.direction = 'issued' and i.document_type = 'credit_note' and i.client_id = new.client_id) then
    raise exception 'commission_credit_note_reviews_insert_guard: serve una nota di credito emessa al cliente indicato';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger commission_credit_note_reviews_insert_guard before insert on commission_credit_note_reviews
  for each row execute function commission_credit_note_reviews_insert_guard();
--> statement-breakpoint

-- Transizioni: open → reversed | no_effect. Chiuso è finale; identità e nota non cambiano.
create function commission_credit_note_reviews_transition() returns trigger language plpgsql as $$
begin
  if new.id <> old.id or new.organization_id <> old.organization_id or new.credit_note_id <> old.credit_note_id
     or new.client_id <> old.client_id or new.opened_at <> old.opened_at or new.created_at <> old.created_at then
    raise exception 'commission_credit_note_reviews_transition: l''identità dell''esame non cambia';
  end if;
  if not (old.status = 'open' and new.status in ('open', 'reversed', 'no_effect')) then
    raise exception 'commission_credit_note_reviews_transition: esame chiuso (%): non cambia più', old.status;
  end if;
  new.updated_at := now();
  return new;
end $$;
--> statement-breakpoint
create trigger commission_credit_note_reviews_transition before update on commission_credit_note_reviews
  for each row execute function commission_credit_note_reviews_transition();
--> statement-breakpoint
create trigger commission_credit_note_reviews_no_delete before delete on commission_credit_note_reviews
  for each row execute function accounting_no_delete();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2 e 3. Righe di maturato e storni
-- ---------------------------------------------------------------------------------------------------------------
alter table commissions
  add column credit_note_review_id uuid,
  add column anomaly_code text,
  add column anomaly_since timestamptz,
  add column payable_declared_by uuid,
  add column payable_declared_at timestamptz;
--> statement-breakpoint

alter table commissions
  add constraint commissions_credit_note_review_id_fkey
    foreign key (organization_id, credit_note_review_id) references commission_credit_note_reviews (organization_id, id),
  add constraint commissions_payable_declared_by_fkey
    foreign key (organization_id, payable_declared_by) references users (organization_id, id),
  -- uno storno nasce sempre da un esame
  add constraint commissions_reversal_review_ck check ((kind = 'reversal') = (credit_note_review_id is not null)),
  -- maturato mai negativo, storno sempre negativo
  add constraint commissions_amount_sign_ck check (
    (kind = 'accrual' and amount >= 0 and base_amount >= 0) or (kind = 'reversal' and amount < 0)),
  -- un maturato ha un'origine: la fattura (con la rata, se sull'incassato) oppure il contratto
  add constraint commissions_origin_ck check (
    (kind <> 'accrual' or invoice_id is not null or contract_id is not null)
    and (invoice_payment_id is null or invoice_id is not null)),
  add constraint commissions_anomaly_ck check (
    (anomaly_code is null) = (anomaly_since is null)
    and (anomaly_code is null or (kind = 'accrual' and anomaly_code in (
      'INVOICE_MISSING', 'OUT_OF_SCOPE', 'INVOICE_NO_LONGER_PAID', 'PAYMENT_NOT_VALID', 'CONTRACT_NOT_ACTIVE',
      'BASE_CHANGED')))),
  -- liquidabilità dichiarata a mano: solo per il maturato sul valore del contratto
  add constraint commissions_payable_declared_ck check (
    (payable_declared_by is null) = (payable_declared_at is null)
    and (payable_declared_by is null or (kind = 'accrual' and invoice_id is null)));
--> statement-breakpoint

drop index commissions_reversal_uq;
--> statement-breakpoint
create unique index commissions_reversal_review_uq on commissions (organization_id, credit_note_review_id, reverses_id)
  where kind = 'reversal';
--> statement-breakpoint
-- una sola maturazione per accordo e contratto (valore del contratto)
create unique index commissions_accrual_contract_uq on commissions (organization_id, agreement_id, contract_id)
  where kind = 'accrual' and invoice_id is null;
--> statement-breakpoint
create index commissions_supplier_idx on commissions (organization_id, supplier_id, status, accrued_on);
--> statement-breakpoint

-- Importi e origine non cambiano mai. Stati: accrued → payable; payable → accrued (fattura non più saldata) o paid.
-- Uno storno non cambia stato. La dichiarazione di liquidabilità, una volta scritta, non cambia.
create function commissions_guard() returns trigger language plpgsql as $$
begin
  if new.id <> old.id or new.organization_id <> old.organization_id or new.agreement_id <> old.agreement_id
     or new.supplier_id <> old.supplier_id or new.kind <> old.kind
     or new.reverses_id is distinct from old.reverses_id or new.invoice_id is distinct from old.invoice_id
     or new.invoice_payment_id is distinct from old.invoice_payment_id or new.contract_id is distinct from old.contract_id
     or new.credit_note_review_id is distinct from old.credit_note_review_id
     or new.base_amount <> old.base_amount or new.amount <> old.amount or new.currency <> old.currency
     or new.accrued_on <> old.accrued_on or new.created_at <> old.created_at then
    raise exception 'commissions_guard: importi e origine di una riga non cambiano';
  end if;
  if new.status <> old.status and not (
    old.kind = 'accrual' and (
      (old.status = 'accrued' and new.status = 'payable') or
      (old.status = 'payable' and new.status in ('accrued', 'paid')))) then
    raise exception 'commissions_guard: transizione % → % non ammessa', old.status, new.status;
  end if;
  if old.payable_declared_by is not null and (new.payable_declared_by is distinct from old.payable_declared_by
      or new.payable_declared_at is distinct from old.payable_declared_at) then
    raise exception 'commissions_guard: la dichiarazione di liquidabilità non cambia';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger commissions_guard before update on commissions
  for each row execute function commissions_guard();
--> statement-breakpoint
create trigger commissions_no_delete before delete on commissions
  for each row execute function accounting_no_delete();
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Pagamenti registrati
-- ---------------------------------------------------------------------------------------------------------------
alter table commission_payments
  add constraint commission_payments_proof_ck check (btrim(proof_ref) <> '');
--> statement-breakpoint

create trigger commission_payments_append_only before update or delete on commission_payments
  for each row execute function governance_append_only();
--> statement-breakpoint
create trigger commission_payment_items_append_only before update or delete on commission_payment_items
  for each row execute function governance_append_only();
--> statement-breakpoint

-- Somma delle righe coperte = importo del pagamento, controllata a fine transazione (pagamento e righe si scrivono
-- insieme). Vale anche per un pagamento senza righe.
create function commission_payments_total_check() returns trigger language plpgsql as $$
declare
  payment uuid;
  expected numeric;
  covered numeric;
begin
  if tg_table_name = 'commission_payments' then
    payment := new.id;
  else
    payment := new.payment_id;
  end if;
  select p.amount into expected from commission_payments p
    where p.organization_id = new.organization_id and p.id = payment;
  select coalesce(sum(i.amount), 0) into covered from commission_payment_items i
    where i.organization_id = new.organization_id and i.payment_id = payment;
  if expected is distinct from covered then
    raise exception 'commission_payments_total: le righe coprono % su un pagamento di %', covered, expected;
  end if;
  return null;
end $$;
--> statement-breakpoint
create constraint trigger commission_payments_total_ck after insert on commission_payments
  deferrable initially deferred for each row execute function commission_payments_total_check();
--> statement-breakpoint
create constraint trigger commission_payment_items_total_ck after insert on commission_payment_items
  deferrable initially deferred for each row execute function commission_payments_total_check();
--> statement-breakpoint
create index commission_payment_items_commission_idx on commission_payment_items (organization_id, commission_id);
