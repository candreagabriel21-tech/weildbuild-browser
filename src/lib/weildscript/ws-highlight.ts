// ═══════════════════════════════════════════════════════════════════
// WeildScript — syntax highlighter + cheat sheet (v1.0)
// ═══════════════════════════════════════════════════════════════════
// A tiny tokenizer that colours the written language in the editor
// overlay (comments, strings, numbers, keywords, trigger lines), plus
// the cheat sheet shown in the Code dialog's Text view.

import { TRIGGER_SYNTAX } from './ws-triggers';
import { ACTION_SYNTAX } from './ws-actions';

// ─── Highlighting ───

const TRIGGER_STARTERS = new Set(['when', 'every', 'after', 'with', 'off', 'coin']);

const KEYWORDS = new Set([
  // structure
  'to', 'by', 'at', 'the', 'a', 'an', 'of', 'for', 'with', 'between', 'max', 'count',
  'times', 'seconds', 'second', 'forever', 'once', 'checked', 'offset', 'from',
  // param words
  'color', 'colour', 'size', 'volume', 'radius', 'pressure', 'brightness', 'range',
  'opacity', 'background', 'bold', 'italic', 'top', 'bottom', 'left', 'right',
  'front', 'back', 'center', 'position', 'transparency', 'material', 'shape',
  'health', 'universe', 'chance', 'named', 'containing', 'chats', 'joins',
  'leaves', 'changes', 'changes', 'players', 'parts', 'anything', 'player',
  'health', 'movers', 'disabled', 'enabled', 'global', 'object', 'then', 'rule',
]);

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Words that start a line: first word of the trimmed line. */
function firstWord(line: string): string {
  const m = /^\s*(?:off\s+)?([A-Za-z_][A-Za-z0-9_-]*)/.exec(line);
  return m ? m[1].toLowerCase() : '';
}

/**
 * Render the whole document as highlighted HTML. `errorLines` is a set
 * of 1-based line numbers that get a red tint.
 */
export function highlightWeildScript(code: string, errorLines?: Set<number>): string {
  const rawLines = code.split('\n');
  const out = rawLines.map((line, idx) => {
    const isErr = errorLines?.has(idx + 1) === true;
    const rendered = highlightLine(line);
    return `<span class="ws-ln${isErr ? ' ws-ln-err' : ''}">${rendered}</span>`;
  });
  // Keep the overlay's height in sync when the text ends with a newline.
  let html = out.join('\n');
  if (code.endsWith('\n')) html += '\n';
  return html;
}

function highlightLine(line: string): string {
  if (line.trim() === '') return '';
  if (line.trimStart().startsWith('#')) {
    return `<span class="ws-tok-comment">${escapeHtml(line)}</span>`;
  }

  const fw = firstWord(line);
  const isTrigger = TRIGGER_STARTERS.has(fw);
  let html = '';
  let i = 0;
  let firstWordDone = false;

  while (i < line.length) {
    const rest = line.slice(i);

    // strings
    const str = /^("[^"\n]*"|'[^'\n]*')/.exec(rest);
    if (str) {
      html += `<span class="ws-tok-string">${escapeHtml(str[0])}</span>`;
      i += str[0].length;
      continue;
    }
    // numbers (incl. 50%)
    const numM = /^(-?\d+(?:\.\d+)?)(%?)/.exec(rest);
    if (numM && !/[A-Za-z_]/.test(line[i - 1] ?? '')) {
      html += `<span class="ws-tok-number">${escapeHtml(numM[0])}</span>`;
      i += numM[0].length;
      continue;
    }
    // words
    const word = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(rest);
    if (word) {
      const w = word[0].toLowerCase();
      const first = !firstWordDone;
      firstWordDone = true;
      let cls = '';
      if (first && isTrigger) cls = 'ws-tok-trigger';
      else if (first) cls = 'ws-tok-verb';
      else if (w === 'off' || (first && w === 'off')) cls = 'ws-tok-off';
      else if (KEYWORDS.has(w)) cls = 'ws-tok-keyword';
      if (w === 'off') cls = 'ws-tok-off';
      html += cls
        ? `<span class="${cls}">${escapeHtml(word[0])}</span>`
        : escapeHtml(word[0]);
      i += word[0].length;
      continue;
    }
    // trailing "# comment" from here to the end of the line
    if (rest[0] === '#') {
      html += `<span class="ws-tok-comment">${escapeHtml(rest)}</span>`;
      break;
    }
    // punctuation: colons on trigger/container lines pop
    if (rest[0] === ':' || rest[0] === ',') {
      const isColon = rest[0] === ':';
      html += isColon ? '<span class="ws-tok-colon">:</span>' : escapeHtml(',');
      i += 1;
      continue;
    }
    // anything else
    html += escapeHtml(rest[0]);
    i += 1;
  }
  return html;
}

