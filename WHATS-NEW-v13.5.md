# What's new in WeildBuild v13.5

Four things this round, exactly as you asked. Plain words:

---

## 1. The Resize tool was rewritten from scratch

You said it was still buggy "as before", and you were right. I tore the whole
drag system out and wrote a new one with a completely different, much simpler
idea. The old one solved a geometry equation between the camera ray and the
resize axis on every single mouse move - and when you looked at a part from
certain angles (very common, like resizing a wall's thickness while facing
the wall), that equation broke and the drag froze or jumped. It also had a
bug where it measured against the wrong canvas element, and near face edges
it could grab a SIDE face while you were clearly pointing at the top.

**The new one:**
- Grab any of the 6 face handles and pull. The face you pull follows your
  pointer 1:1 - as far or as close as you stretch.
- The exact opposite face (for spheres/cylinders: the exact opposite side)
  stays COMPLETELY locked in place. It never moves a single pixel, the whole
  drag.
- When you aim near an edge or corner, it now picks the face you are
  visually pointing at, not whatever plane happened to be nearest.
- The only camera use is one quick measurement when you grab the handle
  (how big things look at that zoom). The drag itself is pure pixel math -
  the same answer at any camera angle, so there is nothing left to break.
- Looking straight down the resize axis (the case that froze the old tool)?
  It still works - it falls back to "screen up = grow".

Verified: 20/20 automated tests, including the exact angles that broke the
old tool.

## 2. The sneaky zero/negative bug is dead

You could resize parts down to 0 and even into NEGATIVE sizes (and type
negative numbers into the properties panel). That could quietly corrupt
parts. Now there are hard limits, enforced in ONE place that every path
goes through (drag handles, gizmos, properties panel, WeildCode rules,
loading old files):

- **Size**: minimum 0.05, maximum 2048. Never 0, never negative, never NaN.
  Type "-5" in the panel -> becomes 0.05. Type "99999" -> becomes 2048.
- **Rotation**: only 0-359.99 is accepted. Type "370" or "-90" -> the field
  silently returns to its last value (exactly what you asked: "if entered
  safely return 0 or last value"). Anything the gizmos or scripts write gets
  wrapped into 0-360 (370 is stored as 10 - same angle, safe range).
- **Transparency/Reflectance**: locked to 0-1.
- **Grid size**: locked to 0.1-100.
- Old project files with broken values get repaired automatically the
  moment they are loaded.

All of this is SILENT - no popups, no "Can't resize past 0.05" warnings.
Values just land on safe numbers.

## 3. The Save Settings button now follows you

You had to scroll all the way back to the top to reach it. Now when you have
unsaved changes, a bar pins itself to the BOTTOM of the window and stays
there no matter how far you scroll - always one click away. It never covers
the last buttons on the page, and it disappears when everything is saved.

(Fun fact from the build: the obvious fix, position:sticky, turned out to
NEVER work in this app - the page layout grows unbounded so the sticky
context never engages, and an ancestor layer silently shifted a fixed bar
24px. The final version is portaled straight to the page root so nothing
can ever trap it. Measured: pinned at exactly the window bottom.)

## 4. Less noise

- Saving settings used to fire TWO stacked toasts ("Settings saved!" +
  "Your changes are now live"). Now exactly one.
- No new warnings or notifications anywhere in this update - clamps and
  reverts happen silently, the way you asked.

---

## How to install

Same as always: extract the zip OUTSIDE OneDrive (e.g.
C:\Users\Gabriel\dev\WeildBuild), open a terminal there, then:

```
npm install
npm run desktop:dev
```

**Try it:** select a part, pick the Scale tool, grab a face and pull. Then
drag a face PAST the opposite face - watch it stop at 0.05, never 0, never
negative, anchor still locked. Then open the Properties panel and try
typing -5, 99999, or 370 into the fields.
