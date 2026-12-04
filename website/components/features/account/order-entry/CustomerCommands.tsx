'use client';

import { useEffect, useMemo, useState, type RefObject } from 'react';
import { cn } from '@/lib/utils';

/**
 * Order Entry › Customer box "/" commands (owner request 2026-12-03). Typing "/" in the Customer box opens this popup;
 * Enter runs the highlighted row. Date and time change the production slot; /s opens Search; /o, /i, /po find orders.
 */
export type CustomerCommand =
  | { kind: 'search' }
  | { kind: 'clear' }
  | { kind: 'slot'; date: string | null; code: string | null }
  | { kind: 'find'; find: 'ORDER' | 'INVOICE' | 'PO'; number: string };

type Code = { value: string; label: string };

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function fromIso(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}
export function showDate(s: string): string {
  const d = fromIso(s);
  return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${iso(d).slice(5, 7)}/${iso(d).slice(8)}/${d.getFullYear()}`;
}

/** The date part at the start of `t`, longest word first; returns the date and the text left over. */
function parseDate(t: string, screenDate: string): { date: string; rest: string } | null {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const mmdd = /^(\d{2})(\d{2})/.exec(t);
  if (mmdd) {
    const m = Number(mmdd[1]);
    const d = Number(mmdd[2]);
    // The nearest such date to today: last year, this year or next year.
    const candidates = [-1, 0, 1]
      .map((dy) => new Date(today.getFullYear() + dy, m - 1, d))
      .filter((c) => c.getMonth() === m - 1 && c.getDate() === d);
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => Math.abs(a.getTime() - today.getTime()) - Math.abs(b.getTime() - today.getTime()));
    return { date: iso(candidates[0]), rest: t.slice(4) };
  }
  const rel = /^([+-])(\d{1,3})/.exec(t);
  if (rel && screenDate) {
    const n = Number(rel[2]) * (rel[1] === '-' ? -1 : 1);
    return { date: iso(addDays(fromIso(screenDate), n)), rest: t.slice(rel[0].length) };
  }
  const words: [string, () => Date][] = [
    ['tomorrow', () => addDays(today, 1)],
    ['yesterday', () => addDays(today, -1)],
    ['today', () => today],
    ...WEEKDAYS.map((w, i): [string, () => Date] => [w, () => addDays(today, (i - today.getDay() + 7) % 7)]),
    ['tm', () => addDays(today, 1)],
    ['t', () => today],
    ['y', () => addDays(today, -1)],
  ];
  for (const [word, date] of words) {
    if (t.startsWith(word)) return { date: iso(date()), rest: t.slice(word.length) };
  }
  return null;
}

function parseCode(t: string, codes: Code[]): Code | null {
  return codes.find((c) => c.label.toLowerCase() === t || c.value.toLowerCase() === t) ?? null;
}

/** Reads the text after "/"; null when it is not a complete command. */
export function parseCustomerCommand(text: string, screenDate: string, codes: Code[]): CustomerCommand | null {
  const t = text.trim().toLowerCase();
  if (t === 's' || t === 'search') return { kind: 'search' };
  if (t === 'clear') return { kind: 'clear' };
  const find = /^(po|o|i)\s*(\S.*)$/.exec(t);
  if (find && (find[1] === 'po' || /^[\d-]+$/.test(find[2]))) {
    return { kind: 'find', find: find[1] === 'po' ? 'PO' : find[1] === 'o' ? 'ORDER' : 'INVOICE', number: find[2] };
  }
  const code = parseCode(t, codes);
  if (code) return { kind: 'slot', date: null, code: code.value };
  const date = parseDate(t, screenDate);
  if (!date) return null;
  if (date.rest === '') return { kind: 'slot', date: date.date, code: null };
  const restCode = parseCode(date.rest.trim(), codes);
  return restCode ? { kind: 'slot', date: date.date, code: restCode.value } : null;
}

function describe(cmd: CustomerCommand, codes: Code[]): string {
  if (cmd.kind === 'search') return 'Search existing orders';
  if (cmd.kind === 'clear') return 'Clear the screen (keeps date and time)';
  if (cmd.kind === 'find') return `Find ${cmd.find === 'ORDER' ? 'order' : cmd.find === 'INVOICE' ? 'invoice' : 'PO'} ${cmd.number.toUpperCase()}`;
  const code = cmd.code ? codes.find((c) => c.value === cmd.code)?.label ?? cmd.code : null;
  return ['Go to', cmd.date ? showDate(cmd.date) : null, code].filter(Boolean).join(' ');
}

/** Help rows: `text` fills the box when it needs a number, `run` runs as is. */
function helpRows(codes: Code[]): { key: string; text: string; help: string; run: boolean }[] {
  return [
    { key: '/s', text: 's', help: 'Search existing orders', run: true },
    { key: '/clear', text: 'clear', help: 'Clear the screen (keeps date and time)', run: true },
    { key: '/t  /tm  /y', text: 't', help: 'Today, tomorrow, yesterday', run: true },
    { key: '/1204', text: '', help: 'Date (MMDD), add a time: /1204am', run: false },
    { key: '/+3  /-30pm', text: '+', help: 'Days from the date shown, with a time', run: false },
    { key: codes.map((c) => `/${c.label.toLowerCase()}`).join('  '), text: codes[0]?.label.toLowerCase() ?? '', help: 'Production time only', run: true },
    { key: '/mon … /sun', text: 'mon', help: 'Next weekday (today counts)', run: true },
    { key: '/o5360', text: 'o', help: 'Open by order number', run: false },
    { key: '/i545617', text: 'i', help: 'Open by invoice number', run: false },
    { key: '/po12345', text: 'po', help: 'Find by PO number', run: false },
  ];
}

/** Sets the Customer box text the way typing does, so the combo box sees the change. */
function setInputText(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

export function CustomerCommandPopup({
  inputRef,
  screenDate,
  codes,
  onRun,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  screenDate: string;
  codes: Code[];
  onRun: (cmd: CustomerCommand) => void;
}) {
  const [text, setText] = useState<string | null>(null); // text after "/", null when closed
  const [active, setActive] = useState(0);
  const help = useMemo(() => helpRows(codes), [codes]);
  const parsed = text === null ? null : parseCustomerCommand(text, screenDate, codes);
  const rows = useMemo(() => {
    const out: { label: string; help: string; run: () => void }[] = [];
    const input = inputRef.current;
    const close = () => { if (input) setInputText(input, ''); setText(null); };
    if (parsed) out.push({ label: `/${text}`, help: describe(parsed, codes), run: () => { close(); onRun(parsed); } });
    for (const h of help) {
      out.push({
        label: h.key,
        help: h.help,
        run: () => {
          const cmd = h.run ? parseCustomerCommand(h.text, screenDate, codes) : null;
          if (cmd) { close(); onRun(cmd); return; }
          if (input) { setInputText(input, `/${h.text}`); input.focus(); }
        },
      });
    }
    return out;
  }, [parsed, text, help, codes, screenDate, onRun, inputRef]);

  useEffect(() => setActive(0), [text]);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const onInput = () => setText(input.value.startsWith('/') ? input.value.slice(1) : null);
    const onBlur = () => setTimeout(() => { if (document.activeElement !== input) setText(null); }, 150);
    input.addEventListener('input', onInput);
    input.addEventListener('blur', onBlur);
    return () => { input.removeEventListener('input', onInput); input.removeEventListener('blur', onBlur); };
  }, [inputRef]);

  // "/" always starts a new command, even over the chosen customer's name shown in the box.
  useEffect(() => {
    const input = inputRef.current;
    if (!input || text !== null) return;
    const onSlash = (e: KeyboardEvent) => {
      if (e.key !== '/') return;
      e.preventDefault();
      e.stopPropagation();
      setInputText(input, '/');
    };
    input.addEventListener('keydown', onSlash);
    return () => input.removeEventListener('keydown', onSlash);
  }, [inputRef, text]);

  // Keys go to the popup first (before the combo box and the page's numpad shortcuts) while it is open.
  useEffect(() => {
    const input = inputRef.current;
    if (!input || text === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, rows.length - 1));
      else if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
      else if (e.key === 'Enter') rows[active]?.run();
      else if (e.key === 'Escape') { setInputText(input, ''); setText(null); }
      else { e.stopPropagation(); return; }
      e.preventDefault();
      e.stopPropagation();
    };
    input.addEventListener('keydown', onKey);
    return () => input.removeEventListener('keydown', onKey);
  }, [inputRef, text, rows, active]);

  if (text === null) return null;
  return (
    <div
      role="listbox"
      aria-label="Commands"
      className="absolute left-0 top-full z-[60] mt-1 w-max min-w-full max-w-[480px] overflow-hidden rounded-md border border-input bg-popover py-1 text-[13px] shadow-md"
      onMouseDown={(e) => e.preventDefault()}
    >
      {text !== '' && !parsed && (
        <div className="px-2 py-0.5 text-warning">Not a command yet: keep typing, or pick one below</div>
      )}
      {rows.map((r, i) => (
        <button
          key={r.label + r.help}
          type="button"
          role="option"
          aria-selected={i === active}
          tabIndex={-1}
          onClick={r.run}
          onMouseEnter={() => setActive(i)}
          className={cn(
            'flex h-5 w-full items-center gap-3 px-2 text-left',
            i === active ? 'bg-primary text-primary-foreground' : 'hover:bg-accent',
          )}
        >
          <span className="min-w-[110px] font-mono font-semibold">{r.label}</span>
          <span className={cn('truncate', i === active ? '' : 'text-muted-foreground')}>{r.help}</span>
        </button>
      ))}
    </div>
  );
}
