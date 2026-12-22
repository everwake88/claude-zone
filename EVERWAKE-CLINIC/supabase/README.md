# Database

- `migrations/`: the schema, then who may read and change what, then the booking functions.
- `seed.sql`: the demo clinic. Everyone in it is fictional.
- `setup.sql`: all of the above in one file, for the Supabase SQL Editor. Generated: after changing a
  migration run `npm run db:bundle`.
- `tests/`: what each role can and cannot do, and the booking rules. `npm run db:test`.

Never edit a migration that is already on a live project. Add a new one.
