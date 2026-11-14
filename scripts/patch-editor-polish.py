#!/usr/bin/env python3
"""v7.6 WeluCodeEditor polish:
- BRIGHTEN the too-dark text (user report: the darkest blues/greys were
  unreadable): subtitle, script names, empty states, API text, gutter.
- Remove em dashes from user-visible strings (user request)."""

PATH = "/home/z/my-project/platform/extracted/WeildBuild/platform/src/components/studio/WeluCodeEditor.tsx"
src = open(PATH).read()
report = []

def patch(old, new, label, count=1):
    global src
    n = src.count(old)
    if n != count:
        print(f"FAIL {label}: found {n}x, expected {count}")
        sys.exit(1)
    src = src.replace(old, new, count)
    report.append(f"OK {label}")

# ── em dashes out of user-visible strings ──
patch(
  "{isObjectMode ? <>scripts on <span className=\"text-indigo-300 font-semibold\">{selectedPart!.name}</span></> : <>game scripts — they run for <span className=\"text-pink-300 font-semibold\">every player</span></>}",
  "{isObjectMode ? <>scripts on <span className=\"text-indigo-300 font-semibold\">{selectedPart!.name}</span></> : <>game scripts, they run for <span className=\"text-pink-300 font-semibold\">every player</span></>}",
  "header context dash")
patch(
  "? <><CircleAlert className=\"w-3.5 h-3.5 shrink-0\" /> Syntax error — {syntaxError.message}</>",
  "? <><CircleAlert className=\"w-3.5 h-3.5 shrink-0\" /> Syntax error: {syntaxError.message}</>",
  "syntax error dash")
patch(
  ": <><CircleCheck className=\"w-3.5 h-3.5 shrink-0\" /> Syntax OK — runs when the game starts (Test Play / published)</>}",
  ": <><CircleCheck className=\"w-3.5 h-3.5 shrink-0\" /> Syntax OK, runs when the game starts (Test Play / published)</>}",
  "syntax ok dash")

# ── brighten the dark text ──
# header subtitle ("WeLua Studio" / "scripts on ..." line)
patch(
  '<p className="text-[9px] text-white/40 mt-0.5 truncate">',
  '<p className="text-[9px] text-white/70 mt-0.5 truncate">',
  "header subtitle")
# syntax token: comments were the darkest thing on screen
patch(
  "comment: 'text-white/25 italic',",
  "comment: 'text-white/45 italic',",
  "comment token")
# script list header
patch(
  '<p className="text-[9px] uppercase tracking-wider text-lime-400/70 font-bold flex-1">',
  '<p className="text-[9px] uppercase tracking-wider text-lime-400 font-bold flex-1">',
  "list header")
# empty state
patch(
  '<p className="px-2 py-3 text-[10px] text-white/30 leading-relaxed">',
  '<p className="px-2 py-3 text-[10px] text-white/55 leading-relaxed">',
  "empty state")
# script list inactive rows
patch(
  "? 'border-lime-400/60 bg-gradient-to-r from-lime-500/20 to-emerald-500/10 text-lime-200 shadow-[inset_0_0_0_1px_rgba(163,230,53,0.15)]'\n                  : 'border-white/10 bg-white/5 text-white/60 hover:bg-white/10 hover:border-white/20'",
  "? 'border-lime-400/60 bg-gradient-to-r from-lime-500/20 to-emerald-500/10 text-lime-200 shadow-[inset_0_0_0_1px_rgba(163,230,53,0.15)]'\n                  : 'border-white/10 bg-white/5 text-white/80 hover:bg-white/10 hover:border-white/20'",
  "script list rows")
# examples header
patch(
  '<p className="text-[9px] uppercase tracking-wider text-amber-400/70 font-bold mb-1 flex items-center gap-1"><Wand2 className="w-3 h-3" /> Examples (click to add)</p>',
  '<p className="text-[9px] uppercase tracking-wider text-amber-400 font-bold mb-1 flex items-center gap-1"><Wand2 className="w-3 h-3" /> Examples (click to add)</p>',
  "examples header")
# line-number gutter
patch(
  '<div key={i} className="text-[11px] leading-[1.5] font-mono text-white/25 pr-2">{i + 1}</div>',
  '<div key={i} className="text-[11px] leading-[1.5] font-mono text-white/45 pr-2">{i + 1}</div>',
  "gutter numbers")
# API panel group headers + descriptions
patch(
  '<p className="text-[9px] uppercase tracking-wider text-white/40 font-bold mb-1">{group}</p>',
  '<p className="text-[9px] uppercase tracking-wider text-white/65 font-bold mb-1">{group}</p>',
  "api group headers")
patch(
  '<p className="text-white/45 leading-snug mt-0.5">{e.description}</p>',
  '<p className="text-white/70 leading-snug mt-0.5">{e.description}</p>',
  "api descriptions")
# status bar + trailing hint
patch(
  "border-lime-500/20 bg-gradient-to-r from-lime-500/10 to-emerald-500/5 text-lime-300/80",
  "border-lime-500/20 bg-gradient-to-r from-lime-500/10 to-emerald-500/5 text-lime-300",
  "status bar ok")
patch(
  '<span className="ml-auto opacity-60 hidden sm:inline">welu.wait() pauses a script without freezing the game · Tab indents</span>',
  '<span className="ml-auto opacity-90 hidden sm:inline">welu.wait() pauses a script without freezing the game · Tab indents</span>',
  "status hint")
# lines counter next to the name input
patch(
  '<span className="text-[10px] text-white/40">{active.code.split(\'\\n\').length} lines</span>',
  '<span className="text-[10px] text-white/65">{active.code.split(\'\\n\').length} lines</span>',
  "lines counter")
# no-script center state
patch(
  '<p className="text-xs">{isObjectMode ? \'No script selected\' : \'No game script selected\'}</p>',
  '<p className="text-xs text-white/55">{isObjectMode ? \'No script selected\' : \'No game script selected\'}</p>',
  "no-script state")

open(PATH, "w").write(src)
print("\n".join(report))
print(f"\n{len(report)} editor polish patches applied")
