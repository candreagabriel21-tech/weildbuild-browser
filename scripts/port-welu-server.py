#!/usr/bin/env python3
"""Wire world-runtime.ts (the gamehost) for WeLua — matches its dynamic
import pattern. (Engine copies already synced in the previous step.)"""
import sys

WR = "/home/z/my-project/platform/extracted/WeildBuild/server/src/gamehost/runtime/world-runtime.ts"
src = open(WR).read()
report = []

def insert_after(anchor, insert, label, count=1):
    global src
    n = src.count(anchor)
    if n != count:
        print(f"FAIL {label}: anchor found {n}x, expected {count}")
        sys.exit(1)
    src = src.replace(anchor, anchor + insert, count)
    report.append(f"OK {label}")

def replace(old, new, label, count=1):
    global src
    n = src.count(old)
    if n != count:
        print(f"FAIL {label}: anchor found {n}x, expected {count}")
        sys.exit(1)
    src = src.replace(old, new, count)
    report.append(f"OK {label}")

# dynamic import alongside the engine's
replace(
  "  const { weildCodeEngine } = await import('../../../engine/weildcode-engine');",
  "  const { weildCodeEngine } = await import('../../../engine/weildcode-engine');\n  const { weluRuntime } = await import('../../../engine/welu/welu-runtime');",
  "welu dynamic import")

# lifecycle: start with the engine
insert_after("    weildCodeEngine.start();",
             "\n    // v7.4: WeLua runs on the gamehost with FULL world authority —\n    // scripts' world changes apply for everyone; player-only effects go\n    // through the same per-player effect queue the rules use.\n    try { weluRuntime.setWorldAuthority(true); weluRuntime.start(); } catch (e) { console.error('[WeLua] gamehost start failed', e); }",
             "welu start")
insert_after("    try { weildCodeEngine.stop(); } catch { /* already stopped */ }",
             "\n    try { weluRuntime.stop(); } catch { /* already stopped */ }",
             "welu stop")

# events: mirror each engine dispatch with the welu twin
twins = [
    ("try { weildCodeEngine.handlePlayerJoined(username); } catch { /* never kill the sim */ }",
     "\n        try { weluRuntime.handlePlayerJoined(username); } catch { /* never kill the sim */ }",
     "join"),
    ("try { weildCodeEngine.handlePlayerLeft(leaving.username); } catch { /* never kill the sim */ }",
     "\n        try { weluRuntime.handlePlayerLeft(leaving.username); } catch { /* never kill the sim */ }",
     "leave"),
    ("try { weildCodeEngine.handleClick(m.partId, username); } catch { /* rules must never kill the sim */ }",
     "\n        try { weluRuntime.handleClick(m.partId, username); } catch { /* never kill the sim */ }",
     "click"),
    ("try { weildCodeEngine.handleChatMessage(username, String(m.message)); } catch { /* never kill the sim */ }",
     "\n        try { weluRuntime.handleChat(username, String(m.message)); } catch { /* never kill the sim */ }",
     "chat"),
    ("try { weildCodeEngine.handleTouch(id, 'player', p.username); } catch { /* never kill the sim */ }",
     "\n          try { weluRuntime.handleTouch(id, 'player', p.username); } catch { /* never kill the sim */ }",
     "touch player"),
    ("try { weildCodeEngine.handleTouch(id, 'parts'); } catch { /* never kill the sim */ }",
     "\n        try { weluRuntime.handleTouch(id, 'parts'); } catch { /* never kill the sim */ }",
     "touch parts"),
    ("try { weildCodeEngine.handleTouch(other.id, 'parts', undefined, touchingName); } catch { /* never kill the sim */ }",
     "\n          try { weluRuntime.handleTouch(other.id, 'parts', undefined, touchingName); } catch { /* never kill the sim */ }",
     "touch parts named"),
]
for anchor, insert, label in twins:
    insert_after(anchor, insert, label)

# damaged appears twice (both damage sites) — patch both
src2 = open("/dev/null").read()  # placeholder
n_dmg = src.count("try { weildCodeEngine.handlePlayerDamaged(p.username, p.hp - before, p.hp); } catch { /* never kill the sim */ }")
if n_dmg == 2:
    src = src.replace(
        "try { weildCodeEngine.handlePlayerDamaged(p.username, p.hp - before, p.hp); } catch { /* never kill the sim */ }",
        "try { weildCodeEngine.handlePlayerDamaged(p.username, p.hp - before, p.hp); } catch { /* never kill the sim */ }\n          try { weluRuntime.handlePlayerDamaged(p.username, p.hp - before, p.hp); } catch { /* never kill the sim */ }")
    report.append("OK damaged (both sites)")
else:
    print(f"FAIL damaged: found {n_dmg}x, expected 2")
    sys.exit(1)

# handlePlayerDied appears twice — patch both
n_died = src.count("try { weildCodeEngine.handlePlayerDied(p.username); } catch { /* never kill the sim */ }")
if n_died == 2:
    src = src.replace(
        "try { weildCodeEngine.handlePlayerDied(p.username); } catch { /* never kill the sim */ }",
        "try { weildCodeEngine.handlePlayerDied(p.username); } catch { /* never kill the sim */ }\n        try { weluRuntime.handlePlayerDied(p.username); } catch { /* never kill the sim */ }")
    report.append("OK died (both sites)")
else:
    print(f"FAIL died: found {n_died}x, expected 2")
    sys.exit(1)

open(WR, "w").write(src)
print("\n".join(report))
print(f"\n{len(report)} world-runtime patches applied")
