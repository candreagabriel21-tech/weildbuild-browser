// WeildBuild, admin "Delete account" confirmation rule
// (used by AdminView.tsx and pinned by scripts/test-admin-confirm.ts)
//
// The server's /admin/delete-user requires `confirm` to be the player's
// EXACT username (src/main/routes/admin.ts: `if (confirm !== username)`
// -> 400 "Confirmation failed"). v1.2.1 changed the Admin tab to send the
// literal word "YES" instead, so every delete failed with that 400.
// This module is the single description of the rule on the client, and the
// Delete button arms only when it passes:
//
//   • the typed text must equal the username EXACTLY (case-sensitive,
//     no fuzzy match - usernames are case-sensitive on the server too,
//     "Bob" and "bob" are different accounts)
//   • surrounding whitespace is ignored (the trimmed text is what gets sent)
//   • "YES" / "yes" / anything else is NOT a confirmation

/** Longest value the server accepts for `confirm` (deleteSchema: z.string().max(30)).
 *  Real usernames are 3-20 chars (db/users.ts), so this never blocks a valid name. */
export const DELETE_CONFIRM_MAX_LENGTH = 30;

/** True when `typed` is an acceptable confirmation for deleting `username`. */
export function deleteConfirmMatches(typed: string, username: string): boolean {
  if (!username) return false;
  return typed.trim() === username;
}
