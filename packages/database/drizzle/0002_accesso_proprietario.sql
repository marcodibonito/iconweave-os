-- Accesso del proprietario: sessioni sul server, ultimo passo TOTP usato, errori del secondo fattore.
-- I tempi (scadenze, errori recenti) li decide il codice con il proprio orologio: qui solo vincoli di coerenza.

create table owner_sessions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  user_id         uuid not null references users(id),
  token_hash      text not null,               -- SHA-256 esadecimale del token del cookie; il token non si salva
  status          text not null default 'pending'
                  check (status in ('pending', 'active', 'locked', 'revoked')),
  failed_attempts integer not null default 0,  -- codici errati su questa sessione
  expires_at      timestamptz not null,
  verified_at     timestamptz,                 -- secondo fattore superato
  revoked_at      timestamptz,                 -- uscita o sostituzione
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint owner_sessions_token_hash_uq unique (token_hash),
  constraint owner_sessions_token_hash_ck check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint owner_sessions_attempts_ck check (failed_attempts between 0 and 5),
  -- cinque errori e la sessione è bloccata; bloccata solo con cinque errori (l'uscita può revocarla comunque)
  constraint owner_sessions_locked_ck check (status = 'revoked' or (status = 'locked') = (failed_attempts = 5)),
  constraint owner_sessions_active_ck check (status <> 'active' or verified_at is not null),
  constraint owner_sessions_revoked_ck check ((status = 'revoked') = (revoked_at is not null)),
  constraint owner_sessions_expiry_ck check (expires_at > created_at)
);
create index owner_sessions_user_idx on owner_sessions (organization_id, user_id);

-- Ultimo passo TOTP accettato per utente: ogni passo vale una volta sola.
create table owner_totp_state (
  user_id         uuid primary key references users(id),
  organization_id uuid not null references organizations(id),
  last_used_step  bigint not null check (last_used_step >= 0),
  updated_at      timestamptz not null default now()
);

create function owner_totp_state_forward_only() returns trigger language plpgsql as $$
begin
  if new.last_used_step <= old.last_used_step then
    raise exception 'owner_totp_state_forward_only: il passo TOTP % non supera l''ultimo usato %',
      new.last_used_step, old.last_used_step;
  end if;
  if new.user_id <> old.user_id or new.organization_id <> old.organization_id then
    raise exception 'owner_totp_state_forward_only: utente e azienda non cambiano';
  end if;
  return new;
end $$;

create trigger owner_totp_state_forward_only before update on owner_totp_state
  for each row execute function owner_totp_state_forward_only();

-- Codici errati, in sola aggiunta: servono al blocco globale (10 errori in 15 minuti).
create table owner_login_failures (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id),
  user_id         uuid not null references users(id),
  session_id      uuid not null references owner_sessions(id),
  occurred_at     timestamptz not null default now()
);
create index owner_login_failures_recent_idx on owner_login_failures (organization_id, occurred_at);

create function owner_login_failures_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'owner_login_failures_append_only: il registro degli errori è in sola aggiunta';
end $$;

create trigger owner_login_failures_append_only before update or delete on owner_login_failures
  for each row execute function owner_login_failures_append_only();
