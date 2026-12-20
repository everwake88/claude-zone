-- =====================================================================
-- Everwake Salary · 006 · HR accounts: usernames and one-time passwords
--
-- Nobody knows anyone else's password:
--   · an admin (or HR, for HR accounts) creates an account with a username and a role, and gets a
--     one-time password to hand over; the new person signs in with it once and chooses their own
--   · "forgot my password" sends a request to the admins; one of them gives a new one-time
--     password, which also signs that account out everywhere
--
--   username         what they sign in with (existing accounts keep their email as their username)
--   temp_hash        the one-time password, hashed; cleared the moment it is used
--   temp_expires_at  after this it no longer works
--   must_change_password  signed in with a one-time password: choose your own before anything else
--   pw_version       goes up whenever the password changes or is reset: older sign-ins stop working
--   reset_requested_at    "I forgot my password", waiting for an admin
-- Safe to run again.
-- =====================================================================

alter table salary.hr_users add column if not exists username text;
update salary.hr_users set username = lower(email) where username is null;
alter table salary.hr_users alter column username set not null;
alter table salary.hr_users alter column email drop not null;
create unique index if not exists hr_users_username on salary.hr_users (lower(username));

alter table salary.hr_users add column if not exists temp_hash text;
alter table salary.hr_users add column if not exists temp_expires_at timestamptz;
alter table salary.hr_users add column if not exists must_change_password boolean not null default false;
alter table salary.hr_users add column if not exists pw_version integer not null default 0;
alter table salary.hr_users add column if not exists password_changed_at timestamptz;
alter table salary.hr_users add column if not exists reset_requested_at timestamptz;
alter table salary.hr_users add column if not exists created_by uuid references salary.hr_users (id) on delete set null;
