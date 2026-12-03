import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { parseDesignRules, ruleSpans } from '../design-rules';
import { ruleForParts } from '@/components/theme/DesignRules';

const MD = `# Doc
## 4. Themes
- not read
## 5. Typography

- **Inter** is the font. No serif. <!-- sample: font -->
- Weights: 400 body.

## 7. Components

Use the shared components.

- **Tables.** Left-align names. <!-- sample: cell-text --> Totals last, e.g. Grand total. <!-- sample: totals -->
- **Sidebar sections** (every sidebar):
  - header 10pt; <!-- sample: sidebar-header -->
  - rows 18px.
## 10. Patterns
- not read
`;

describe('parseDesignRules', () => {
  const s = parseDesignRules(MD);
  it('reads sections 5 to 9 only, Components split by its bold titles', () => {
    expect(s.map((x) => x.title)).toEqual(['Typography', 'Tables', 'Sidebar sections']);
  });
  it('keeps each marker with its sentence and hides it from the text', () => {
    expect(s[1].rules).toEqual([
      { text: 'Left-align names.', sample: ['cell-text'] },
      { text: 'Totals last, e.g. Grand total.', sample: ['totals'] },
    ]);
    expect(s[0].rules[0]).toEqual({ text: '**Inter** is the font. No serif.', sample: ['font'] });
  });
  it('lists nested bullets as rules', () => {
    expect(s[2].rules.map((r) => r.text)).toEqual(['(every sidebar):', 'header 10pt;', 'rows 18px.']);
  });
  it('finds the rule for a clicked part, then its parents', () => {
    expect(ruleForParts(s, [['nothing'], ['totals']])).toEqual({ title: 'Tables', index: 1 });
    expect(ruleForParts(s, [['nothing']])).toBeNull();
  });
  it('splits bold and code for display', () => {
    expect(ruleSpans('a **b** `c`')).toEqual([{ kind: 'text', text: 'a ' }, { kind: 'bold', text: 'b' }, { kind: 'text', text: ' ' }, { kind: 'code', text: 'c' }]);
  });
});

describe('the guidelines doc and the Enter Orders sample agree', () => {
  it('every sample key in the doc is a part of the sample (data-rule)', () => {
    const doc = readFileSync(path.join(__dirname, '../../../docs/design/BPS-UI-UX-GUIDELINES.md'), 'utf8');
    const src = readFileSync(path.join(__dirname, '../../components/theme/AppearanceSettings.tsx'), 'utf8');
    const inSample = new Set([...src.matchAll(/rule\('([^']+)'\)/g)].flatMap((m) => m[1].split(' ')));
    const used = parseDesignRules(doc).flatMap((x) => x.rules.flatMap((r) => r.sample));
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((k) => !inSample.has(k))).toEqual([]);
  });
});
