'use client';

import { useEffect, useState } from 'react';
import { ruleSpans, type DesignRule, type DesignRuleSection } from '@/lib/design-rules';
import { cn } from '@/lib/utils';

/** Design Rules tab of Admin › Themes: shown only when the app runs locally (npm run dev). */
export const DESIGN_RULES_ON = process.env.NODE_ENV === 'development';

/** The rules from docs/design/BPS-UI-UX-GUIDELINES.md, read through /api/dev/design-rules each time the tab opens. */
export function useDesignRules(active: boolean) {
  const [state, setState] = useState<{ sections: DesignRuleSection[] | null; error: string | null }>({ sections: null, error: null });
  useEffect(() => {
    if (!active) return;
    const ac = new AbortController();
    fetch('/api/dev/design-rules', { credentials: 'same-origin', signal: ac.signal })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as { sections?: DesignRuleSection[]; error?: string };
        setState(res.ok && json.sections ? { sections: json.sections, error: null } : { sections: null, error: json.error ?? 'The rules could not be loaded.' });
      })
      .catch((e: Error) => { if (e.name !== 'AbortError') setState({ sections: null, error: 'The rules could not be loaded.' }); });
    return () => ac.abort();
  }, [active]);
  return state;
}

/** The first rule (in doc order) that names one of these sample parts; parts go from the clicked element outward. */
export function ruleForParts(sections: DesignRuleSection[], parts: string[][]): { title: string; index: number } | null {
  for (const keys of parts) {
    for (const s of sections) {
      const index = s.rules.findIndex((r) => r.sample.some((k) => keys.includes(k)));
      if (index >= 0) return { title: s.title, index };
    }
  }
  return null;
}

export function RuleText({ text }: { text: string }) {
  return (
    <>
      {ruleSpans(text).map((s, i) =>
        s.kind === 'bold' ? <b key={i}>{s.text}</b>
          : s.kind === 'code' ? <code key={i} className="rounded bg-muted px-1 font-mono text-data leading-4">{s.text}</code>
            : <span key={i}>{s.text}</span>)}
    </>
  );
}

export function DesignRulesList({ section, on, onToggle, onHover }: {
  section: DesignRuleSection;
  on: number;
  onToggle: (i: number) => void;
  onHover: (rule: DesignRule | null) => void;
}) {
  return (
    <ol className="flex flex-col gap-0.5">
      {section.rules.map((r, i) => {
        const has = r.sample.length > 0;
        return (
          <li key={i}>
            <button type="button" disabled={!has} onClick={() => onToggle(i)} onMouseEnter={() => onHover(r)} onMouseLeave={() => onHover(null)}
              aria-pressed={has ? on === i : undefined}
              className={cn('flex w-full items-start gap-2.5 rounded-md border border-transparent px-2 py-1.5 text-left text-nav disabled:cursor-default',
                has && 'hover:bg-hover', on === i && 'border-primary bg-accent text-accent-foreground')}>
              <span className="w-5 shrink-0 text-right tabular-nums text-muted-foreground">{i + 1}</span>
              <span className="min-w-0 flex-1"><RuleText text={r.text} /></span>
              <span className={cn('shrink-0 whitespace-nowrap text-note', has ? 'text-primary' : 'text-muted-foreground')}>{has ? '◎ in sample' : 'not in sample'}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
