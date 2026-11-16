-- Tema dell'interfaccia (16/11/2026): preferenza di ogni utente nella sua azienda.
--
-- `user_interface_settings`: tema scelto (`green`, `blue`, `custom`) e colori personalizzati, conservati anche quando
-- il tema non è `custom`. Nessuna riga ⇒ tema predefinito `green` (versione 0, lo dice l'API). Versione per il
-- compare-and-set, come `notification_settings`: la prima è 1, ogni modifica è la precedente + 1; nessuna cancellazione.
-- I colori finiscono dentro un `<style>` dell'interfaccia: il database accetta solo un oggetto JSON con nomi
-- `^[a-z][a-z0-9-]{0,39}$` e valori stringa `^#[0-9a-f]{6}$` (minuscoli), al più 100. Quali nomi siano ammessi lo
-- controlla l'API (`THEME_COLOR_KEYS` di `@iconweave/contracts`), perché l'elenco cambierà nel tempo.
-- Non è un'azione degli agenti: niente Governor, audit né registro delle azioni. Nessuna riga esistente cambia.

create function theme_colors_valid(colors jsonb) returns boolean language sql immutable as $$
  select case
    when coalesce(jsonb_typeof(colors), '') <> 'object' then false
    else (select count(*) <= 100 from jsonb_object_keys(colors))
      and not exists (
        select 1
        from jsonb_each(colors) as entry(key, value)
        where entry.key !~ '^[a-z][a-z0-9-]{0,39}$'
          or jsonb_typeof(entry.value) <> 'string'
          or (entry.value #>> '{}') !~ '^#[0-9a-f]{6}$'
      )
  end
$$;
--> statement-breakpoint

create table user_interface_settings (
  organization_id uuid not null references organizations(id),
  user_id         uuid not null,
  theme           text not null,
  custom_colors   jsonb not null default '{}'::jsonb,
  version         integer not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint user_interface_settings_pkey primary key (organization_id, user_id),
  constraint user_interface_settings_user_fkey foreign key (organization_id, user_id) references users (organization_id, id),
  constraint user_interface_settings_theme_ck check (theme in ('green', 'blue', 'custom')),
  constraint user_interface_settings_colors_ck check (theme_colors_valid(custom_colors)),
  constraint user_interface_settings_version_ck check (version >= 1)
);
--> statement-breakpoint

-- Versioni in fila: la prima è 1, ogni modifica è la precedente + 1 (il compare-and-set lo fa l'API).
create function user_interface_settings_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'user_interface_settings_guard: le preferenze dell''interfaccia non si cancellano';
  end if;
  if tg_op = 'INSERT' then
    if new.version <> 1 then
      raise exception 'user_interface_settings_guard: la prima versione è 1, non %', new.version using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if new.organization_id <> old.organization_id then
    raise exception 'user_interface_settings_guard: l''azienda non cambia';
  end if;
  if new.user_id <> old.user_id then
    raise exception 'user_interface_settings_guard: l''utente non cambia';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'user_interface_settings_guard: la versione nuova è %, non %', old.version + 1, new.version using errcode = 'check_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger user_interface_settings_guard before insert or update or delete on user_interface_settings
  for each row execute function user_interface_settings_guard();
