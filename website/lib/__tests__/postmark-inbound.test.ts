import { describe, expect, it } from 'vitest';
import forwarded from './fixtures/postmark-inbound-forwarded.json';
import { inboundAuthorized, recipientsOf, toReceivePayload, type PostmarkInbound } from '@/lib/email/postmark-inbound';

const basic = (s: string) => `Basic ${Buffer.from(s).toString('base64')}`;

describe('Postmark inbound webhook', () => {
  it('accepts only the configured Basic Auth user and password', () => {
    expect(inboundAuthorized(basic('hook:s3cret'), 'hook', 's3cret')).toBe(true);
    expect(inboundAuthorized(basic('hook:wrong'), 'hook', 's3cret')).toBe(false);
    expect(inboundAuthorized(null, 'hook', 's3cret')).toBe(false);
    expect(inboundAuthorized(basic('hook:s3cret'), undefined, undefined)).toBe(false);
  });

  it('collects every recipient: To, the Postmark address and the forwarding headers, lower case, once each', () => {
    expect(recipientsOf(forwarded as PostmarkInbound)).toEqual([
      'orders@example-bakery.test', '0123456789abcdef0123456789abcdef@inbound.postmarkapp.com',
    ]);
    expect(recipientsOf({ To: 'Shop <Moraglen+Orders@Example.com>' })).toEqual(['moraglen+orders@example.com']);
  });

  it('builds the receive payload: the Message-ID header, the sender, the date and the attachments in order', () => {
    const { payload, files } = toReceivePayload(forwarded as PostmarkInbound);
    expect(payload).toMatchObject({
      message_id: '<CAF=sample-forwarded-0001@mail.gmail.com>', from_address: 'orders@customer-cafe.test', from_name: 'Pat Buyer',
      subject: 'Featherstone orders for 12/21/2033', received_at: '2026-12-01T15:42:00.000Z',
    });
    expect(files).toHaveLength(3);
    const [csv, png, pdf] = payload.attachments;
    expect(csv.order_file).toMatchObject({ layout: 'standard', file_total: '36' });
    expect((csv.order_file as { rows: unknown[] }).rows).toHaveLength(2);
    expect(png).toEqual({ file_name: 'logo.png', content_type: 'image/png', size_bytes: 16 });
    expect(pdf.read_error).toBe('PDF files are not read yet');
  });

  it('a CSV that cannot be read keeps the reason; a message without a sender is refused', () => {
    const bad = { ...forwarded, Attachments: [{ Name: 'x.csv', Content: Buffer.from('Cus no,Customer,Dept/Event,Production date,Production time,PO Number,Item no,Item description,Qty\n15702,,,12/20/2033\n').toString('base64'), ContentType: 'text/csv' }] };
    expect(toReceivePayload(bad as PostmarkInbound).payload.attachments[0].read_error).toMatch(/columns/);
    expect(() => toReceivePayload({ MessageID: 'x' })).toThrow(/no message id or sender/);
  });
});
