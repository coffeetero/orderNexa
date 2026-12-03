/**
 * Design Rules tab (Admin › Themes, local development only): reads the UI/UX rules from docs/design/BPS-UI-UX-GUIDELINES.md
 * (sections 5–9). The doc is the only source. A hidden marker after a rule, <!-- sample: key key -->, names the parts of the
 * Enter Orders sample it applies to (data-rule on the sample). Pure, so it can be unit-tested.
 */
export type DesignRule = { text: string; sample: string[] };
export type DesignRuleSection = { title: string; rules: DesignRule[] };

const MARKER = /<!--\s*sample:([^>]*)-->/g;
const FIRST = 5;
const LAST = 9;

function rule(raw: string): DesignRule | null {
  const sample = [...raw.matchAll(MARKER)].flatMap((m) => m[1].trim().split(/\s+/)).filter(Boolean);
  const text = raw.replace(MARKER, '').replace(/\s+/g, ' ').trim();
  return text ? { text, sample } : null;
}

/** Splits a paragraph into sentences; a marker right after a sentence stays with it. */
function sentences(text: string): string[] {
  const safe = text.replace(/\b(e\.g|i\.e)\./g, '$1\u0000');
  return safe.split(/(?<=[.!?](?:\s*<!--[^>]*-->)?)\s+(?=[A-Z*`"])/).map((s) => s.replace(/\u0000/g, '.'));
}

/** Blocks of a section body: top-level bullets (with their nested lines) and plain paragraphs. */
function blocks(body: string): string[][] {
  const out: string[][] = [];
  let cur: string[] | null = null;
  for (const line of body.split('\n')) {
    if (!line.trim()) { cur = null; continue; }
    if (/^- /.test(line) || !cur) { cur = [line]; out.push(cur); } else cur.push(line);
  }
  return out;
}

export function parseDesignRules(md: string): DesignRuleSection[] {
  const out: DesignRuleSection[] = [];
  const parts = md.split(/^## /m).slice(1);
  for (const part of parts) {
    const head = part.match(/^(\d+)\.\s+(.+)$/m);
    if (!head) continue;
    const n = Number(head[1]);
    if (n < FIRST || n > LAST) continue;
    const title = head[2].trim();
    const body = part.slice(part.indexOf('\n') + 1);
    const plain: DesignRule[] = [];
    for (const b of blocks(body)) {
      const [first, ...rest] = b;
      const lead = first.replace(/^- /, '');
      const named = /^- \*\*([^*]+?)\.?\*\*\.?\s*(.*)$/.exec(first);
      // Components: each bold-titled bullet is its own section (Tables, Forms, Button order…)
      if (n === 7 && named) {
        const nested = rest.filter((l) => /^\s+- /.test(l)).map((l) => l.replace(/^\s+- /, ''));
        const after = rest.filter((l) => !/^\s+- /.test(l)).map((l) => l.trim());
        const texts = nested.length ? [named[2], ...nested, ...after] : sentences([named[2], ...after].join(' '));
        const rules = texts.map(rule).filter((r): r is DesignRule => r !== null);
        if (rules.length) out.push({ title: named[1].trim(), rules });
        continue;
      }
      const r = rule([lead, ...rest.map((l) => l.trim())].join(' '));
      if (r) plain.push(r);
    }
    if (plain.length && n !== 7) out.push({ title, rules: plain }); // Components' intro line is not a rule
  }
  return out;
}

/** **bold** and `code` spans of a rule's text, for display. */
export function ruleSpans(text: string): { kind: 'text' | 'bold' | 'code'; text: string }[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean).map((t) =>
    t.startsWith('**') ? { kind: 'bold' as const, text: t.slice(2, -2) } : t.startsWith('`') ? { kind: 'code' as const, text: t.slice(1, -1) } : { kind: 'text' as const, text: t });
}
