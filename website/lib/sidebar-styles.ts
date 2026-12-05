/** The sidebar section rules (design guidelines §7, Sidebar sections): header, single-line record row and divider. */
export const SIDEBAR_HEADER = 'text-data font-bold uppercase tracking-wider text-muted-foreground';
export const SIDEBAR_ROW = 'h-[18px] text-data';
/** A divider above a section: 2px, 5px to its header. The 22px above comes from the sidebar gap, or `mt-[22px]` inside a panel. */
export const SIDEBAR_DIVIDER = 'border-t-2 border-border pt-[5px]';
/**
 * Enter Orders sidebar sections (owner request 2026-12-04): a header band in the theme's Section header colors, 6px above
 * and below its text, Title Case (not all caps, owner 2026-12-05), no dividers, and 16px above each section but the first (32px until 2026-12-05).
 */
export const SIDEBAR_BAND = 'flex items-baseline justify-between bg-section px-2 py-1.5 leading-4 text-data font-bold text-section-foreground';
/** 16px above each section but the first (owner 2026-12-05; was 32px). */
export const SIDEBAR_SECTION_GAP = 'mt-4 first:mt-0';
