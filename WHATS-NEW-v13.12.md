# WeildBuild v13.12 — What's New

This update gives WeildBuild a WRITTEN language. You can now type your
game's rules as text instead of (or alongside) snapping coding blocks.

---

## 1. WeildScript — you can WRITE your rules now

The Code editor has a new toggle at the top: **Blocks | Text**. Text mode
is a real written language called **WeildScript**, designed to read like
plain instructions:

```
# name: Coin door
when touched by players:
  change object coins by 1
  play sound chime volume 0.7
  print "Coins!"

when coins is 10:
  teleport player to "ExitPad" top offset 0, 2, 0
  print "You win!" at the top bold for 5 seconds
```

**Why it works everywhere instantly:** WeildScript compiles to the exact
same rules the block editor produces — the same model the WeildCode
engine runs, the game servers run, and .wbworld files store. A rule you
typed by hand is byte-for-byte the same as one you built with blocks.
You can even switch **Blocks ⇄ Text** mid-edit and back without losing
anything (the ids survive, so nothing gets duplicated).

**Writing it:**
- A rule starts with a **trigger line** that ends with `:` — its
  **actions are indented** underneath (2 spaces; Tab inserts them).
- Text goes in quotes (`"red"`), numbers don't (`5`), and a bare word is
  a variable (`score`).
- `# comment` lines are notes. `# name: Foo` names the rule below it.
- Put `off` in front of a trigger or action to disable it.
- `repeat 3 times:` and `tell "Lever" to:` open an indented block for
  their nested actions.
- Math works anywhere a number goes: `change score to score * 2`,
  `wait sqrt(16) seconds`, `move by speed, 0, 0`.

**Help while you type:** the editor highlights your script (triggers in
amber, actions in blue, strings in green, numbers in cyan), shows line
numbers, and underlines error lines in red with a plain-English message
under the editor — "I don't know a trigger like 'when blorped'" — while
the rest of your rules keep parsing. A built-in **Cheat sheet** button
lists every trigger and action. Your last view (Blocks or Text) is
remembered for next time.

**Extras:**
- The old "advanced text" rules are upgraded to WeildScript
  automatically the first time you see them.
- Custom rules work in Text mode too — click a saved rule to insert it
  as text at the cursor.
- `damage player by 10`, `heal player by 5`, `teleport player by 0, 5, 0`
  and other friendlier phrasings are accepted; the cheat sheet shows the
  canonical ones.
- If the block editor ever fails to load, the error screen now offers
  "Write it as text instead".

## 2. The Sign Out card shows a warning sign

The Sign Out card in Settings (and the small sign out button in the top
bar) now shows a caution / warning triangle instead of the door icon —
signing out is destructive for guest sessions (the whole session is
deleted), so the icon now says so.

## 3. Under the hood

- New module `src/lib/weildscript/` — the whole language (parser,
  emitter, highlighter, cheat sheet) with a 183-check test suite
  (`npm run test:weildscript`) that round-trips every trigger and
  action, verifies block-compiler parity (a rule typed by hand survives
  a trip through the blocks view unchanged), and covers the friendly
  error messages.
- `CodeEditor.tsx` reworked into a two-view editor over a shared draft:
  the store is only written when you close the dialog or switch
  Object/Game mode — switching views never touches it.
- `tsconfig.json` target bumped ES2017 → ES2019 (named capture groups).
- No server changes: the rule model is untouched, so game hosts,
  published games and .wbworld files work as they are.
