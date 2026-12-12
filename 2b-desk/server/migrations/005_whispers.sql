-- Whispers: short private messages between staff (agent ↔ supervisor, and
-- agent ↔ agent while a supervisor allows it). The customer never sees them.
-- A whisper can point at a chat ("about this customer").
CREATE TABLE desk.whispers (
  id              bigserial PRIMARY KEY,
  from_user       int NOT NULL REFERENCES desk.users(id),
  to_user         int NOT NULL REFERENCES desk.users(id),
  body            text NOT NULL,
  conversation_id bigint REFERENCES desk.conversations(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL,
  read_at         timestamptz,
  CHECK (from_user <> to_user)
);
-- One thread per pair of people, newest last.
CREATE INDEX whispers_pair_idx ON desk.whispers (LEAST(from_user, to_user), GREATEST(from_user, to_user), id);
CREATE INDEX whispers_from_idx ON desk.whispers (from_user, id);
CREATE INDEX whispers_to_idx ON desk.whispers (to_user, id);
CREATE INDEX whispers_unread_idx ON desk.whispers (to_user) WHERE read_at IS NULL;
