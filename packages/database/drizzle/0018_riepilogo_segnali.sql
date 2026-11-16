-- Riepilogo del mattino: numero dei segnali attivi del cruscotto dell'amministrazione (anno in corso), calcolato dal
-- worker con la stessa composizione dell'API. Solo il conteggio, mai quali segnali né i loro valori. Vuoto quando il
-- calcolo non è riuscito (il riepilogo parte senza quella riga) e per ogni avviso che non è un riepilogo. Come gli
-- altri conteggi del riepilogo, non cambia dopo l'inserimento.
alter table notifications add column digest_signals integer;
--> statement-breakpoint
alter table notifications add constraint notifications_digest_signals_ck
  check (digest_signals is null or (kind = 'digest' and digest_signals >= 0));
--> statement-breakpoint
create function notifications_digest_signals_guard() returns trigger language plpgsql as $$
begin
  if new.digest_signals is distinct from old.digest_signals then
    raise exception 'notifications_guard: tipo, chiave e conteggi di un avviso non cambiano';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger notifications_digest_signals_guard before update on notifications
  for each row execute function notifications_digest_signals_guard();
