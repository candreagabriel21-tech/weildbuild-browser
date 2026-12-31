/**
 * test-admin-confirm.ts - pins the Admin tab's "Delete account"
 * confirmation rule (src/lib/admin-confirm.ts) to the SERVER's contract
 * for POST /admin/delete-user: `confirm` must be the player's EXACT
 * username (server: src/main/routes/admin.ts, `if (confirm !== username)`
 * -> 400 "Confirmation failed - type the player's exact username.").
 *
 * The bug this guards against (v1.2.1): the Admin tab sent the literal
 * word "YES" as `confirm` while the server kept comparing it to the
 * username, so EVERY delete failed. Both sides now describe the same rule,
 * and this test fails if either the rule or the way AdminView uses it
 * drifts again.
 *
 * Part A: unit checks of deleteConfirmMatches().
 * Part B: source invariants on AdminView.tsx (same technique as
 *         verify-pass25.ts): the literal "YES" is gone, the typed text is
 *         what gets sent, and the button is gated by the rule.
 *
 * Run:  npx tsx scripts/test-admin-confirm.ts   (from the browser repo)
 */
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { deleteConfirmMatches, DELETE_CONFIRM_MAX_LENGTH } from '../src/lib/admin-confirm';

let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, extra = '') {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(name + (extra ? ` (${extra})` : '')); console.log(`  ✗ FAIL ${name} ${extra}`); }
}

// ---------------------------------------------------------------- Part A
console.log('== deleteConfirmMatches(): what counts as a confirmation ==');
const user = 'bob';

check('the exact username confirms', deleteConfirmMatches(user, user));
check('surrounding whitespace is ignored (the trimmed text is sent)', deleteConfirmMatches('  bob\t', user));

// the regression: "YES" must never arm the button again
check('"YES" is NOT a confirmation', !deleteConfirmMatches('YES', user));
check('"yes" is NOT a confirmation', !deleteConfirmMatches('yes', user));
check('"Yes" is NOT a confirmation', !deleteConfirmMatches('Yes', user));

// exactness - usernames are case-sensitive on the server ("Bob" != "bob")
check('"Bob" does not confirm "bob" (case-sensitive, like the server)', !deleteConfirmMatches('Bob', user));
check('another player\'s name does not confirm', !deleteConfirmMatches('bobby', user));
check('a prefix of the name does not confirm', !deleteConfirmMatches('bo', user));
check('the name plus a suffix does not confirm', !deleteConfirmMatches('bob2', user));
check('an inner typo does not confirm', !deleteConfirmMatches('bbo', user));
check('an empty field never confirms', !deleteConfirmMatches('', user) && !deleteConfirmMatches('   ', user));
check('an empty username can never be confirmed', !deleteConfirmMatches('', '') && !deleteConfirmMatches('x', ''));

// legal usernames use [A-Za-z0-9_], 3-20 chars (server db/users.ts)
check('digits and underscores work', deleteConfirmMatches('Player_123', 'Player_123'));
check('mixed case names work', deleteConfirmMatches('xX_Dark_Xx', 'xX_Dark_Xx'));
const shortest = 'a'.repeat(3), longest = 'z'.repeat(20);
check('shortest legal username (3 chars) confirms', deleteConfirmMatches(shortest, shortest));
check('longest legal username (20 chars) confirms', deleteConfirmMatches(longest, longest));

// the input's maxLength must never clip a legal name (v1.2.1 had 10,
// which would have made every 11-20 char name impossible to confirm)
check(`input maxLength (${DELETE_CONFIRM_MAX_LENGTH}) never clips a 20-char username`, DELETE_CONFIRM_MAX_LENGTH >= 20);
check(`input maxLength (${DELETE_CONFIRM_MAX_LENGTH}) matches the server's deleteSchema (confirm: max 30)`, DELETE_CONFIRM_MAX_LENGTH === 30);

// fuzz: for random legal usernames, ONLY the exact string confirms
let fuzzBad = 0;
for (let i = 0; i < 2000; i++) {
  const len = 3 + Math.floor(Math.random() * 18);
  let name = '';
  for (let k = 0; k < len; k++) name += 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_'[Math.floor(Math.random() * 63)];
  if (!deleteConfirmMatches(name, name)) fuzzBad++;
  // one character swapped for another legal one -> a different account
  const pos = Math.floor(Math.random() * len);
  const swapped = name.slice(0, pos) + (name[pos] === 'a' ? 'b' : 'a') + name.slice(pos + 1);
  if (swapped !== name && deleteConfirmMatches(swapped, name)) fuzzBad++;
  // uppercase / lowercase versions -> different accounts
  if (name.toLowerCase() !== name && deleteConfirmMatches(name.toLowerCase(), name)) fuzzBad++;
  if (name.toUpperCase() !== name && deleteConfirmMatches(name.toUpperCase(), name)) fuzzBad++;
  if (deleteConfirmMatches('YES', name) || deleteConfirmMatches('yes', name)) fuzzBad++;
}
check('fuzz (2000 random names): only the exact name confirms', fuzzBad === 0, `${fuzzBad} wrong accepts`);

// ---------------------------------------------------------------- Part B
console.log('\n== AdminView.tsx uses the rule (source invariants) ==');
const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/components/app/AdminView.tsx'), 'utf8');

check('no literal confirm: "YES" is sent any more', !/confirm:\s*["'`]YES["'`]/.test(src));
check('no "Type YES" prompt is left in the UI', !/Type YES/i.test(src) && !/=== ?"YES"/.test(src));
check('the request body sends the typed confirm: { username, confirm }', /JSON\.stringify\(\{\s*username,\s*confirm\s*\}\)/.test(src));
check('deleteUser re-checks the rule before sending (not only the disabled state)', /if \(busy \|\| !deleteConfirmMatches\(confirm, username\)\) return;/.test(src));
check('the button is disabled unless deleteConfirmMatches passes for THIS row', /const deleteMatches = deleteConfirmMatches\(deleteConfirm, row\.username\);/.test(src) && /disabled=\{busy !== null \|\| !deleteMatches\}/.test(src));
check('the confirm input uses DELETE_CONFIRM_MAX_LENGTH (no hardcoded 10)', /maxLength=\{DELETE_CONFIRM_MAX_LENGTH\}/.test(src) && !/maxLength=\{10\}/.test(src));
check('the confirm input imports the rule from lib/admin-confirm', /from ["']@\/lib\/admin-confirm["']/.test(src));

console.log(`\n${'='.repeat(60)}\n${pass} passed, ${fail} failed - admin delete confirmation`);
if (fail > 0) { console.log('FAILURES:\n' + failures.map((f) => `  - ${f}`).join('\n')); }
process.exit(fail > 0 ? 1 : 0);
