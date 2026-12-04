// Takes the dashboard screenshots the video shows: the real dashboard, in English, with the demo
// company (database/seed/demo.sql plus a month of activity), at twice the pixels so zooms stay sharp.
//
//   node video/capture.cjs            (dashboard on http://localhost:3100, demo HR login)
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const path = require('path');
const B = process.env.BASE || 'http://localhost:3100';
const OUT = path.join(__dirname, 'shots');
const DB = process.env.DEMO_DB || 'everwake_salary_test';
const sql = (q) => execSync(`psql -X -At -d ${DB}`, { input: q, env: { ...process.env, PGHOST: 'localhost', PGUSER: 'postgres', PGPASSWORD: process.env.PGPASSWORD || 'pg' } }).toString().trim();

(async () => {
  const user = sql("select id from salary.hr_users where email = 'mona@nile.example'");
  // the instructions page with a little history: two word rules and one saved change
  sql(`delete from salary.word_rules;
       delete from salary.agent_instructions where id > (select min(id) from salary.agent_instructions);
       insert into salary.word_rules (say, avoid, created_by) values ('مرتب', 'راتب', '${user}'), (null, 'تم بنجاح', '${user}'), ('حضرتك', 'سيادتك', '${user}');
       insert into salary.agent_instructions (body, note, saved_by)
         select body || E'\\n\\nKeep replies to three short lines unless they ask for the full breakdown.', 'shorter replies', '${user}'
         from salary.agent_instructions order by id limit 1;
       update salary.settings set ask_phone = false;`);

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  await p.goto(B + '/login');
  await p.fill('input[type=email]', 'mona@nile.example');
  await p.fill('input[type=password]', 'demo-password-1');
  await p.click('button[type=submit]');
  await p.waitForFunction(() => location.pathname === '/');
  await ctx.addCookies([{ name: 'lang', value: 'en', url: B }]);
  // no motion in the stills: everything already in place
  await p.emulateMedia({ reducedMotion: 'reduce' });

  const shot = async (name, url, opts = {}) => {
    await p.goto(B + url);
    await p.waitForLoadState('networkidle');
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(opts.wait ?? 1200);
    if (opts.before) await opts.before();
    await p.screenshot({ path: path.join(OUT, name + '.png'), fullPage: !!opts.full });
    console.log('shot', name);
  };

  await shot('overview', '/', { full: true, wait: 2200 });
  await shot('sheet', '/sheets/da7f8198-15a4-4703-8888-88e5b571da6f', { full: true });
  await shot('sheets', '/sheets', { full: true });
  await shot('identity-before', '/identity', { full: true });
  sql('update salary.settings set ask_phone = true;');
  await shot('identity-after', '/identity', { full: true });
  sql('update salary.settings set ask_phone = false;');
  await shot('instructions', '/instructions', { full: true });
  const dispute = sql("select id from salary.disputes where ticket_no = 2");
  await shot('disputes', '/disputes?id=' + dispute, { full: true });
  await shot('chats', '/conversations?id=255ca45f-fb27-4299-9790-6c466a0a4af4', { full: true, wait: 1600 });
  await b.close();

  // leave the demo database as it was
  sql(`delete from salary.word_rules;
       delete from salary.agent_instructions where id > (select min(id) from salary.agent_instructions);`);
})();
