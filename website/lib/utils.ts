import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/** The four named font sizes (tailwind.config.ts) are sizes, not colors: without this, cn() would drop them next to a text color. */
const twMerge = extendTailwindMerge({
  extend: { classGroups: { 'font-size': [{ text: ['note', 'data', 'nav', 'title'] }] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
