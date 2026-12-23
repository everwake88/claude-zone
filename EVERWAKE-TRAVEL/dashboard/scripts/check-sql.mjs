#!/usr/bin/env node
// Asks the database to parse every SQL statement written in the dashboard, so a column or function that does not exist is found
// here and not by a colleague opening a screen. Nothing is run: PREPARE only checks.
//   DATABASE_URL=postgres://… npm run check-sql        (a database the migrations have built)
import { createRequire } from 'node:module'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import pg from 'pg'; const ts = createRequire(import.meta.url)('typescript');
if (!process.env.DATABASE_URL) { console.error('usage: DATABASE_URL=… npm run check-sql'); process.exit(1); }
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'); const files = fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(root, 'src', f));
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: process.env.DATABASE_SSL !== 'no-verify' } }); await db.connect(); await db.query('set client_min_messages = error');
let checked = 0, n = 0; const wrong = [], open = [];
/** every text a piece of code can give: both sides of a condition, a constant's value; null when only running it would tell */
function texts(node, scope) {
  if (ts.isStringLiteralLike(node)) return [node.text]; if (ts.isNumericLiteral(node)) return [node.text]; if (ts.isBinaryExpression(node) && [ts.SyntaxKind.AsteriskToken, ts.SyntaxKind.MinusToken].includes(node.operatorToken.kind)) return ['1']; if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return texts(node.expression, scope);
  if (ts.isConditionalExpression(node)) { const a = texts(node.whenTrue, scope), b = texts(node.whenFalse, scope); return a && b ? [...a, ...b] : null; }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) { const a = texts(node.left, scope), b = texts(node.right, scope); return a && b ? a.flatMap((x) => b.map((y) => x + y)).slice(0, 24) : null; }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return texts(node.right, scope);
  if (ts.isTemplateExpression(node)) { let out = [node.head.text]; for (const s of node.templateSpans) { const v = texts(s.expression, scope); if (!v) return null; out = out.flatMap((x) => v.map((y) => x + y + s.literal.text)).slice(0, 48); } return out; }
  if (ts.isElementAccessExpression(node) || ts.isPropertyAccessExpression(node)) { let o = node.expression; if (ts.isIdentifier(o)) o = scope.get(o.text); while (o && ts.isAsExpression(o)) o = o.expression; if (!o || !ts.isObjectLiteralExpression(o)) return null; const one = ts.isPropertyAccessExpression(node) ? node.name.text : null; const out = []; for (const x of o.properties) { if (!ts.isPropertyAssignment(x)) return null; if (one && x.name.getText().replace(/['"]/g, '') !== one) continue; const v = texts(x.initializer, scope); if (!v) return null; out.push(...v); } return out.length ? out : null; }
  if (ts.isIdentifier(node)) { const d = scope.get(node.text); return d ? texts(d, scope) : null; }
  return null;
}
for (const f of files) {
  const src = ts.createSourceFile(f, fs.readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS); const scope = new Map(); const calls = [];
  const see = (x) => { if (ts.isVariableDeclaration(x) && ts.isIdentifier(x.name) && x.initializer) scope.set(x.name.text, x.initializer);
    if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && ['q', 'one', 'val', 'query'].includes(x.expression.name.text) && x.arguments[0]) calls.push(x.arguments[0]); ts.forEachChild(x, see); }; see(src);
  for (const a of calls) {
    const where = `${path.relative(root, f)}:${src.getLineAndCharacterOfPosition(a.getStart()).line + 1}`; const list = texts(a, scope);
    if (!list) { if (/\b(select|insert|update|delete)\b/i.test(a.getText())) open.push([where, a.getText().slice(0, 200)]); continue; }
    for (const sql of new Set(list)) { if (!/^\s*(select|insert|update|delete|with)\b/i.test(sql)) continue; checked++; const name = `s${++n}`; try { await db.query(`prepare ${name} as ${sql}`); await db.query(`deallocate ${name}`); } catch (e) { if (e.code === '42P18') continue; wrong.push([where, e.message, sql.slice(Math.max(0, (Number(e.position) || 0) - 60 - `prepare ${name} as `.length), (Number(e.position) || 0) + 60)]); } }
  }
}
await db.end(); if (process.argv.includes('--open')) for (const [w, s] of open) console.log(`? ${w}  ${s.replace(/\s+/g, ' ')}`);
for (const [w, m, s] of wrong) console.log(`✗ ${w}  ${m}\n    …${s.replace(/\s+/g, ' ')}…`);
console.log(`${checked} statements checked, ${wrong.length} wrong, ${open.length} built while running (not checked)`); process.exit(wrong.length ? 1 : 0);
