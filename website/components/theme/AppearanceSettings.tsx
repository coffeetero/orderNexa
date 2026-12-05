'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Download, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useNav } from '@/components/layout/nav-context';
import { chooseAppearance, deleteTheme, saveTheme, useAppearanceState, useThemeLibrary } from '@/components/theme/AppearanceProvider';
import { HoverTip } from '@/components/bps/HoverTip';
import { DESIGN_RULES_ON, DesignRulesList, ruleForParts, useDesignRules } from '@/components/theme/DesignRules';
import type { DesignRule } from '@/lib/design-rules';
import { contrast } from '@/lib/theme/color';
import { completeSeeds, deriveSeeds, type TokenMap } from '@/lib/theme/derive';
import { fetchPublicText, importFromGithub, type FetchText, type ImportedTheme } from '@/lib/theme/github';
import { COMPANY_PREFIX, deviceAppearance, themeLibrary, themePreview, themePreviewMode } from '@/lib/theme/prefs';
import {
  DEFAULT_STRENGTH, DEFAULT_THEME, LABEL_MAX, SEED_KEYS, STRENGTH_RANGE, cleanLabel, copyTheme,
  newThemeId, strengthOf, type SeedKey, type ThemeDef, type ThemeMode, type ThemeStrength,
} from '@/lib/theme/themes';
import { deriveBps } from '@/lib/theme/tokens';
import { SIDEBAR_DIVIDER, SIDEBAR_HEADER } from '@/lib/sidebar-styles';
import { cn } from '@/lib/utils';

type StrengthKey = keyof ThemeStrength;
const MODE_NAME: Record<ThemeMode, string> = { light: 'Light', dark: 'Dark' };

/** The 11 colors as the Themes page names them, with what each one paints. */
const SEED_INFO: Record<SeedKey, [string, string]> = {
  accent: ['Accent', 'Buttons, links and the active tab'], danger: ['Danger', 'Errors, the red date, negative amounts'],
  success: ['Success', 'Posted, paid, checks that pass'], warning: ['Warning', 'No price and other things that need attention'],
  pro: ['Info', 'Counts, Ready and other information'], 'surface-0': ['Page', 'The page background'],
  'surface-1': ['Sidebar', 'The sidebar and table headers'], 'surface-2': ['Cards', 'Cards, fields and dialogs'],
  'text-primary': ['Text', 'Main text'], 'text-secondary': ['Secondary text', 'Labels and second lines'], 'text-muted': ['Muted text', 'Hints, headers and times'],
  section: ['Section header', 'The band behind sidebar section headers'], 'section-text': ['Section header text', 'Sidebar section header text'],
  header: ['Header section', 'Behind screen header areas: title, customer and item rows'],
};
const STRENGTH_INFO: Record<StrengthKey, [string, string]> = {
  highlight: ['Highlight', 'Selected rows in sidebars, grids and menus: mixed from the sidebar color toward the accent.'],
  hover: ['Hover', 'The row under the pointer: mixed from the sidebar color toward the text.'],
  border: ['Borders', 'Field and card borders: mixed from the card color toward the text.'],
};
const STRENGTH_ORDER: StrengthKey[] = ['highlight', 'hover', 'border'];
const TEXT_SEEDS: SeedKey[] = ['accent', 'danger', 'success', 'warning', 'pro', 'text-primary', 'text-secondary', 'text-muted'];

type Tone = 'success' | 'danger' | 'info';
const toneClass: Record<Tone, string> = {
  success: 'border-success/40 bg-success-soft text-success',
  danger: 'border-destructive/40 bg-destructive/10 text-destructive',
  info: 'border-info/40 bg-info-soft text-info',
};
function Message({ tone, children, onDismiss }: { tone: Tone; children: React.ReactNode; onDismiss?: () => void }) {
  return (
    <div role="status" className={cn('flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-nav', toneClass[tone])}>
      <span>{children}</span>
      {onDismiss && <button type="button" onClick={onDismiss} className="shrink-0 text-data leading-4 underline" aria-label="Dismiss message">Dismiss</button>}
    </div>
  );
}

/** A tiny picture of the app in a theme (GitHub import preview). */
export function ThemeSwatch({ tokens }: { tokens: TokenMap }) {
  const v = (k: keyof TokenMap) => tokens[k];
  return (
    <span aria-hidden="true" className="flex h-14 w-full gap-1 overflow-hidden rounded-md border p-1" style={{ background: v('--bg'), borderColor: v('--border') } as CSSProperties}>
      <span className="w-1/4 rounded-sm border" style={{ background: v('--panel-left'), borderColor: v('--border') }} />
      <span className="flex flex-1 flex-col justify-center gap-1 rounded-sm border px-1.5" style={{ background: v('--panel-raised'), borderColor: v('--border') }}>
        <span className="h-1 rounded-full" style={{ background: v('--text'), width: '80%' }} />
        <span className="h-1 rounded-full" style={{ background: v('--text-3'), width: '50%' }} />
        <span className="flex items-center gap-1">
          <span className="h-2 w-6 rounded-sm" style={{ background: v('--accent') }} />
          <span className="h-2 w-2 rounded-full" style={{ background: v('--positive') }} />
          <span className="h-2 w-2 rounded-full" style={{ background: v('--negative') }} />
        </span>
      </span>
    </span>
  );
}

