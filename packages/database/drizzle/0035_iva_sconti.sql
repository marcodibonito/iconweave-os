-- Migrazione 0035: sconto per riga e IVA nelle offerte (20/11/2026, Sprint 3, Prompt 1 della puntata 41).
--
-- I conti li fa il codice (regola 1: nessun modello decide prezzi, sconti, IVA o margini): `computeProposalAmounts` di
-- `@iconweave/core` in interi esatti; qui il database ricontrolla la stessa regola.
--
-- 1. `service_catalog_items.vat_rate` (aliquota predefinita della voce) e `vat_nature` (natura dell'operazione).
--    Aliquote ammesse: 22, 10, 5, 4, 0 (elenco chiuso, `VAT_RATES`). Con lo zero la natura è obbligatoria, da un elenco
--    chiuso: i codici del campo «Natura» della fattura elettronica (Agenzia delle Entrate, «Allegato A - Specifiche
--    tecniche» FatturaPA, versione 1.6, campo 2.2.1.14); con le altre aliquote è vietata. Come il tipo della 0032:
--    obbligatoria per una voce nuova (guardiano all'inserimento), le voci esistenti restano nulle («da indicare»), una
--    volta indicata non torna nulla, si cambia anche su una voce già usata (non è tra i campi bloccati: le righe hanno la
--    loro istantanea).
-- 2. `proposal_items`: `discount_percent` (0–100, 0 se non indicato), `vat_rate` e `vat_nature` (istantanea della voce
--    del listino, oppure dichiarati per una riga scritta a mano; obbligatori per le righe nuove, nulli per quelle nate
--    prima) e `line_net_amount` = imponibile di riga = round(line_amount × (100 − sconto) / 100, 2) (half-up sui valori
--    non negativi: `round` di PostgreSQL arrotonda lontano dallo zero). Le righe esistenti valgono `line_amount` con
--    sconto 0: il riempimento si fa qui con le guardie delle righe sospese per la sola istruzione (le versioni non
--    `draft` sono immutabili, ma questo non cambia nessun importo né l'imponibile della versione).
-- 3. `proposals.amount` resta l'imponibile: la somma degli `line_net_amount` (prima era la somma di `line_amount`: per
--    le righe esistenti è lo stesso numero). Nuove `vat_amount` (somma delle IVA per aliquota: imponibile del gruppo ×
--    aliquota / 100, half-up al centesimo, gruppo = aliquota e natura) e `gross_amount` = imponibile + IVA: nulle per le
--    versioni senza righe, nate prima o con righe senza aliquota, obbligatorie quando tutte le righe hanno l'aliquota.
--    Controllo a fine transazione con la stessa regola del codice (vincolo differito già esistente, funzione rifatta).
--    Le versioni non `draft` restano immutabili (IVA e totale compresi); nessun ricalcolo del passato.
-- I CHECK della natura scrivono `vat_nature is not null` per esteso: con la sola `vat_nature in (…)` un'aliquota 0 senza
-- natura darebbe NULL, e un CHECK che vale NULL passa.
-- Nessuna tabella nuova: 58.

alter table service_catalog_items
  add column vat_rate numeric(4,2),
  add column vat_nature text,
  add constraint service_catalog_items_vat_rate_ck check (vat_rate is null or vat_rate in (22, 10, 5, 4, 0)),
  add constraint service_catalog_items_vat_nature_ck check (
    (vat_rate is null and vat_nature is null)
    or (vat_rate = 0 and vat_nature is not null and vat_nature in ('N1', 'N2.1', 'N2.2', 'N3.1', 'N3.2', 'N3.3', 'N3.4', 'N3.5', 'N3.6', 'N4', 'N5', 'N6.1', 'N6.2', 'N6.3', 'N6.4', 'N6.5', 'N6.6', 'N6.7', 'N6.8', 'N6.9', 'N7'))
    or (vat_rate <> 0 and vat_nature is null));
--> statement-breakpoint
create index service_catalog_items_vat_missing_idx on service_catalog_items (organization_id) where vat_rate is null;
--> statement-breakpoint

alter table proposal_items
  add column discount_percent numeric(5,2) not null default 0,
  add column vat_rate numeric(4,2),
  add column vat_nature text,
  add column line_net_amount numeric(14,2);
--> statement-breakpoint

-- Righe esistenti: imponibile = importo di riga (sconto 0). Guardia e controllo dei totali sospesi per questa sola
-- istruzione: la guardia rifiuterebbe le righe delle versioni non più in bozza; nessun importo salvato cambia.
alter table proposal_items disable trigger proposal_items_guard;
--> statement-breakpoint
alter table proposal_items disable trigger proposal_items_total_ck;
--> statement-breakpoint
update proposal_items set line_net_amount = line_amount where line_net_amount is null;
--> statement-breakpoint
alter table proposal_items enable trigger proposal_items_total_ck;
--> statement-breakpoint
alter table proposal_items enable trigger proposal_items_guard;
--> statement-breakpoint

alter table proposal_items
  alter column line_net_amount set not null,
  add constraint proposal_items_discount_percent_ck check (discount_percent >= 0 and discount_percent <= 100),
  -- Importo di riga meno lo sconto, al centesimo (half-up sui valori non negativi), come `netAmountCents` di core.
  add constraint proposal_items_line_net_amount_ck check (line_net_amount = round(line_amount * (100 - discount_percent) / 100, 2)),
  add constraint proposal_items_vat_rate_ck check (vat_rate is null or vat_rate in (22, 10, 5, 4, 0)),
  add constraint proposal_items_vat_nature_ck check (
    (vat_rate is null and vat_nature is null)
    or (vat_rate = 0 and vat_nature is not null and vat_nature in ('N1', 'N2.1', 'N2.2', 'N3.1', 'N3.2', 'N3.3', 'N3.4', 'N3.5', 'N3.6', 'N4', 'N5', 'N6.1', 'N6.2', 'N6.3', 'N6.4', 'N6.5', 'N6.6', 'N6.7', 'N6.8', 'N6.9', 'N7'))
    or (vat_rate <> 0 and vat_nature is null));
--> statement-breakpoint

alter table proposals
  add column vat_amount numeric(14,2),
  add column gross_amount numeric(14,2),
  add constraint proposals_vat_ck check (
    (vat_amount is null and gross_amount is null)
    or (vat_amount >= 0 and gross_amount = amount + vat_amount));
--> statement-breakpoint

-- Il guardiano del listino della 0032, con l'aliquota: obbligatoria all'inserimento, mai di nuovo nulla dopo. Non è tra
-- i campi bloccati di una voce usata (codice, importo, valuta, unità).
create or replace function service_catalog_items_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'service_catalog_items_guard: una voce del listino non si cancella: si disattiva';
  end if;
  if tg_op = 'INSERT' then
    if new.kind is null then
      raise exception 'service_catalog_items_guard: una voce nuova dichiara il tipo (product o work)'
        using errcode = 'check_violation';
    end if;
    if new.vat_rate is null then
      raise exception 'service_catalog_items_guard: una voce nuova dichiara l''aliquota IVA'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.id <> old.id or new.organization_id <> old.organization_id or new.created_by <> old.created_by
     or new.created_at <> old.created_at then
    raise exception 'service_catalog_items_guard: l''identità della voce non cambia';
  end if;
  if old.kind is not null and new.kind is null then
    raise exception 'service_catalog_items_guard: il tipo della voce, una volta indicato, non torna da indicare'
      using errcode = 'check_violation';
  end if;
  if old.vat_rate is not null and new.vat_rate is null then
    raise exception 'service_catalog_items_guard: l''aliquota della voce, una volta indicata, non torna da indicare'
      using errcode = 'check_violation';
  end if;
  if (new.code <> old.code or new.unit_amount <> old.unit_amount or new.currency <> old.currency or new.unit <> old.unit)
     and exists (
       select 1 from proposal_items i where i.organization_id = old.organization_id and i.catalog_item_id = old.id) then
    raise exception 'service_catalog_items_guard: la voce è già usata in un''offerta: codice, importo, valuta e unità non cambiano'
      using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint

-- Il guardiano delle righe della 0032, con sconto e IVA. Invariato: righe ferme fuori dalla bozza, una riga non cambia
-- offerta, una riga dal listino copia la voce (codice, descrizione, unità, importo, tipo). In più: una riga nuova ha
-- l'aliquota (dal listino: quella della voce, con la natura; voce senza aliquota ⇒ rifiutata; a mano: dichiarata);
-- l'aliquota indicata non torna nulla.
create or replace function proposal_items_guard() returns trigger language plpgsql as $$
declare
  parent proposals%rowtype;
  item service_catalog_items%rowtype;
  row_org uuid;
  row_proposal uuid;
begin
  if tg_op = 'DELETE' then
    row_org := old.organization_id;
    row_proposal := old.proposal_id;
  else
    row_org := new.organization_id;
    row_proposal := new.proposal_id;
  end if;
  if tg_op = 'UPDATE' and (new.id <> old.id or new.organization_id <> old.organization_id or new.proposal_id <> old.proposal_id) then
    raise exception 'proposal_items_guard: una riga non cambia offerta';
  end if;
  select * into parent from proposals p where p.organization_id = row_org and p.id = row_proposal;
  if parent.id is not null and parent.status <> 'draft' then
    raise exception 'proposal_items_guard: l''offerta non è più una bozza: le righe non cambiano'
      using errcode = 'check_violation';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'UPDATE' and old.kind is not null and new.kind is null then
    raise exception 'proposal_items_guard: il tipo della riga, una volta indicato, non torna da indicare'
      using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' and old.vat_rate is not null and new.vat_rate is null then
    raise exception 'proposal_items_guard: l''aliquota della riga, una volta indicata, non torna da indicare'
      using errcode = 'check_violation';
  end if;
  if tg_op = 'INSERT' and new.vat_rate is null then
    raise exception 'proposal_items_guard: una riga nuova ha l''aliquota IVA (dalla voce del listino o dichiarata)'
      using errcode = 'check_violation';
  end if;
  if new.catalog_item_id is null then
    if tg_op = 'INSERT' and new.kind is null then
      raise exception 'proposal_items_guard: una riga scritta a mano dichiara il tipo (product o work)'
        using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' or new.catalog_item_id is distinct from old.catalog_item_id or new.code is distinct from old.code
     or new.description <> old.description or new.unit <> old.unit or new.unit_amount <> old.unit_amount
     or new.kind is distinct from old.kind or new.vat_rate is distinct from old.vat_rate
     or new.vat_nature is distinct from old.vat_nature then
    select * into item from service_catalog_items s where s.organization_id = new.organization_id and s.id = new.catalog_item_id;
    if item.id is null or not item.active then
      raise exception 'proposal_items_guard: voce del listino inesistente o non attiva' using errcode = 'check_violation';
    end if;
    if item.currency <> parent.currency then
      raise exception 'proposal_items_guard: la voce del listino è in % e l''offerta in %', item.currency, parent.currency
        using errcode = 'check_violation';
    end if;
    -- Aliquota e natura si confrontano con la voce solo per una riga nuova o quando cambiano: una riga nata prima della
    -- 0035 (senza aliquota) resta com'è anche se intanto la voce l'ha ricevuta.
    if new.code is distinct from item.code or new.description <> item.description or new.unit <> item.unit
       or new.unit_amount <> item.unit_amount or new.kind is distinct from item.kind
       or ((tg_op = 'INSERT' or new.vat_rate is distinct from old.vat_rate or new.vat_nature is distinct from old.vat_nature)
           and (new.vat_rate is distinct from item.vat_rate or new.vat_nature is distinct from item.vat_nature)) then
      raise exception 'proposal_items_guard: una riga dal listino copia codice, descrizione, unità, importo, tipo, aliquota e natura della voce'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
--> statement-breakpoint

-- La guardia delle versioni della 0030, con IVA e totale tra i contenuti fermi fuori dalla bozza. Il resto è invariato.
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
       or new.document_ref is distinct from old.document_ref
       or new.vat_amount is distinct from old.vat_amount or new.gross_amount is distinct from old.gross_amount) then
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

-- Imponibile, IVA e totale della versione, a fine transazione (versione e righe si scrivono insieme). Con righe:
-- l'importo è la somma degli imponibili di riga; se tutte le righe hanno l'aliquota, l'IVA è la somma, per gruppo di
-- aliquota e natura, di round(imponibile del gruppo × aliquota / 100, 2) e il totale è imponibile + IVA (il CHECK
-- `proposals_vat_ck`); se almeno una riga non ha l'aliquota, o non ci sono righe, IVA e totale sono nulli. Una versione
-- senza righe tiene l'importo scritto a mano.
create or replace function proposals_items_total_check() returns trigger language plpgsql as $$
declare
  row_org uuid;
  row_proposal uuid;
  expected numeric;
  expected_vat numeric;
  lines integer;
  missing_vat integer;
  covered numeric;
  computed_vat numeric;
begin
  if tg_table_name = 'proposals' then
    row_org := new.organization_id;
    row_proposal := new.id;
  elsif tg_op = 'DELETE' then
    row_org := old.organization_id;
    row_proposal := old.proposal_id;
  else
    row_org := new.organization_id;
    row_proposal := new.proposal_id;
  end if;
  select p.amount, p.vat_amount into expected, expected_vat from proposals p
    where p.organization_id = row_org and p.id = row_proposal;
  if expected is null then
    return null;
  end if;
  select count(*), count(*) filter (where i.vat_rate is null), coalesce(sum(i.line_net_amount), 0)
    into lines, missing_vat, covered from proposal_items i
    where i.organization_id = row_org and i.proposal_id = row_proposal;
  if lines > 0 and expected <> covered then
    raise exception 'proposals_items_total: le righe sommano % su un''offerta di %', covered, expected
      using errcode = 'check_violation';
  end if;
  if lines = 0 or missing_vat > 0 then
    if expected_vat is not null then
      raise exception 'proposals_items_total: IVA indicata su una versione senza l''aliquota di ogni riga'
        using errcode = 'check_violation';
    end if;
    return null;
  end if;
  select coalesce(sum(round(g.taxable * g.vat_rate / 100, 2)), 0) into computed_vat
    from (
      select i.vat_rate, i.vat_nature, sum(i.line_net_amount) as taxable from proposal_items i
        where i.organization_id = row_org and i.proposal_id = row_proposal
        group by i.vat_rate, i.vat_nature
    ) g;
  if expected_vat is null or expected_vat <> computed_vat then
    raise exception 'proposals_items_total: IVA per aliquota % su una versione che ne dichiara %', computed_vat, coalesce(expected_vat::text, 'nessuna')
      using errcode = 'check_violation';
  end if;
  return null;
end $$;
