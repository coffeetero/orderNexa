import { describe, expect, it } from 'vitest';
import { calcPrepFee, linePrepFee, parsePrepCodes, prepFeeText, prepKey, prepOptionsInOrder, unpricedPrep } from '@/lib/orders/prep-fees';
import type { PrepOption } from '@/lib/types';

const SLCD_DOZ: PrepOption = { item_id: 1, value: 'SLCD', label: 'Sliced', unit: 'DOZ', fee: 0.04, factor: 1 };
const SLCD_PCS: PrepOption = { ...SLCD_DOZ, factor: 1 / 12 };
const BG_PCS: PrepOption = { item_id: 2, value: 'BG', label: 'Bagged', unit: 'BAG', fee: 0.1, factor: null };
const CVRD_PCS: PrepOption = { item_id: 3, value: 'CVRD', label: 'Covered', unit: 'PCS', fee: null, factor: 1 };

describe('prep option fees', () => {
  it('keys a line on its prep options in any order', () => {
    expect(prepKey([CVRD_PCS, SLCD_DOZ])).toBe(prepKey([{ value: 'slcd', label: '' }, { value: 'CVRD', label: '' }]));
    expect(prepKey([])).toBe('');
  });

  it('charges fee x factor x quantity, rounded to cents', () => {
    expect(calcPrepFee([SLCD_DOZ], [SLCD_DOZ], 10)).toBe(0.4);
    expect(calcPrepFee([SLCD_PCS], [{ value: 'SLCD', label: 'Sliced' }], 24)).toBe(0.08);
  });

  it('adds nothing for an option without a price, one that does not apply, or a sample', () => {
    expect(calcPrepFee([SLCD_PCS, CVRD_PCS, BG_PCS], [SLCD_PCS, CVRD_PCS, BG_PCS], 24)).toBe(0.08);
    expect(calcPrepFee([SLCD_DOZ], [SLCD_DOZ], 10, true)).toBe(0);
  });

  it('lists chosen options with no price', () => {
    expect(unpricedPrep([SLCD_PCS, CVRD_PCS], [SLCD_PCS, CVRD_PCS]).map((o) => o.value)).toEqual(['CVRD']);
  });

  it('describes each option in the pick list', () => {
    expect(prepFeeText(SLCD_DOZ, 'DOZ')).toBe('$0.04/DOZ');
    expect(prepFeeText(CVRD_PCS, 'PCS')).toBe('type fee');
    expect(prepFeeText({ ...SLCD_DOZ, fee: 0 }, 'DOZ')).toBe('free');
    expect(prepFeeText(BG_PCS, 'PCS')).toBe('not for PCS');
  });

  it('puts options in the pricing book first, and leaves out ones that do not apply', () => {
    const r = prepOptionsInOrder([CVRD_PCS, BG_PCS, SLCD_PCS]);
    expect(r.priced.map((o) => o.value)).toEqual(['SLCD']);
    expect(r.notPriced.map((o) => o.value)).toEqual(['CVRD']);
    expect(prepOptionsInOrder([{ value: 'X', label: 'x' }]).priced).toHaveLength(1);   // no customer yet: fee unknown
  });

  it('shows a typed fee instead of the calculated one, never on a sample', () => {
    expect(linePrepFee(0.4, {})).toBe(0.4);
    expect(linePrepFee(0.4, { prep_fee_typed: true, prep_fee: 2.5 })).toBe(2.5);
    expect(linePrepFee(0.4, { prep_fee_typed: true, prep_fee: 2.5, is_sample: true })).toBe(0);
  });

  it('reads typed short codes, refusing unknown ones and options that do not apply', () => {
    const r = parsePrepCodes('slcd, bg  XX slcd', [SLCD_PCS, BG_PCS, CVRD_PCS]);
    expect(r.picked.map((o) => o.value)).toEqual(['SLCD']);
    expect(r.unknown).toEqual(['BG', 'XX']);
  });
});
