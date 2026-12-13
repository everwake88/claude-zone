-- The developer account, one-time passwords, the account history and shifts.
--
--   * role 'developer': sees everything, is seen by nobody, has no status and
--     takes no chats. Which username it is comes from DEVELOPER_USERNAMES.
--   * A new account (or a reset) gets a one-time password. It works for one
--     sign-in only; the person then chooses their own password, which is
--     stored as a hash only and is never shown to anyone.
--   * desk.auth_events is the account history the developer reads: who made
--     which account, sign-ins, failed sign-ins, forgotten passwords, resets,
--     check-ins and check-outs, and dashboards opened outside working hours.
--   * The one-time password is kept, encrypted with a key only the developer's
--     16-digit code unlocks (desk.developer_key), so the developer can see it.

ALTER TABLE desk.users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE desk.users ADD CONSTRAINT users_role_check
  CHECK (role IN ('agent', 'supervisor', 'admin', 'developer'));

ALTER TABLE desk.users
  ADD COLUMN must_change_password boolean NOT NULL DEFAULT false, -- signed in with a one-time password
  ADD COLUMN temp_issued_at   timestamptz,                         -- the current one-time password
  ADD COLUMN temp_issued_by   int REFERENCES desk.users(id),
  ADD COLUMN temp_expires_at  timestamptz,
  ADD COLUMN temp_used_at     timestamptz,                         -- set by its one sign-in
  ADD COLUMN password_set_at  timestamptz,                         -- when they chose their own
  ADD COLUMN shift            jsonb;                               -- working hours; NULL = not set

-- Opened outside the person's working hours (NULL = no hours set for them).
ALTER TABLE desk.sessions ADD COLUMN off_hours boolean;

CREATE TABLE desk.auth_events (
  id         bigserial PRIMARY KEY,
  type       text NOT NULL,          -- account_created | password_reset | temp_password_used | password_set
                                     -- | password_changed | login | login_failed | logout | forgot_requested
                                     -- | forgot_dismissed | account_suspended | account_restored
                                     -- | role_changed | shift_set | dashboard_open | secret_revealed | key_set
  user_id    int REFERENCES desk.users(id),   -- whose account
  actor_id   int REFERENCES desk.users(id),   -- who did it (NULL = the person themselves / nobody signed in)
  username   text,                            -- as typed, for failed sign-ins and forgotten passwords
  created_at timestamptz NOT NULL,
  ip         text,
  user_agent text,
  off_hours  boolean,
  data       jsonb NOT NULL DEFAULT '{}',
  secret_enc text                             -- a one-time password, sealed for the developer key
);
CREATE INDEX auth_events_time_idx ON desk.auth_events (created_at DESC, id DESC);
CREATE INDEX auth_events_user_idx ON desk.auth_events (user_id, created_at DESC);
CREATE INDEX auth_events_type_idx ON desk.auth_events (type, created_at DESC);

-- "I forgot my password" from the sign-in page, waiting for a supervisor.
CREATE TABLE desk.password_requests (
  id          bigserial PRIMARY KEY,
  user_id     int REFERENCES desk.users(id),  -- NULL when the username does not exist
  username    text NOT NULL,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'issued', 'dismissed')),
  ip          text,
  created_at  timestamptz NOT NULL,
  resolved_at timestamptz,
  resolved_by int REFERENCES desk.users(id)
);
CREATE INDEX password_requests_open_idx ON desk.password_requests (created_at) WHERE status = 'pending';

-- One row: the developer's 16-digit code (hashed) and the key pair it unlocks.
CREATE TABLE desk.developer_key (
  id              int PRIMARY KEY CHECK (id = 1),
  key_hash        text NOT NULL,
  kdf_salt        text NOT NULL,
  public_key      text NOT NULL,
  private_key_enc text NOT NULL,
  set_at          timestamptz NOT NULL,
  set_by          int REFERENCES desk.users(id)
);
