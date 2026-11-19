-- Migrazione 0030: invio di una versione dell'offerta con il consenso del proprietario (19/11/2026, puntata 37, Sprint 3).
--
-- 1. `outbound_emails` ha una terza origine, `proposal` (agente `cmo`): la email di una versione dell'offerta, composta
--    dal codice dalla versione (oggetto, testo, voci, totale, validità). `proposal_id` (chiave esterna composta) è
--    obbligatorio per questa origine e vietato per le altre; `proposal_content_hash` è l'impronta del contenuto della
--    versione al momento della preparazione (prima dell'invio si ricalcola e deve coincidere). Il destinatario è un
--    indirizzo della trattativa: il cliente, un suo referente o il lead da cui è nata. Come ogni email in uscita,
--    immutabile (la guardia della 0016 vieta ogni modifica e ogni cancellazione: `proposal_id` compreso).
-- 2. `proposals`: la versione passa da `draft` a `pending_approval` nella transazione che crea la email e la richiesta
--    di consenso (`approval_request_id` con chiave esterna verso `approvals`, `payload_hash` = impronta del consenso);
--    esce da `pending_approval` solo per mano di `proposal_send_sync`, chiamata dai trigger nella stessa transazione in
--    cui cambia il consenso (rifiutato, scaduto, revocato ⇒ `draft`), la riga del registro (COMPLETED ⇒ `sent` con
--    `sent_at`; FAILED o CANCELLED ⇒ `draft`; UNKNOWN e RECONCILING ⇒ resta) o si registra una condizione d'invio
--    fallita (audit `action_result` PRECONDITION_FAILED ⇒ `draft`). Così ogni strada (decisione, revoca, scadenza,
--    Gateway, riconciliazione, chiusura a mano, anche future) aggiorna la versione nella stessa transazione, senza un
--    controllo periodico e senza toccare il Gateway. Il contenuto resta fermo fuori dalla bozza (guardia della 0029).
-- Nessuna tabella nuova: 56.

alter table outbound_emails
  add column proposal_id uuid,
  add column proposal_content_hash text,
  add constraint outbound_emails_proposal_id_fkey foreign key (organization_id, proposal_id)
    references proposals (organization_id, id);
--> statement-breakpoint
alter table outbound_emails drop constraint outbound_emails_origin_ck;
--> statement-breakpoint
alter table outbound_emails add constraint outbound_emails_origin_ck check (origin in ('manual', 'payment_reminder', 'proposal'));
--> statement-breakpoint
alter table outbound_emails drop constraint outbound_emails_agent_ck;
--> statement-breakpoint
alter table outbound_emails add constraint outbound_emails_agent_ck check (
  (origin = 'manual' and agent_key = 'cmo') or (origin = 'payment_reminder' and agent_key = 'cfo')
  or (origin = 'proposal' and agent_key = 'cmo'));
--> statement-breakpoint
alter table outbound_emails drop constraint outbound_emails_reminder_ck;
--> statement-breakpoint
alter table outbound_emails add constraint outbound_emails_reminder_ck check (
  (origin in ('manual', 'proposal') and template_id is null and item_count is null and total_amount is null)
  or (origin = 'payment_reminder' and counterparty_kind in ('client', 'client_contact') and template_id is not null
      and item_count >= 1 and total_amount > 0));
--> statement-breakpoint
alter table outbound_emails add constraint outbound_emails_proposal_ck check (
  (origin = 'proposal') = (proposal_id is not null)
  and (origin = 'proposal') = (proposal_content_hash is not null)
  and (proposal_content_hash is null or proposal_content_hash ~ '^[0-9a-f]{64}$')
  and (origin <> 'proposal' or counterparty_kind in ('client', 'client_contact', 'lead')));
--> statement-breakpoint
-- Email di una versione (e storia degli invii della versione).
create index outbound_emails_proposal_idx on outbound_emails (organization_id, proposal_id, created_at desc)
  where proposal_id is not null;
--> statement-breakpoint

-- Collegamento al consenso della versione, nella stessa azienda (prima era un riferimento libero, sempre vuoto).
alter table proposals
  add constraint proposals_approval_request_id_fkey foreign key (organization_id, approval_request_id)
    references approvals (organization_id, id),
  add constraint proposals_pending_ck check (
    status <> 'pending_approval' or (approval_request_id is not null and payload_hash is not null)),
  add constraint proposals_payload_hash_ck check (payload_hash is null or payload_hash ~ '^[0-9a-f]{64}$');
--> statement-breakpoint

-- La guardia della 0029 con le transizioni dell'invio: in `pending_approval` si entra solo dalla bozza con un consenso
-- in attesa per l'invio di una email, della stessa azienda e con la stessa impronta; se ne esce solo verso `sent` (con
-- la data) o `draft`, e solo da `proposal_send_sync` (variabile di transazione `iconweave.proposal_send_sync`: non è una
-- barriera di sicurezza, impedisce che l'API la cambi per errore); `approved` non si usa. Il resto è invariato.
create or replace function proposals_guard() returns trigger language plpgsql as $$
declare
  consent record;
begin
  if tg_op = 'DELETE' then
    raise exception 'proposals_guard: un''offerta non si cancella';
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.opportunity_id <> old.opportunity_id
     or new.version <> old.version or new.created_at <> old.created_at then
    raise exception 'proposals_guard: l''identità dell''offerta non cambia';
  end if;
  if old.status <> 'draft' and (
       new.subject is distinct from old.subject or new.body is distinct from old.body or new.amount <> old.amount
       or new.currency <> old.currency or new.valid_until is distinct from old.valid_until
       or new.document_ref is distinct from old.document_ref) then
    raise exception 'proposals_guard: l''offerta non è più una bozza: il contenuto non cambia (si crea una nuova versione)'
      using errcode = 'check_violation';
  end if;
  if new.status = 'approved' and old.status <> 'approved' then
    raise exception 'proposals_guard: lo stato approved non si usa (lo stato del consenso sta nella email)'
      using errcode = 'check_violation';
  end if;
  if new.status = 'pending_approval' and old.status <> 'pending_approval' then
    if old.status <> 'draft' then
      raise exception 'proposals_guard: in attesa del consenso si entra solo dalla bozza, non da %', old.status
        using errcode = 'check_violation';
    end if;
    select a.status, a.operation_type, a.payload_hash into consent from approvals a
      where a.organization_id = new.organization_id and a.id = new.approval_request_id;
    if not found or consent.status <> 'PENDING' or consent.operation_type <> 'mail.message.send'
       or consent.payload_hash is distinct from new.payload_hash then
      raise exception 'proposals_guard: in attesa del consenso solo con una richiesta d''invio in attesa e la sua impronta'
        using errcode = 'check_violation';
    end if;
  end if;
  if old.status = 'pending_approval' then
    if new.status = 'pending_approval' then
      if new.approval_request_id is distinct from old.approval_request_id or new.payload_hash is distinct from old.payload_hash
         or new.sent_at is distinct from old.sent_at then
        raise exception 'proposals_guard: il consenso di una versione in attesa non cambia' using errcode = 'check_violation';
      end if;
    else
      if coalesce(current_setting('iconweave.proposal_send_sync', true), '') <> 'on' then
        raise exception 'proposals_guard: una versione in attesa del consenso cambia stato solo con la sua email'
          using errcode = 'check_violation';
      end if;
      if new.status not in ('sent', 'draft') then
        raise exception 'proposals_guard: da in attesa del consenso si va solo a inviata o bozza, non a %', new.status
          using errcode = 'check_violation';
      end if;
      if new.status = 'sent' and (new.sent_at is null or new.approval_request_id is distinct from old.approval_request_id) then
        raise exception 'proposals_guard: inviata dal sistema con la data e lo stesso consenso' using errcode = 'check_violation';
      end if;
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint

-- Alla creazione di una email d'offerta (dopo i vincoli e la guardia della 0016): la versione è in attesa proprio di
-- questo consenso, con la sua impronta; la trattativa è aperta; il destinatario appartiene alla trattativa (il suo
-- cliente o un referente del cliente, oppure il lead da cui è nata).
create function outbound_emails_proposal_guard() returns trigger language plpgsql as $$
declare
  p record;
begin
  if new.origin <> 'proposal' then
    return new;
  end if;
  select pr.status, pr.approval_request_id, pr.payload_hash, o.stage, o.client_id, o.lead_id into p
    from proposals pr
    join opportunities o on o.organization_id = pr.organization_id and o.id = pr.opportunity_id
    where pr.organization_id = new.organization_id and pr.id = new.proposal_id;
  if not found then
    raise exception 'outbound_emails_proposal_guard: versione dell''offerta inesistente in questa azienda'
      using errcode = 'foreign_key_violation';
  end if;
  if p.status <> 'pending_approval' or p.approval_request_id is distinct from new.approval_id
     or p.payload_hash is distinct from new.payload_hash then
    raise exception 'outbound_emails_proposal_guard: la versione non è in attesa di questo consenso' using errcode = 'check_violation';
  end if;
  if p.stage not in ('open', 'proposal') then
    raise exception 'outbound_emails_proposal_guard: la trattativa è chiusa' using errcode = 'check_violation';
  end if;
  if (new.counterparty_kind in ('client', 'client_contact') and new.client_id is distinct from p.client_id)
     or (new.counterparty_kind = 'lead' and (p.lead_id is null or new.lead_id is distinct from p.lead_id)) then
    raise exception 'outbound_emails_proposal_guard: il destinatario non appartiene alla trattativa' using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger outbound_emails_proposal_guard after insert on outbound_emails
  for each row execute function outbound_emails_proposal_guard();
--> statement-breakpoint

-- Stato della versione dalla sua email: idempotente (una seconda chiamata non trova nulla da cambiare), solo sulla
-- versione che aspetta proprio questo consenso. `blocked`: una condizione d'invio è fallita prima della prenotazione
-- (la email non partirà più con questo consenso).
create function proposal_send_sync(p_org uuid, p_approval uuid, blocked boolean) returns void language plpgsql as $$
declare
  email record;
  pr record;
  consent_status text;
  ledger_status text;
  target text;
begin
  select e.proposal_id into email from outbound_emails e
    where e.organization_id = p_org and e.approval_id = p_approval and e.origin = 'proposal';
  if not found then
    return;
  end if;
  select p.id, p.status, p.approval_request_id into pr from proposals p
    where p.organization_id = p_org and p.id = email.proposal_id for update;
  if not found or pr.status <> 'pending_approval' or pr.approval_request_id is distinct from p_approval then
    return;
  end if;
  select a.status into consent_status from approvals a where a.organization_id = p_org and a.id = p_approval;
  select l.status into ledger_status from external_action_ledger l where l.organization_id = p_org and l.approval_id = p_approval;
  if ledger_status = 'COMPLETED' then
    target := 'sent';
  elsif ledger_status in ('FAILED', 'CANCELLED') then
    target := 'draft';
  elsif ledger_status is not null then
    -- PENDING, EXECUTING, UNKNOWN, RECONCILING: si aspetta (un esito incerto resta tale finché c'è la prova).
    return;
  elsif consent_status in ('REJECTED', 'EXPIRED', 'REVOKED') then
    target := 'draft';
  elsif blocked and consent_status = 'APPROVED' then
    target := 'draft';
  else
    return;
  end if;
  perform set_config('iconweave.proposal_send_sync', 'on', true);
  if target = 'sent' then
    update proposals set status = 'sent', sent_at = now(), updated_at = now()
      where organization_id = p_org and id = pr.id;
  else
    update proposals set status = 'draft', approval_request_id = null, payload_hash = null, updated_at = now()
      where organization_id = p_org and id = pr.id;
  end if;
  perform set_config('iconweave.proposal_send_sync', '', true);
end $$;
--> statement-breakpoint

create function proposal_send_on_approval() returns trigger language plpgsql as $$
begin
  perform proposal_send_sync(new.organization_id, new.id, false);
  return null;
end $$;
--> statement-breakpoint
create trigger proposal_send_on_approval after update of status on approvals
  for each row when (old.status is distinct from new.status and new.operation_type = 'mail.message.send')
  execute function proposal_send_on_approval();
--> statement-breakpoint

create function proposal_send_on_ledger() returns trigger language plpgsql as $$
begin
  perform proposal_send_sync(new.organization_id, new.approval_id, false);
  return null;
end $$;
--> statement-breakpoint
create trigger proposal_send_on_ledger after update of status on external_action_ledger
  for each row when (old.status is distinct from new.status and new.approval_id is not null
                     and new.operation_type = 'mail.message.send')
  execute function proposal_send_on_ledger();
--> statement-breakpoint

create function proposal_send_on_blocked() returns trigger language plpgsql as $$
begin
  perform proposal_send_sync(new.organization_id, new.approval_id, true);
  return null;
end $$;
--> statement-breakpoint
create trigger proposal_send_on_blocked after insert on audit_events
  for each row when (new.kind = 'action_result' and new.approval_id is not null
                     and new.operation_type = 'mail.message.send' and new.details ->> 'status' = 'PRECONDITION_FAILED')
  execute function proposal_send_on_blocked();