// ─── Cheat sheet ───

export interface WsCheatItem {
  code: string;
  note?: string;
}

export interface WsCheatSection {
  title: string;
  items: WsCheatItem[];
}

const TRIG = TRIGGER_SYNTAX.map((t) => t.example);
const ACT = ACTION_SYNTAX.map((a) => a.example);

export const WS_CHEATSHEET: WsCheatSection[] = [
  {
    title: 'How a rule works',
    items: [
      {
        code: 'when clicked:\n  change color to "#ff0000"\n  play sound pop volume 0.5',
        note: 'A trigger line ends with ":" — its actions are indented under it.',
      },
      {
        code: '# name: Trap door\nwhen touched by players:\n  kill player',
        note: '"# ..." is a comment. "# name: X" names the rule below it.',
      },
      {
        code: 'off every 5 seconds:\n  release smoke',
        note: '"off" in front of a line disables that trigger or action.',
      },
    ],
  },
  {
    title: 'Triggers (what starts a rule)',
    items: [
      { code: `${TRIG[2]}:` , note: 'an object event' },
      { code: `${TRIG[7]}:`, note: 'on a timer' },
      { code: `${TRIG[12]}:`, note: 'watch a variable' },
      { code: `${TRIG[13]}:` , note: 'variable equals a value' },
      { code: `${TRIG[3]}:` , note: 'game events (players)' },
      { code: `${TRIG[14]}:` , note: 'watch chat' },
    ],
  },
  {
    title: 'Things you can do to parts',
    items: [
      { code: ACT[0] },
      { code: ACT[3] },
      { code: ACT[4] },
      { code: ACT[5] },
      { code: ACT[6] },
      { code: ACT[9] },
      { code: ACT[14] },
      { code: ACT[15] },
      { code: ACT[19] },
    ],
  },
  {
    title: 'Actions on players',
    items: [
      { code: ACT[21] },
      { code: ACT[20] },
      { code: ACT[23] },
      { code: ACT[24] },
      { code: ACT[25] },
    ],
  },
  {
    title: 'Messages and sound',
    items: [
      { code: ACT[29] },
      { code: ACT[30] },
      { code: ACT[13] },
    ],
  },
  {
    title: 'Variables and math',
    items: [
      { code: ACT[39] },
      { code: ACT[40] },
      { code: 'change score to score * 2' },
      { code: 'set lives to 3\nchange lives by -1' },
      {
        code: 'wait 2 seconds\nprint score',
        note: 'Bare words are variable references. Math works: + - * / sqrt() min() max() PI',
      },
    ],
  },
  {
    title: 'Nesting (repeat / tell)',
    items: [
      {
        code: 'repeat 3 times with 0.5 seconds between:\n  move by 0, 1, 0\n  wait 0.2 seconds',
        note: 'Repeat runs its indented actions again.',
      },
      {
        code: 'tell "Lever" to:\n  move by 0, -1, 0',
        note: 'Tell makes ANOTHER named object run the indented actions.',
      },
      { code: 'repeat every 2 seconds max 5:\n  release smoke' },
    ],
  },
];
