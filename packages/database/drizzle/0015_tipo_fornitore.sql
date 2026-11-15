-- Tipo del fornitore (15/11/2026, decisione del proprietario): il tipo si cambia dalla modifica del fornitore.
-- Da fornitore ad agente di vendita sempre; da agente a fornitore solo se non resta nulla che appartiene a un agente.
-- Fino alla 0014 nessun vincolo legava al tipo `sales_agent` accordi, righe di provvigione, pagamenti e trattative:
-- l'API controllava il tipo solo alla creazione, e un aggiornamento diretto del tipo lasciava dati incoerenti.
--
-- 1. `suppliers_kind_guard`: un agente con accordi (anche chiusi), righe di provvigione (in qualunque stato),
--    pagamenti di provvigioni o trattative che lo indicano come agente non torna fornitore (errore 23001,
--    restrict_violation). Nulla viene cancellato o scollegato per far passare il cambio.
-- 2. `require_sales_agent`: accordi, righe di provvigione, pagamenti e trattative con agente si scrivono solo su un
--    agente di vendita (errore 23514, check_violation). Il fornitore indicato si legge con `for share`: il lucchetto
--    entra in conflitto con l'aggiornamento della riga del fornitore, così un cambio di tipo e un accordo nuovo in
--    corsa non passano entrambi (uno aspetta l'altro e poi rilegge). Un fornitore di un'altra azienda non si trova
--    e resta il rifiuto della chiave esterna composta (0003).
--
-- Solo funzioni e trigger: nessuna riga esistente viene letta, modificata o cancellata dalla migrazione, e i trigger
-- valgono per le scritture successive.

create function suppliers_kind_guard() returns trigger language plpgsql as $$
declare
  agreements int;
  commission_rows int;
  payments int;
  opportunities_count int;
begin
  select count(*) into agreements from commission_agreements a
    where a.organization_id = old.organization_id and a.supplier_id = old.id;
  select count(*) into commission_rows from commissions c
    where c.organization_id = old.organization_id and c.supplier_id = old.id;
  select count(*) into payments from commission_payments p
    where p.organization_id = old.organization_id and p.supplier_id = old.id;
  select count(*) into opportunities_count from opportunities o
    where o.organization_id = old.organization_id and o.sales_agent_id = old.id;
  if agreements + commission_rows + payments + opportunities_count > 0 then
    raise exception 'suppliers_kind_guard: l''agente di vendita ha % accordi, % righe di provvigione, % pagamenti e % trattative: non torna fornitore',
      agreements, commission_rows, payments, opportunities_count
      using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint

create trigger suppliers_kind_guard before update of kind on suppliers
  for each row when (old.kind = 'sales_agent' and new.kind is distinct from 'sales_agent')
  execute function suppliers_kind_guard();
--> statement-breakpoint

-- Argomento del trigger: la colonna che indica l'agente (supplier_id o sales_agent_id).
create function require_sales_agent() returns trigger language plpgsql as $$
declare
  agent uuid := (to_jsonb(new) ->> tg_argv[0])::uuid;
  agent_kind text;
begin
  if agent is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and agent is not distinct from (to_jsonb(old) ->> tg_argv[0])::uuid then
    return new;
  end if;
  select s.kind into agent_kind from suppliers s
    where s.organization_id = new.organization_id and s.id = agent
    for share;
  if found and agent_kind <> 'sales_agent' then
    raise exception 'sales_agent_required: % indica un fornitore che non è un agente di vendita', tg_table_name
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint

create trigger commission_agreements_sales_agent before insert or update of supplier_id on commission_agreements
  for each row execute function require_sales_agent('supplier_id');
--> statement-breakpoint
create trigger commissions_sales_agent before insert on commissions
  for each row execute function require_sales_agent('supplier_id');
--> statement-breakpoint
create trigger commission_payments_sales_agent before insert on commission_payments
  for each row execute function require_sales_agent('supplier_id');
--> statement-breakpoint
create trigger opportunities_sales_agent before insert or update of sales_agent_id on opportunities
  for each row execute function require_sales_agent('sales_agent_id');
