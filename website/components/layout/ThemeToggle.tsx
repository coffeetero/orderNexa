'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, ChevronDown, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { chooseAppearance, nextQuickMode, useAppearanceState, useThemeLibrary } from '@/components/theme/AppearanceProvider';
import { isModeChoice } from '@/lib/theme/apply';
import { BUILTIN_THEMES, type ThemeDef } from '@/lib/theme/themes';

const MODES = [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'Follow system' }] as const;

/**
 * Light / dark and theme picker left of the avatar. Without `menu` (public pages) it is the quick light/dark switch. With `menu` (staff shell)
 * it opens a dropdown: Mode, then the company's themes and the user's own, then "Edit themes…" (Admin › Themes, for admins only).
 * It writes the same setting as the Themes page (this device's override, else the account).
 */
export function ThemeToggle({ menu = false }: { menu?: boolean }) {
  const state = useAppearanceState();
  const library = useThemeLibrary();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  if (!mounted) {
    return (
      <Button variant="ghost" size="icon" className="h-9 w-9 opacity-0">
        <Sun className="h-4 w-4" />
      </Button>
    );
  }

  const dark = state.mode === 'dark';
  const icon = dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />;
  if (!menu) {
    return (
      <Button
        variant="ghost"
        size="icon"
        className="h-9 w-9 text-foreground/70 hover:text-foreground hover:bg-secondary"
        onClick={() => void chooseAppearance({ mode: nextQuickMode(state.mode), theme: state.current.theme }, state)}
        aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        {icon}
      </Button>
    );
  }

  const groups: { label: string; themes: ThemeDef[] }[] = [
    // the library (fnd_themes) once loaded; until then the themes shipped with BPS
    { label: 'Company', themes: library ? library.themes.filter((t) => !t.mine) : BUILTIN_THEMES },
    { label: 'Mine', themes: library ? library.themes.filter((t) => t.mine) : [] },
  ];
  const current = state.current.theme;
  const listed = groups.some((g) => g.themes.some((t) => t.id === current.id));
  const pick = (theme: ThemeDef) => void chooseAppearance({ mode: state.current.mode, theme }, state);
  const row = (t: ThemeDef) => (
    <DropdownMenuItem key={t.id} onSelect={() => pick(t)} className="gap-2">
      <Check className={t.id === current.id ? 'h-3.5 w-3.5 text-primary' : 'h-3.5 w-3.5 opacity-0'} />
      {t.label}
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="h-9 gap-0.5 px-2 text-foreground/70 hover:text-foreground hover:bg-secondary" aria-label="Theme and light or dark mode">
          {icon}<ChevronDown className="h-3 w-3" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[80vh] w-56 overflow-y-auto">
        <DropdownMenuLabel className="text-data leading-4 uppercase tracking-wider text-muted-foreground">Mode</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={state.current.mode} onValueChange={(m) => { if (isModeChoice(m)) void chooseAppearance({ mode: m, theme: current }, state); }}>
          {MODES.map((m) => <DropdownMenuRadioItem key={m.value} value={m.value}>{m.label}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        {groups.map((g) => g.themes.length === 0 ? null : (
          <div key={g.label}>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-data leading-4 uppercase tracking-wider text-muted-foreground">{g.label}</DropdownMenuLabel>
            {g.themes.map(row)}
          </div>
        ))}
        {!listed && (
          <>
            <DropdownMenuSeparator />
            {row(current)}
          </>
        )}
        {library?.canEdit && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => router.push('/admin/themes')}>Edit themes…</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
