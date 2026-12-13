// Give any account a new one-time password from the server's terminal.
// This is how the developer account gets back in if its password is lost
// (nobody in the dashboard can reset the developer).
//   npm run users:reset -- --username abdel_admin
// The person is signed out; the one-time password works for one sign-in,
// then they choose their own.
import { config } from '../src/config.js';
import { createDb } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { issueOneTimePassword, logAuth } from '../src/accounts.js';

const args = process.argv.slice(2);
const i = args.indexOf('--username');
const username = (i >= 0 ? args[i + 1] : '').toLowerCase();
if (!username) {
  console.error('Usage: npm run users:reset -- --username user.name');
  process.exit(1);
}

const db = createDb(config.databaseUrl, { ssl: config.databaseSsl });
try {
  await migrate(db, { info: () => {} });
  const at = new Date();
  const user = await db.one('SELECT id, full_name, is_active FROM desk.users WHERE lower(username) = $1', [username]);
  if (!user) {
    console.error('No account with that username.');
    process.exitCode = 1;
  } else {
    const temp = await db.tx(async (c) => {
      const t = await issueOneTimePassword(c, user.id, { at });
      await c.q(
        `UPDATE desk.sessions SET checked_out_at = $2, checkout_reason = 'disabled'
          WHERE user_id = $1 AND checked_out_at IS NULL`,
        [user.id, at],
      );
      await logAuth(c, { type: 'password_reset', user: user.id, at, secret: t.password, data: { by: 'command line' } });
      return t;
    });
    console.log(`New one-time password for ${user.full_name} (${username}): ${temp.password}`);
    console.log(`It works for one sign-in until ${temp.expires_at.toISOString()}; then they choose their own.`);
    if (!user.is_active) console.log('Note: this account is switched off. Switch it on from the Developer page or Team page.');
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
