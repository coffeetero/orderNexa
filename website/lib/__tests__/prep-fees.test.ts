import { describe, expect, it } from 'vitest';
import { addPrepOption, calcPrepFee, linePrepFee, parsePrepCodes, prepFeeText, prepKey, prepLocked, prepOptionsInOrder, unpricedPrep, withRequiredPrep } from '@/lib/orders/prep-fees';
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

  it('replaces an option of the same prep group, keeps the others', () => {
    const SL25: PrepOption = { item_id: 4, value: 'SL.25', label: 'Sliced 1/4"', fee: null, factor: 1, group: 'SLICING' };
    const SL5: PrepOption = { item_id: 5, value: 'SL.5', label: 'Sliced 1/2"', fee: null, factor: 1, group: 'SLICING' };
    const allowed = [SL25, SL5, CVRD_PCS];
    // a saved line carries no group: it is looked up from the item's options
    const saved = [{ value: 'SL.25', label: 'Sliced 1/4"' }, { value: 'CVRD', label: 'Covered' }];
    expect(addPrepOption(saved, SL5, allowed).map((o) => o.value)).toEqual(['CVRD', 'SL.5']);
    expect(addPrepOption([CVRD_PCS], SL25, allowed).map((o) => o.value)).toEqual(['CVRD', 'SL.25']);
  });

  it('adds Always options and locks them and their group, even unpriced or not fitting the unit', () => {
    const BG: PrepOption = { item_id: 6, value: 'BG', label: 'Bagged', unit: 'BAG', fee: null, factor: null, required: true };
    const SL25: PrepOption = { item_id: 4, value: 'SL.25', label: 'Sliced 1/4"', fee: null, factor: 1, group: 'SLICING', required: true };
    const SL5: PrepOption = { item_id: 5, value: 'SL.5', label: 'Sliced 1/2"', fee: null, factor: 1, group: 'SLICING' };
    const allowed = [BG, SL25, SL5, CVRD_PCS];
    expect(withRequiredPrep([CVRD_PCS], allowed).map((o) => o.value)).toEqual(['CVRD', 'BG', 'SL.25']);
    expect(withRequiredPrep([{ value: 'BG', label: 'Bagged' }], allowed).map((o) => o.value)).toEqual(['BG', 'SL.25']);
    expect(prepLocked({ value: 'BG', label: 'Bagged' }, allowed)).toBe(true);   // saved lines carry no flag
    expect(prepLocked(SL5, allowed)).toBe(true);                               // same group as an Always option
    expect(prepLocked(CVRD_PCS, allowed)).toBe(false);
    expect(addPrepOption([SL25], SL5, allowed).map((o) => o.value)).toEqual(['SL.25']);
    expect(prepFeeText(BG, 'DOZ')).toBe('always, no fee');
  });
});
