'use client';

import { IMPORT_COLUMNS, readOrderFile, STANDARD_COLUMNS, type ImportRow, type OrderFile, type StandardRow } from '@/lib/orders/import-csv';

/** Reads an order file picked or downloaded in the browser: Excel and PDF on the server (/api/orders/import/read), CSV / text here. */
export async function readOrderFileAny(file: File): Promise<OrderFile> {
  if (!/\.(xlsx|pdf)$/i.test(file.name)) return readOrderFile(await file.text());
  const fd = new FormData();
  fd.append('file', file);
  const res = await fetch('/api/orders/import/read', { method: 'POST', body: fd });
  const j = (await res.json()) as { data?: OrderFile; error?: string };
  if (!res.ok || j.error) throw new Error(j.error ?? 'Could not read the file');
  return j.data as OrderFile;
}

// Table rules: names and descriptions left, Qty right, the rest centered
const STD_ALIGN = ['text-center', 'text-left', 'text-left', 'text-center', 'text-center', 'text-center', 'text-center', 'text-left', 'text-right', 'text-left', 'text-left'];
const EXP_ALIGN = ['text-center', 'text-left', 'text-left', 'text-center', 'text-left', 'text-right'];

/** An order file's rows as read (Import Orders upload preview, an emailed order's attachment). override: the production
 *  date (as shown) and time that replace the file's on every row. */
export function OrderFileGrid({ file, override }: { file: OrderFile; override?: { date: string; time: string } | null }) {
  const std = file.layout === 'standard';
  const align = std ? STD_ALIGN : EXP_ALIGN;
  return (
    <div className="max-h-[28rem] overflow-auto rounded-md border">
      <table className="w-full text-data">
        <thead className="sticky top-0 bg-muted text-data">
          <tr>{(std ? STANDARD_COLUMNS : IMPORT_COLUMNS).map((h, i) => <th key={h} className={`px-2 py-1.5 ${align[i]}`}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {(file.rows as (StandardRow | ImportRow)[]).map((row, i) => {
            const cells = std
              ? ((r: StandardRow) => [r.cus_no, r.customer_name, r.department_event, override ? override.date : r.production_date,
                  override ? override.time : r.production_time, r.po_number, r.item_number, r.item_desc, r.qty, r.prep_options, r.notes])(row as StandardRow)
              : ((r: ImportRow) => [r.cus_no, r.customer_name, r.department_event, r.item_number, r.item_desc, r.qty])(row as ImportRow);
            return <tr key={i} className="border-t">{cells.map((v, j) => <td key={j} className={`px-2 py-1 ${align[j]}`}>{v}</td>)}</tr>;
          })}
        </tbody>
      </table>
      {file.file_total && <p className="border-t px-2 py-1 text-right text-data leading-4 text-muted-foreground">File total {file.file_total}</p>}
    </div>
  );
}
