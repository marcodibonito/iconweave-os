-- Data di chiusura della trattativa (21/11/2026), per il consuntivo e gli indicatori del primo caso d'uso (UC 01).
-- Nessuna tabella nuova: restano 58.
-- 1. `opportunities.closed_at`: istante in cui la trattativa è entrata in `won` o `lost`, nullo altrimenti (CHECK).
-- 2. Lo scrive solo il database (`opportunities_closed_at_guard`, prima di ogni inserimento e aggiornamento):
--    entrando in `won`/`lost` vale l'ora della transazione (`now()`); restando chiusa resta quella di prima, qualunque
--    valore si provi a scrivere; uscendo da `won`/`lost` (l'API oggi non riapre, ma la regola resta coerente) torna nullo.
--    Così nessuno lo scrive a mano in modo incoerente.
-- 3. Le trattative già chiuse prima di questa migrazione restano con `closed_at` nullo: «data di chiusura non
--    registrata». Nessuna data inventata (non si usa `updated_at` come sostituto).

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Colonna e vincolo
-- ---------------------------------------------------------------------------------------------------------------
alter table opportunities
  add column closed_at timestamptz,
  add constraint opportunities_closed_at_ck check (closed_at is null or stage in ('won', 'lost'));
--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Guardia: la data la mette il database
-- ---------------------------------------------------------------------------------------------------------------
create function opportunities_closed_at_guard() returns trigger language plpgsql as $$
begin
  if new.stage in ('won', 'lost') then
    if tg_op = 'INSERT' or old.stage not in ('won', 'lost') then
      -- entra adesso in una fase di chiusura: l'ora della transazione
      new.closed_at := now();
    else
      -- era già chiusa: la data resta quella registrata (anche nulla, per le chiusure prima della migrazione 0038)
      new.closed_at := old.closed_at;
    end if;
  else
    new.closed_at := null;
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger opportunities_closed_at_guard before insert or update on opportunities
  for each row execute function opportunities_closed_at_guard();
