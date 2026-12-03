import { describe, expect, it } from 'vitest';
import { BASIS_LABEL, fmtBatches, fmtQty, fmtWeight, basisNote, pickedList, timesLabel } from '../production/postings';

describe('production postings display helpers', () => {
  it('formats batches to one decimal', () => {
    expect(fmtBatches(0.37)).toBe('0.4');
    expect(fmtBatches(2)).toBe('2.0');
    expect(fmtBatches(1234.56)).toBe('1,234.6');
  });
  it('formats quantities with separators and at most one decimal', () => {
    expect(fmtQty(1661.8)).toBe('1,661.8');
    expect(fmtQty(155)).toBe('155');
  });
  it('formats weights whole unless asked', () => {
    expect(fmtWeight(918.02)).toBe('918.02');
    expect(fmtWeight(1234.5)).toBe('1,234.50');
    expect(fmtWeight(33.293, 1)).toBe('33.3');
  });
  it('labels every basis', () => {
    expect(BASIS_LABEL.LAST_WEEK.long).toBe("Last Week's Orders");
  });
  it('notes what every posting was based on', () => {
    expect(basisNote({ basis: 'ORDERS', pct: 100 })).toBe('Current Actual 100%');
    expect(basisNote({ basis: 'LAST_WEEK', pct: 70 })).toBe("Last Week's Orders 70%");
  });
  it('labels the production times button', () => {
    const all = [{ value: 'MORNING', label: 'AM' }, { value: 'LUNCH', label: 'PM' }];
    expect(timesLabel(all, new Set(['MORNING', 'LUNCH']))).toBe('All times');
    expect(timesLabel(all, new Set(['LUNCH']))).toBe('PM');
    expect(timesLabel(all, new Set())).toBe('None');
  });
  it('sends null when everything is picked, else the picked values', () => {
    expect(pickedList(['A', 'B'], new Set())).toBeNull();
    expect(pickedList(['A', 'B'], new Set(['A']))).toEqual(['B']);
    expect(pickedList(['A', 'B'], new Set(['A', 'B']))).toEqual([]);
  });
});
