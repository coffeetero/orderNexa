import { describe, expect, it } from 'vitest';
import { readOrderFile, standardTemplateCsv, STANDARD_COLUMNS } from '@/lib/orders/import-csv';

const HEADER = STANDARD_COLUMNS.join(',');

describe('standard order file layout', () => {
  it('reads the eleven columns, skips the header and takes the Total row apart', () => {
    const f = readOrderFile(`${HEADER}\n15702,BEO,,12/20/2026,MORNING,PO-1,10100,BAGUETTE,12,"sliced,bagged",Back door\nTotal,12\n`);
    expect(f).toEqual({
      layout: 'standard', file_total: '12',
      rows: [{ cus_no: '15702', customer_name: 'BEO', department_event: '', production_date: '12/20/2026', production_time: 'MORNING',
        po_number: 'PO-1', item_number: '10100', item_desc: 'BAGUETTE', qty: '12', prep_options: 'sliced,bagged', notes: 'Back door' }],
    });
  });

  it('treats missing trailing Prep Options and Notes as blank, and works without a header or Total row', () => {
    const f = readOrderFile('15702,,,2026-12-20,AM,,10100,BAGUETTE,3\n15702,,,2026-12-21,PM,,10100,BAGUETTE,4,,\n');
    expect(f.layout).toBe('standard');
    expect(f.file_total).toBeNull();
    expect(f.rows).toHaveLength(2);
    expect(f.rows[0]).toMatchObject({ production_time: 'AM', qty: '3', prep_options: '', notes: '' });
  });

  it('reads tab-separated text pasted from Excel', () => {
    const f = readOrderFile(`${STANDARD_COLUMNS.join('\t')}\n15702\t\t\t12/20/2026\tMORNING\t\t10100\tBAGUETTE\t2\tsliced\t\n`);
    expect(f.rows[0]).toMatchObject({ cus_no: '15702', qty: '2', prep_options: 'sliced' });
  });

  it('refuses a short row', () => {
    expect(() => readOrderFile(`${HEADER}\n15702,,,12/20/2026,MORNING,,10100\n15702,,,12/20/2026,MORNING,,10100,X,1\n`)).toThrow(/Data row 1 has 7 columns/);
  });

  it('still reads the old six-column Export Orders layout', () => {
    const f = readOrderFile('Cus no,Customer,Department/Event,Item no,Item description,Qty\n15702,BEO,,10100,BAGUETTE,3\n');
    expect(f).toEqual({ layout: 'export', file_total: null,
      rows: [{ cus_no: '15702', customer_name: 'BEO', department_event: '', item_number: '10100', item_desc: 'BAGUETTE', qty: '3' }] });
  });

  it('the template reads back as the standard layout with its Total matching the rows', () => {
    const f = readOrderFile(standardTemplateCsv());
    expect(f.layout).toBe('standard');
    expect(f.rows).toHaveLength(2);
    expect(Number(f.file_total)).toBe(f.rows.reduce((s, r) => s + Number(r.qty), 0));
  });
});
