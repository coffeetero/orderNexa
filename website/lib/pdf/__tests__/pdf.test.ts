import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { bakersPdf } from '../bakers';
import { deliveryPdf } from '../delivery';
import { labelsPdf } from '../labels';
import { packagingPdf } from '../packaging';
import { clean } from '../kit';

const isPdf = (bytes: Uint8Array) => new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-';

describe('pdf reports', () => {
  it('clean() keeps WinAnsi and replaces the rest', () => {
    expect(clean('Café – “quoted” ✓')).toBe('Café - "quoted" ?');
  });

  it("Baker's List #1: doughs fill the left column, then the right, then more pages", async () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ item_id: i, item_number: `1180${i}`, item_name: `LIGHT RYE ITEM ${i}`, unit: 'Doz', unit_pieces: 12, quantity: i + 1, pieces: (i + 1) * 12, weight: (i + 1) * 1.3 }));
    const shape = { shape_code: 'FREEFORM', shape_name: 'Freeform', unit_weight: 1.3, weight_uom: 'LB', quantity: 465, pieces: 465 * 12, weight: 604.5, items };
    const bytes = await bakersPdf({
      from: '2026-10-30', to: '2026-10-30', date_label: 'Friday, 10.30.26', printed_label: 'Sun., 11.29.26 08:53am', production_code: null,
      order_count: 75, quantity: 465 * 6, weight: 604.5 * 6, last_printed_at: '2026-10-30T14:00:00Z', changed_since_print: true,
      doughs: Array.from({ length: 8 }, (_, d) => ({ dough_code: `D${d}`, dough_name: `Dough ${d}`, quantity: 465, weight: 604.5, shapes: [shape] })),
    });
    expect(isPdf(bytes)).toBe(true);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(3);
  });

  it('labels: one 4x2 inch page per label', async () => {
    const label = {
      production_date: '2026-11-23', production_code: 'MORNING', delivery_date: '2026-11-24', customer_name: 'Chase Corp',
      department_event: 'BOARD ROOM', order_number: '1000-0001', po_number: 'PO-9', item_number: 'B1', item_name: 'Baguette ’Tradition’',
      quantity: 12, unit_of_sale: 'EA', prep_options: 'Sliced, Bagged',
    };
    const bytes = await labelsPdf({ labels: [label, { ...label, department_event: 'CHASE CORP' }, label] });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(3);
    const { width, height } = doc.getPage(0).getSize();
    expect([width, height]).toEqual([288, 144]);
  });

  it('packaging: an invoice prints once per copy, with its number', async () => {
    const inv = {
      document_number: 'INV-001000', customer_name: 'Chase Corp', customer_number: '1100', production_date: '2026-11-23',
      production_code: 'MORNING', delivery_date: '2026-11-24', amount: 36, copies: 2,
      orders: [{ order_number: '1000-0001', department_event: 'BOARD ROOM', po_number: null, order_total: 36,
        lines: [{ line_number: 1, source_type: 'ITEM', item_description: 'Baguette', quantity: 12, unit_price: 3, amount: 36 }] }],
    };
    const bytes = await packagingPdf({ invoices: [inv] }, 'test');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
  });

  it('delivery: renders stops for a route', async () => {
    const bytes = await deliveryPdf({
      stops: [
        { delivery_date: '2026-11-24', route: 'A', shipment_number: 'SHP-001000', customer_name: 'Chase Corp', customer_number: null,
          address: '1 5th Ave, New York, NY', delivery_method: 'Own truck', invoice_numbers: ['INV-001000'], items: [{ item_name: 'Baguette', quantity: 12 }] },
        { delivery_date: '2026-11-24', route: null, shipment_number: 'SHP-001001', customer_name: 'Cafe', customer_number: null,
          address: null, delivery_method: null, invoice_numbers: [], items: [] },
      ],
    }, 'test');
    expect(isPdf(bytes)).toBe(true);
  });
});
