/** The sidebar section rules (design guidelines §7, Sidebar sections): header, single-line record row and divider. */
export const SIDEBAR_HEADER = 'text-data font-bold uppercase tracking-wider text-muted-foreground';
export const SIDEBAR_ROW = 'h-[18px] text-data';
/** A divider above a section: 2px, 5px to its header. The 22px above comes from the sidebar gap, or `mt-[22px]` inside a panel. */
export const SIDEBAR_DIVIDER = 'border-t-2 border-border pt-[5px]';
/**
 * Enter Orders sidebar sections (owner request 2026-12-04): a header band in the theme's highlight color (accent), 6px above
 * and below its text, no dividers, and 32px above each section but the first.
 */
export const SIDEBAR_BAND = 'flex items-baseline justify-between bg-accent px-2 py-1.5 leading-4 text-data font-bold uppercase tracking-wider text-accent-foreground';
/** 32px above each section but the first. */
export const SIDEBAR_SECTION_GAP = 'mt-8 first:mt-0';
