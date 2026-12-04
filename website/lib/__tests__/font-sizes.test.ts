import { describe, expect, it } from 'vitest';
import { cn } from '../utils';

describe('named font sizes in cn()', () => {
  it('keeps a size next to a text color', () => {
    expect(cn('text-data text-muted-foreground')).toBe('text-data text-muted-foreground');
    expect(cn('text-note font-semibold text-warning')).toBe('text-note font-semibold text-warning');
  });
  it('lets a later size replace an earlier one', () => {
    expect(cn('text-sm', 'text-data')).toBe('text-data');
    expect(cn('text-title', 'text-nav')).toBe('text-nav');
  });
});
