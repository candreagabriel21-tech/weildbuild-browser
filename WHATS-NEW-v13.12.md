# WeildBuild v13.12, What's New

This update fixes the Retry button in the "No Internet Connection!" popup:
the icon sat in the top-left corner and the label dropped onto a second
line instead of sitting next to it, centered.

---

## 1. The Retry button now looks like a real button

**The bug:** the popup's Retry button is a raw `<button>` with the chunky
`wb-btn` style. That style sets colors, borders and the bevel shadow, but
no `display`, and unlike the app's other buttons (which go through the
shadcn `Button` and get `inline-flex items-center justify-center` built
in), the raw button relied on a lone `gap-2` to space the refresh icon
from the text. `gap` does nothing without flex, and Tailwind's preflight
renders SVGs as blocks, so the icon was a block at the top-left of the
button and the word "Retry" wrapped below it — exactly the "text isn't
centered and the icon is at the top-left" you saw.

**The fix:** the Retry and Continue buttons now use the same layout
classes as every other icon+text button in the app
(`inline-flex items-center justify-center`, plus `shrink-0` on the icon
so it can't be squashed while it spins during a check). Verified in the
browser by measurement: computed style is flex with center/center, and
the icon's center and the label's center sit on the same line, dead
center of the button.

The fix is also locked in by the sanity script
(`scripts/tsf-sanity-check.py` checks the three layout classes on both
buttons), so a future refactor can't silently bring the bug back.
