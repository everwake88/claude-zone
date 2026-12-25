-- Everwake Travel · your own account, without a terminal (Supabase → SQL Editor → Run).
-- It answers with a one-time code, good for 24 hours: sign in with it and choose your password. Run it again for a new code.
create extension if not exists pgcrypto with schema extensions;
with p as (select string_agg(substr('23456789', 1 + (get_byte(extensions.gen_random_bytes(1), 0) + 0 * i) % 8, 1), '') as code from generate_series(1, 12) i),
u as (
  insert into travel.users (username, name, password_hash, temp_hash, temp_expires_at, must_change_password, is_platform_admin)
  select 'everwake', 'Everwake', '!', extensions.crypt(code, extensions.gen_salt('bf', 10)), now() + interval '24 hours', true, true from p
  on conflict (lower(username)) do update set temp_hash = excluded.temp_hash, temp_expires_at = excluded.temp_expires_at, active = true, is_platform_admin = true
  returning username)
select u.username, p.code as one_time_code from u, p;