/**
 * Admin › Themes: the sidebar has a theme dropdown (the company's themes from fnd_themes, then My themes), Light/Dark, the three strength
 * sliders, then the 11 color settings of the open theme; the body edits the picked setting (swatch, picker, contrast checks) over an Enter
 * Orders sample where a click on any part picks the setting that paints it. The open theme is shown on the whole app while the page is
 * open. Protected themes (Hearth, Bakery, High contrast) are copied on Save; company themes need Themes write access.
 * Approved mockup: docs/design/mockups/theme-editor.html (2026-12-03).
 */
export function AppearanceSettings({ fetchText = fetchPublicText }: { fetchText?: FetchText }) {
  const state = useAppearanceState();
  const lib = useThemeLibrary();
  const { sidebarSlot } = useNav();
  const { device, current } = state;
  const themes = useMemo(() => lib?.themes ?? [], [lib]);
  const canCompany = lib?.canEdit === true;
  const canSave = !!lib;

  const [openId, setOpenId] = useState(current.theme.id);
  const [draft, setDraft] = useState<ThemeDef>(current.theme);
  const [dirty, setDirty] = useState(0);
  const [mode, setMode] = useState<ThemeMode>(state.mode);
  const [pick, setPick] = useState<SeedKey>('surface-1');
  const [msg, setMsg] = useState<{ tone: Tone; text: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  // Design Rules tab (local development only): the open section, the rule pinned in the sample, the rule under the pointer
  const [page, setPage] = useState<'themes' | 'rules'>('themes');
  const rulesDoc = useDesignRules(page === 'rules');
  const [ruleTitle, setRuleTitle] = useState('Tables');
  const [ruleOn, setRuleOn] = useState(-1);
  const [ruleHover, setRuleHover] = useState<DesignRule | null>(null);
  const ruleSection = rulesDoc.sections?.find((x) => x.title === ruleTitle) ?? rulesDoc.sections?.[0] ?? null;
  const ruleShown = ruleHover?.sample ?? (ruleSection && ruleOn >= 0 ? ruleSection.rules[ruleOn]?.sample ?? null : null);

  const inLib = themes.find((t) => t.id === openId);
  const isOwn = !!inLib?.mine;
  const isCompany = !!inLib && !inLib.mine;
  const isProtected = !!inLib?.protected;
  const editable = !isProtected && (isOwn || (isCompany && canCompany));
  const deletable = canSave && editable;

  // the open theme shows on the whole app while this page is open
  useEffect(() => { themePreview.set(draft); }, [draft]);
  // and in the light or dark half being edited (Light / Dark buttons); leaving the page puts the user's own mode back
  useEffect(() => { themePreviewMode.set(mode); }, [mode]);
  // a mode picked from the moon menu while on this page wins: the page follows it
  const ownMode: ThemeMode = current.mode === 'system' ? (state.osDark ? 'dark' : 'light') : current.mode;
  const [seenOwn, setSeenOwn] = useState(ownMode);
  if (seenOwn !== ownMode) { setSeenOwn(ownMode); setMode(ownMode); }
  useEffect(() => () => { themePreview.set(null); themePreviewMode.set(null); }, []);

  const open = (t: ThemeDef) => {
    setOpenId(t.id); setDraft(JSON.parse(JSON.stringify(t)) as ThemeDef); setDirty(0); setMsg(null); setConfirmDelete(false);
    if (!t.inputs[mode]) setMode(t.inputs.light ? 'light' : 'dark');
  };
  const seeds = draft.inputs[mode];
  const strength = strengthOf(draft, mode);
  const full = seeds ? completeSeeds(seeds, mode === 'dark', strength) : null;
  const tokens = full ? deriveSeeds(full, mode === 'dark', strength).tokens : null;
  const opened: ThemeDef = inLib ?? draft;

  const setSeed = (k: SeedKey, v: string) => {
    if (!full || !/^#[0-9a-f]{6}$/i.test(v)) return;
    setDraft((d) => ({ ...d, inputs: { ...d.inputs, [mode]: { ...full, [k]: v.toLowerCase() } } })); setDirty((n) => n + 1);
  };
  const setStrength = (k: StrengthKey, v: number) => {
    setDraft((d) => ({ ...d, strength: { ...d.strength, [mode]: { ...(d.strength?.[mode] ?? {}), [k]: v } } })); setDirty((n) => n + 1);
  };
  const addMode = () => { setDraft((d) => ({ ...d, inputs: { ...d.inputs, [mode]: completeSeeds(DEFAULT_THEME.inputs[mode]!, mode === 'dark') } })); setDirty((n) => n + 1); };

  const save = async () => {
    const label = cleanLabel(draft.label);
    if (!label) { setMsg({ tone: 'danger', text: 'Give the theme a name.' }); return; }
    // in place when this theme can be changed; otherwise a new theme: a company theme for admins, else one of the user's own
    const toCompany = editable ? isCompany : canCompany;
    const id = editable ? draft.id : (toCompany ? COMPANY_PREFIX : '') + newThemeId();
    const label2 = !editable && inLib && label === inLib.label ? `${label} copy`.slice(0, LABEL_MAX) : label;
    const theme: ThemeDef = { ...draft, id, label: label2 };
    delete theme.source;
    setBusy(true);
    const r = await saveTheme(theme, toCompany);
    setBusy(false);
    if (!r.ok) { setMsg({ tone: 'danger', text: r.error }); return; }
    if (device?.theme.id === openId) deviceAppearance.write({ mode: device.mode, theme });
    setOpenId(id); setDraft(theme); setDirty(0);
    setMsg({ tone: 'success', text: `Saved “${theme.label}”${toCompany ? ' for everyone in the company' : ' under My themes'}.` });
  };
  const cancel = () => { setDraft(JSON.parse(JSON.stringify(opened)) as ThemeDef); setDirty(0); setMsg(null); };
  const newTheme = () => {
    const t = copyTheme(draft, `${draft.label} copy`.slice(0, LABEL_MAX));
    setOpenId(t.id); setDraft(t); setDirty(1); setMsg({ tone: 'info', text: 'A copy of the open theme. Rename it and Save to keep it.' });
  };
  const remove = async () => {
    setConfirmDelete(false); setBusy(true);
    const r = await deleteTheme(openId);
    setBusy(false);
    if (!r.ok) { setMsg({ tone: 'danger', text: r.error }); return; }
    if (device?.theme.id === openId) deviceAppearance.write({ mode: device.mode, theme: DEFAULT_THEME });
    setMsg({ tone: 'success', text: `Deleted “${opened.label}”.` });
    open(themeLibrary.get()?.themes.find((t) => t.id === DEFAULT_THEME.id) ?? DEFAULT_THEME);
  };
  const saveImported = async (t: ImportedTheme, label: string): Promise<boolean> => {
    const def: ThemeDef = { v: 1, id: newThemeId(), label: cleanLabel(label) || t.label, inputs: t.inputs, source: t.source };
    const r = await saveTheme(def, false);
    setMsg(r.ok ? { tone: 'success', text: `Saved “${def.label}” under My themes.` } : { tone: 'danger', text: r.error });
    return r.ok;
  };

  // ---------------------------------------------------------------- sidebar
  const settingRow = (k: SeedKey, label: string, swatch: string, value: string) => (
    <li key={k}>
      <button type="button" onClick={() => setPick(k)} aria-current={pick === k ? 'true' : undefined}
        className={cn('flex h-5 w-full items-center gap-1.5 rounded px-1.5 text-left text-data hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          pick === k && 'bg-accent font-semibold text-accent-foreground')}>
        <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 rounded-[3px] border border-border" style={{ background: swatch }} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="font-mono text-note font-normal text-muted-foreground">{value}</span>
      </button>
    </li>
  );
  const themeGroups: [string, ThemeDef[]][] = [['Company', themes.filter((t) => !t.mine)], ['My themes', themes.filter((t) => t.mine)]];
  const strengthRow = (k: StrengthKey) => {
    if (!full || !tokens) return null;
    const [label, help] = STRENGTH_INFO[k];
    const token = k === 'highlight' ? tokens['--accent-soft'] : k === 'hover' ? tokens['--hover'] : tokens['--border'];
    const under = k === 'border' ? full['surface-2'] : full['surface-1'];
    const need = k === 'border' ? 1.3 : k === 'highlight' ? 1.2 : 1.06;
    const ratio = contrast(token, under);
    const [lo, hi] = STRENGTH_RANGE[k];
    return (
      <li key={k} className="px-1" title={help}>
        <div className="flex items-center gap-1.5 text-data">
          <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 rounded-[3px] border border-border" style={{ background: token }} />
          <span className="flex-1">{label}</span>
          <span className={cn('text-note', ratio >= need ? 'text-success' : 'text-destructive')}>{ratio.toFixed(2)}:1 {ratio >= need ? '✓' : '✗'}</span>
          <span className="w-9 text-right font-mono text-note text-muted-foreground">{strength[k]}%</span>
        </div>
        <div className="flex items-center gap-1.5">
          <input id={`strength-${k}`} type="range" min={lo} max={hi} value={strength[k]} disabled={!canSave} aria-label={`${label} strength`}
            onChange={(e) => setStrength(k, Number(e.currentTarget.value))} className="h-4 min-w-0 flex-1 accent-[hsl(var(--primary))]" />
          {strength[k] !== DEFAULT_STRENGTH[mode][k] && (
            <button type="button" onClick={() => setStrength(k, DEFAULT_STRENGTH[mode][k])} className="text-note text-primary hover:underline">Default</button>
          )}
        </div>
      </li>
    );
  };
  const pageTabs = DESIGN_RULES_ON && (
    <div className="flex gap-0.5 rounded-md border border-border bg-background p-0.5" role="tablist" aria-label="Page">
      {([['themes', 'Themes'], ['rules', 'Design Rules']] as const).map(([k, label]) => (
        <button key={k} type="button" role="tab" aria-selected={page === k} onClick={() => { setPage(k); setRuleHover(null); }}
          className={cn('flex-1 rounded px-2 py-0.5 text-data', page === k ? 'bg-card font-semibold shadow-sm' : 'text-muted-foreground')}>{label}</button>
      ))}
    </div>
  );
  const rulesSide = (
    <div className="flex flex-col gap-[22px]" aria-label="Design rules">
      {pageTabs}
      <section>
        <h2 className={cn(SIDEBAR_HEADER, 'mb-1 flex items-center justify-between px-1')}>Design Rules <span className="rounded-full bg-warning-soft px-1.5 text-note normal-case tracking-normal text-warning">dev only</span></h2>
        <ul className="flex flex-col gap-px">
          {(rulesDoc.sections ?? []).map((sec) => (
            <li key={sec.title}>
              <button type="button" onClick={() => { setRuleTitle(sec.title); setRuleOn(-1); }} aria-current={ruleSection?.title === sec.title ? 'true' : undefined}
                className={cn('flex h-5 w-full items-center gap-1.5 rounded px-1.5 text-left text-data hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  ruleSection?.title === sec.title && 'bg-accent font-semibold text-accent-foreground')}>
                <span className="min-w-0 flex-1 truncate">{sec.title}</span>
                <span className="font-mono text-note font-normal text-muted-foreground">{sec.rules.length}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
  const themesSide = (
    <div className="flex flex-col gap-[22px]" aria-label="Theme settings">
      {pageTabs}
      <section>
        <div className="mb-1 flex items-center justify-between px-1">
          <h2 className={SIDEBAR_HEADER}>Themes</h2>
          <Button size="sm" className="h-6 px-2 text-data leading-4" onClick={newTheme} disabled={!canSave}><Plus className="mr-0.5 h-3 w-3" />New</Button>
        </div>
        <Select value={openId} onValueChange={(id) => { const t = themes.find((x) => x.id === id); if (t) open(t); }}>
          <SelectTrigger className="h-8 text-data" aria-label="Theme"><SelectValue placeholder={draft.label} /></SelectTrigger>
          <SelectContent className="max-h-[70vh]">
            {themeGroups.map(([label, list]) => list.length === 0 ? null : (
              <SelectGroup key={label}>
                <SelectLabel className="text-note text-muted-foreground">{label}</SelectLabel>
                {list.map((t) => <SelectItem key={t.id} value={t.id} className="text-data">{t.label}{t.id === current.theme.id ? ' · in use' : ''}</SelectItem>)}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        <div className="mt-2 flex gap-0.5 rounded-md bg-background p-0.5" role="tablist" aria-label="Variant">
          {(['light', 'dark'] as ThemeMode[]).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
              className={cn('flex-1 rounded px-3 py-0.5 text-nav', mode === m ? 'bg-card font-semibold shadow-sm' : 'text-muted-foreground')}>{MODE_NAME[m]}</button>
          ))}
        </div>
      </section>
      {full && tokens && (
        <section className={SIDEBAR_DIVIDER}>
          <h2 className={cn(SIDEBAR_HEADER, 'mb-1 px-1')}>Strength</h2>
          <ul className="flex flex-col gap-1">{STRENGTH_ORDER.map(strengthRow)}</ul>
        </section>
      )}
      {full && tokens && (
        <section className={SIDEBAR_DIVIDER}>
          <h2 className={cn(SIDEBAR_HEADER, 'mb-1 px-1')}>Settings</h2>
          <ul className="flex flex-col gap-px">{SEED_KEYS.map((k) => settingRow(k, SEED_INFO[k][0], full[k], full[k]))}</ul>
        </section>
      )}
    </div>
  );

  const side = page === 'rules' ? rulesSide : themesSide;

  // ---------------------------------------------------------------- editor box
  const check = (name: string, ratio: number, need: number) => (
    <div key={name} className="flex justify-between gap-3 border-b border-border py-0.5">
      <span>{name}</span>
      <span className={ratio >= need ? 'font-semibold text-success' : 'font-semibold text-destructive'}>
        {ratio.toFixed(2)}:1 {ratio >= need ? '✓' : '✗'} <span className="font-normal text-muted-foreground">({need}+)</span>
      </span>
    </div>
  );
  let editor: React.ReactNode = null;
  if (full && tokens) {
    const k = pick; const [label, help] = SEED_INFO[k];
    const isText = TEXT_SEEDS.includes(k);
    const checks = k === 'section' || k === 'section-text'
      ? [check('Header text on band', contrast(full['section-text'], full.section), 4.5)]
      : isText
      ? [check('on Page', contrast(full[k], full['surface-0']), 4.5), check('on Sidebar', contrast(full[k], full['surface-1']), 4.5), check('on Cards', contrast(full[k], full['surface-2']), 4.5)]
      : [check('Text on it', contrast(full['text-primary'], full[k]), 4.5), check('Muted text on it', contrast(full['text-muted'], full[k]), 4.5),
        ...(k === 'surface-1' ? [check('Highlight vs sidebar', contrast(tokens['--accent-soft'], full[k]), 1.2)] : [])];
    const was = opened.inputs[mode] ? completeSeeds(opened.inputs[mode]!, mode === 'dark', strengthOf(opened, mode))[k] : full[k];
    editor = (
      <>
        <div aria-hidden="true" className="h-[84px] w-[120px] rounded-lg border border-border" style={{ background: full[k] }} />
        <div className="min-w-0">
          <h2 className="text-title font-semibold">{label}</h2>
          <p className="mb-2 text-data leading-4 text-muted-foreground">{help}. A color that fails a check is shown lighter or darker so text stays readable.</p>
          <div className="flex flex-wrap items-center gap-2">
            <input type="color" value={full[k]} disabled={!canSave} aria-label={label} onChange={(e) => setSeed(k, e.currentTarget.value)}
              className="h-8 w-11 cursor-pointer rounded-md border border-border bg-transparent p-0" />
            <HexInput key={`${openId}-${mode}-${k}-${full[k]}`} value={full[k]} label={label} disabled={!canSave} onChange={(v) => setSeed(k, v)} />
            {was !== full[k] && <Button size="sm" variant="outline" className="h-6 px-2 text-data leading-4" onClick={() => setSeed(k, was)}>Reset to {was}</Button>}
          </div>
        </div>
        <div className="min-w-[220px] text-data leading-4"><div className="py-0.5 font-semibold">Contrast</div>{checks}</div>
      </>
    );
  }

  if (page === 'rules') {
    return (
      <div className="flex flex-col gap-2 p-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-title font-semibold">{ruleSection?.title ?? 'Design Rules'}</h1>
          <span className="flex-1" />
          <span className="text-data leading-4 text-muted-foreground">Read only · from <code className="font-mono">docs/design/BPS-UI-UX-GUIDELINES.md</code> · shown in local development only</span>
        </div>
        {rulesDoc.error && <Message tone="danger">{rulesDoc.error}</Message>}
        {!rulesDoc.sections && !rulesDoc.error && <Message tone="info">Reading the guidelines…</Message>}
        {!sidebarSlot && <div className="rounded-lg border bg-muted p-2">{side}</div>}
        {ruleSection && (
          <div className="rounded-lg border bg-card p-2">
            <DesignRulesList section={ruleSection} on={ruleOn} onToggle={(i) => setRuleOn((o) => (o === i ? -1 : i))} onHover={setRuleHover} />
          </div>
        )}
        <h2 className={cn(SIDEBAR_HEADER, 'mt-[22px] px-0.5')}>Sample · Enter Orders <span className="font-normal normal-case tracking-normal">(hover a rule to see where it applies; click any part for its rules)</span></h2>
        <EnterOrdersSample rules={{
          show: ruleShown,
          onParts: (parts) => {
            const hit = rulesDoc.sections ? ruleForParts(rulesDoc.sections, parts) : null;
            if (hit) { setRuleTitle(hit.title); setRuleOn(hit.index); }
          },
        }} />
        {sidebarSlot ? createPortal(side, sidebarSlot) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2 p-2">
      <div className="flex flex-wrap items-center gap-2">
        {editable || !inLib
          ? <Input value={draft.label} maxLength={LABEL_MAX} aria-label="Theme name" disabled={!canSave}
              onChange={(e) => { const label = e.currentTarget.value; setDraft((d) => ({ ...d, label })); setDirty((n) => n + 1); }} className="h-9 w-64 text-title font-semibold" />
          : <h1 className="text-title font-semibold">{draft.label}</h1>}
        {inLib && !editable && <span className="text-data leading-4 text-muted-foreground">{isProtected ? 'Protected: Save makes a copy' : 'Company theme: Save makes a copy under My themes'}</span>}
        <span className="flex-1" />
        {(() => {
          // Apply: the open theme becomes the one in use (as saved), in the user's own light/dark mode
          const inUse = current.theme.id === openId && ownMode === mode;
          const why = !inLib ? 'Save the theme first' : dirty > 0 ? 'Save or cancel your changes first' : inUse ? `This theme is in use in ${mode === 'dark' ? 'Dark' : 'Light'}` : null;
          const btn = (
            <Button variant="outline" disabled={!!why || busy}
              onClick={() => { if (inLib) void chooseAppearance({ mode, theme: inLib }, state).then((ok) => setMsg(ok ? { tone: 'success', text: `${inLib.label} ${mode === 'dark' ? 'Dark' : 'Light'} is now your theme.` } : { tone: 'danger', text: 'The theme could not be applied.' })); }}>
              Apply
            </Button>
          );
          return why ? <HoverTip label={why}>{btn}</HoverTip> : btn;
        })()}
        <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => setConfirmDelete(true)} disabled={busy}>Delete</Button>
        <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{deletable ? `Delete “${opened.label}”?` : `“${opened.label}” can't be deleted`}</AlertDialogTitle>
              <AlertDialogDescription>
                {deletable
                  ? `${isCompany ? 'It is removed for everyone in the company' : 'It is removed from My themes'}. This can't be undone.`
                  : isProtected ? 'Hearth, Bakery and High contrast are protected and stay for everyone. Save a copy to change one.' : 'Company themes can be deleted only by an admin with Themes write access.'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{deletable ? 'Cancel' : 'OK'}</AlertDialogCancel>
              {deletable && <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => void remove()}>Delete theme</AlertDialogAction>}
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <Button variant="outline" onClick={cancel} disabled={dirty === 0 || busy}>Cancel</Button>
        <Button onClick={() => void save()} disabled={dirty === 0 || busy || !canSave}>Save</Button>
      </div>

      {msg && <Message tone={msg.tone} onDismiss={() => setMsg(null)}>{msg.text}</Message>}
      {!lib && <Message tone="info">Loading the company&apos;s themes… If this stays, they could not be loaded; reload the page to try again.</Message>}

      {!sidebarSlot && <div className="rounded-lg border bg-muted p-2">{side}</div>}

      <div className="grid grid-cols-1 items-start gap-4 rounded-lg border bg-card p-3 md:grid-cols-[auto_minmax(0,1fr)_auto]">
        {editor ?? (
          <div className="md:col-span-3">
            <Message tone="info">This theme has no {mode} variant; the {mode === 'dark' ? 'light' : 'dark'} one is shown instead.
              {canSave && <Button size="sm" variant="secondary" className="ml-2" onClick={addMode}>Add a {mode} variant</Button>}</Message>
          </div>
        )}
      </div>

      <h2 className={cn(SIDEBAR_HEADER, 'mt-[22px] px-0.5')}>Sample · Enter Orders <span className="font-normal normal-case tracking-normal">(click any part to change it)</span></h2>
      <EnterOrdersSample onPick={(k) => { if (k in STRENGTH_INFO) document.getElementById(`strength-${k}`)?.focus(); else setPick(k as SeedKey); }} />

      <GithubImport fetchText={fetchText} disabled={!canSave} onSave={saveImported} want={mode} />
      {sidebarSlot ? createPortal(side, sidebarSlot) : null}
    </div>
  );
}

function HexInput({ value, label, disabled, onChange }: { value: string; label: string; disabled: boolean; onChange: (v: string) => void }) {
  const [text, setText] = useState(value); // remounted (key) when the color changes elsewhere
  return (
    <Input value={text} disabled={disabled} aria-label={`${label} hex`} spellCheck={false} className="h-8 w-24 font-mono text-data"
      onChange={(e) => { const v = e.currentTarget.value.trim(); setText(v); if (/^#[0-9a-f]{6}$/i.test(v)) onChange(v); }} />
  );
}

/** Enter Orders with mock data, drawn with the app's own classes so it follows the theme being edited. */
type SamplePick = SeedKey | StrengthKey;
const pickName = (k: string): string => (k in STRENGTH_INFO ? STRENGTH_INFO[k as StrengthKey][0] : SEED_INFO[k as SeedKey]?.[0] ?? k);

/**
 * Enter Orders with mock data, painted by the open theme. Every part names the setting that paints it (data-pick: its background or
 * strength; data-pick-text: its text): hover shows the name, a click picks it, and a second click on the same spot switches to its text.
 */
function EnterOrdersSample({ onPick, rules }: {
  onPick?: (k: SamplePick) => void;
  /** Design Rules tab: outline the parts a rule names (data-rule); a click reports the clicked part's keys, then its parents'. */
  rules?: { show: string[] | null; onParts: (parts: string[][]) => void };
}) {
  const box = useRef<HTMLDivElement>(null);
  const [outlines, setOutlines] = useState<{ top: number; left: number; width: number; height: number }[]>([]);
  const showKey = rules?.show?.join(' ') ?? '';
  useLayoutEffect(() => {
    const b = box.current;
    if (!b || !showKey) { setOutlines([]); return; }
    const o = b.getBoundingClientRect();
    const sel = showKey.split(' ').map((k) => `[data-rule~="${k}"]`).join(',');
    setOutlines([...b.querySelectorAll(sel)].map((e) => { const r = e.getBoundingClientRect(); return { top: r.top - o.top, left: r.left - o.left, width: r.width, height: r.height }; }));
  }, [showKey]);
  const last = useRef<{ el: Element | null; text: boolean }>({ el: null, text: false });
  const [hover, setHover] = useState<{ top: number; left: number; width: number; height: number; name: string } | null>(null);
  const target = (e: React.MouseEvent) => (e.target as Element).closest('[data-pick]');
  const keyOf = (el: Element, text: boolean) => (text && el.getAttribute('data-pick-text')) || el.getAttribute('data-pick')!;
  const onMove = (e: React.MouseEvent) => {
    if (rules) return;
    const el = target(e);
    if (!el || !box.current) { setHover(null); return; }
    const r = el.getBoundingClientRect(), o = box.current.getBoundingClientRect();
    const text = last.current.el === el && last.current.text;
    setHover({ top: r.top - o.top, left: r.left - o.left, width: r.width, height: r.height, name: pickName(keyOf(el, text)) + (el.getAttribute('data-pick-text') ? (text ? ' · click for background' : ' · click again for text') : '') });
  };
  const onClick = (e: React.MouseEvent) => {
    if (rules) {
      const parts: string[][] = [];
      for (let n: Element | null = (e.target as Element).closest('[data-rule]'); n && box.current?.contains(n); n = n.parentElement?.closest('[data-rule]') ?? null) {
        parts.push((n.getAttribute('data-rule') ?? '').split(' ').filter(Boolean));
      }
      rules.onParts(parts);
      return;
    }
    const el = target(e);
    if (!el || !onPick) return;
    e.preventDefault();
    const text = last.current.el === el ? !last.current.text && !!el.getAttribute('data-pick-text') : false;
    last.current = { el, text };
    onPick(keyOf(el, text) as SamplePick);
    onMove(e);
  };
  const tag = (bg: SamplePick, text?: SeedKey) => ({ 'data-pick': bg, ...(text ? { 'data-pick-text': text } : {}) });
  const rule = (keys: string) => ({ 'data-rule': keys }); // parts the guidelines' rules point at (<!-- sample: … --> in the doc)
  const row = (on: boolean, text: string) => (
    <li key={text}><span {...tag(on ? 'highlight' : 'hover', 'text-primary')} {...rule('sidebar-row')} className={cn('flex h-6 items-center rounded-md px-2 text-data text-foreground/80 hover:bg-hover hover:text-foreground', on && 'bg-accent font-medium text-accent-foreground')}><span className="min-w-0 flex-1 truncate">{text}</span></span></li>
  );
  const field = (label: string, value: string, cls = '', bg: SeedKey = 'surface-2') => (
    <div {...tag('surface-0', 'text-muted')} {...rule('field-label')} className="flex flex-col gap-1 text-data leading-4 text-muted-foreground">{label}
      <span {...tag(bg, bg === 'surface-2' ? 'text-primary' : undefined)} {...rule('field')} className={cn('flex h-9 items-center whitespace-nowrap rounded-md border border-input bg-background px-3 text-data text-foreground', cls)}>{value}</span>
    </div>
  );
  const lines: [string, string, string, number, string, string, string, React.ReactNode?][] = [
    ['10719', 'WHOLE WHEAT LRG CANAPE', 'Pcs', 3, 'sliced', '6.25', '18.75', <span key="c" {...tag('accent')} {...rule('badge')} className="rounded-full bg-accent px-1.5 text-note font-semibold text-accent-foreground">copied</span>],
    ['11655', 'BRIOCHE LRG CANAPE', 'Pcs', 3, 'sliced', '6.50', '19.50'],
    ['12601', 'PRETZEL BAGUETTE SESAME', 'Pcs', 2, '', '3.10', '6.20'],
    ['11631', 'BRIOCHE SOFT HAMBURGER', 'Doz', 6, '', '0.00', '0.00', <span key="w" {...tag('warning')} {...rule('badge')} className="rounded-full bg-warning-soft px-1.5 text-note font-semibold text-warning">no price</span>],
    ['13661', 'ALPINE SAMPLES', 'Pcs', 1, '', '0.00', '0.00', <span key="s" {...tag('success')} {...rule('badge')} className="rounded-full bg-success-soft px-1.5 text-note font-semibold text-success">sample</span>],
  ];
  return (
    <div ref={box} aria-label={rules ? 'Enter Orders sample: click any part for its design rules' : 'Enter Orders sample: click any part to change the setting that paints it'}
      onMouseMove={onMove} onMouseLeave={() => setHover(null)} onClick={onClick}
      {...tag('surface-0', 'text-primary')} {...rule('font')} className="relative grid cursor-pointer overflow-hidden rounded-lg border bg-background md:grid-cols-[220px_minmax(0,1fr)]">
      <aside {...tag('surface-1', 'text-primary')} className="flex flex-col gap-[22px] border-r bg-muted p-2">
        <section>
          <h3 {...tag('surface-1', 'text-muted')} {...rule('sidebar-header')} className={cn(SIDEBAR_HEADER, 'mb-1 px-1')}>Recent customers</h3>
          <div {...tag('surface-1', 'text-muted')} {...rule('sidebar-group')} className="px-1 text-note font-semibold text-muted-foreground">Today</div>
          <ul>{row(true, '15700 FEATHERSTONE BAKING')}{row(false, '15100 MRS BAKING')}{row(false, '02080 HARVARD CLUB')}</ul>
          <div {...tag('surface-1', 'text-muted')} {...rule('sidebar-group')} className="px-1 text-note font-semibold text-muted-foreground">Yesterday</div>
          <ul>{row(false, '04579 YALE CLUB')}{row(false, '07264 W HOTEL')}</ul>
        </section>
        <section className={SIDEBAR_DIVIDER} {...rule('sidebar-divider')}>
          <h3 {...tag('surface-1', 'text-muted')} {...rule('sidebar-header')} className={cn(SIDEBAR_HEADER, 'mb-1 flex items-center gap-1.5 px-1')}>Imports waiting <span {...tag('pro')} {...rule('badge')} className="rounded-full bg-info-soft px-1.5 text-note text-info">2</span></h3>
          <ul>{row(false, 'Featherstone · 14 rows')}{row(false, 'MRS · 22 rows')}</ul>
        </section>
      </aside>
      <div className="flex min-w-0 flex-col gap-2 p-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 {...tag('surface-0', 'text-primary')} {...rule('page-title')} className="text-title font-semibold">Enter Orders</h3><span className="flex-1" />
          <span {...rule('title-buttons')} className="flex gap-2">
            <Button {...tag('surface-2', 'text-primary')} {...rule('button-outline')} size="sm" variant="outline" tabIndex={-1}>Copy</Button>
            <Button {...tag('surface-2', 'text-primary')} {...rule('button-outline')} size="sm" variant="outline" tabIndex={-1}>Sample</Button>
            <Button {...tag('accent')} {...rule('button-primary')} size="sm" tabIndex={-1}>Save order</Button>
          </span>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {field('Customer', '15700 FEATHERSTONE BAKING', 'min-w-[220px]')}
          {field('Production Date', '12/04/2026')}
          {field('Production Date (not tomorrow)', '12/09/2026', 'bg-destructive/25 font-semibold text-destructive', 'danger')}
          {field('Production Time', 'MORNING ▾')}
          {field('Dept/Event', 'R01 A1006502 0005')}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-data">
            <thead>
              <tr {...tag('surface-1', 'text-muted')} {...rule('grid-header')} className="bg-muted text-muted-foreground">
                {['Item no', 'Description', 'Unit', 'Qty', 'Prep Options', 'Price', 'Extended'].map((h, i) => (
                  <th key={h} {...rule('grid-header-cell')} className={cn('border-b border-border px-2 py-1 font-semibold', i === 1 || i === 4 ? 'text-left' : i >= 5 || i === 3 ? 'text-right' : 'text-center')}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lines.map(([no, desc, unit, qty, prep, price, ext, t], i) => (
                <tr key={no} {...tag(i === 1 ? 'highlight' : 'hover', 'text-primary')} {...rule('grid-row')} className={cn('border-t border-border hover:bg-hover', i === 1 && 'bg-accent text-accent-foreground')}>
                  <td {...rule('cell-center')} className="px-2 text-center">{no}</td>
                  <td {...rule('cell-text')} className="px-2 text-left"><span className="flex items-center gap-1.5">{desc}{t}</span></td>
                  <td {...rule('cell-center')} className="px-2 text-center">{unit}</td>
                  <td {...rule('cell-amount quantity')} className="px-2 text-right tabular-nums">{qty}</td>
                  <td {...rule('cell-text')} className="px-2 text-left">{prep}</td>
                  <td {...rule('cell-amount money')} className="px-2 text-right tabular-nums">{price}</td>
                  <td {...rule('cell-amount money')} className="px-2 text-right tabular-nums">{ext}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div {...tag('surface-0', 'text-muted')} {...rule('totals')} className="flex justify-end gap-4 text-nav text-muted-foreground"><span>Lines <b className="text-foreground">5</b></span><span>Qty <b className="text-foreground">15</b></span><span>Total <b {...rule('money')} className="text-foreground tabular-nums">$44.45</b></span></div>
        <p {...tag('surface-0', 'text-muted')} {...rule('muted-text')} className="text-data leading-4 text-muted-foreground">Standing order for Tuesday MORNING applied · <span {...tag('accent')} className="text-primary underline">Show order history</span> · <span {...tag('danger')} className="text-destructive">1 item has no price</span></p>
      </div>
      {outlines.map((r, i) => (
        <div key={i} aria-hidden="true" className="pointer-events-none absolute rounded-[3px] bg-primary/10 outline-dashed outline-2 outline-offset-1 outline-primary" style={r} />
      ))}
      {hover && (
        <div aria-hidden="true" className="pointer-events-none absolute rounded-[3px] ring-2 ring-primary" style={{ top: hover.top, left: hover.left, width: hover.width, height: hover.height }}>
          <span className="absolute -top-5 left-0 whitespace-nowrap rounded bg-primary px-1.5 text-note font-semibold text-primary-foreground">{hover.name}</span>
        </div>
      )}
    </div>
  );
}

function GithubImport({ fetchText, disabled, onSave, want }: { fetchText: FetchText; disabled: boolean; onSave: (t: ImportedTheme, label: string) => Promise<boolean>; want: ThemeMode }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [found, setFound] = useState<{ theme: ImportedTheme; label: string; saved: boolean }[]>([]);
  const seq = useRef(0);
  const look = async () => {
    const n = ++seq.current; setBusy(true); setError(''); setFound([]);
    const r = await importFromGithub(url, fetchText);
    if (n !== seq.current) return;
    setBusy(false);
    if (!r.ok) setError(r.error); else setFound(r.themes.map((theme) => ({ theme, label: theme.label, saved: false })));
  };
  return (
    <Card className="border-border/60">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-title"><Download className="h-4 w-4" />Import from GitHub</CardTitle>
        <CardDescription>Paste a link to a public repository, folder or file with a Claude Code theme. Only its colors are read; any code in it is never run. It is saved under My themes.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form className="flex max-w-2xl items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (url.trim()) void look(); }}>
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="github-link">GitHub link</Label>
            <Input id="github-link" placeholder="https://github.com/owner/repo" value={url} onChange={(e) => setUrl(e.currentTarget.value)} inputMode="url" autoComplete="off" spellCheck={false} />
          </div>
          <Button type="submit" variant="secondary" disabled={busy || !url.trim()}>{busy ? 'Looking…' : 'Look up'}</Button>
        </form>
        {error && <Message tone="danger">{error}</Message>}
        {found.map((f, i) => {
          const def: ThemeDef = { v: 1, id: `import-preview-${i}`, label: f.label, inputs: f.theme.inputs };
          const d = deriveBps(def, want);
          return (
            <div key={i} data-testid="found-theme" className="flex flex-wrap items-start gap-3 rounded-md border p-3">
              <div className="w-40">{d.preview && <ThemeSwatch tokens={d.preview} />}</div>
              <div className="min-w-0 flex-1 space-y-2">
                <div className="max-w-xs space-y-1.5">
                  <Label htmlFor={`found-name-${i}`}>Name</Label>
                  <Input id={`found-name-${i}`} value={f.label} maxLength={LABEL_MAX} onChange={(e) => { const label = e.currentTarget.value; setFound((xs) => xs.map((x, j) => (j === i ? { ...x, label } : x))); }} />
                </div>
                <p className="text-data leading-4 text-muted-foreground">Found in <code>{f.theme.file}</code></p>
                {f.saved ? <Message tone="success">Saved.</Message>
                  : <Button size="sm" disabled={disabled} onClick={async () => { if (await onSave(f.theme, f.label)) setFound((xs) => xs.map((x, j) => (j === i ? { ...x, saved: true } : x))); }}>Save theme</Button>}
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
