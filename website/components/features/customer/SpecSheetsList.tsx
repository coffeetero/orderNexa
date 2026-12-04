'use client';

import { useEffect, useState } from 'react';
import { FileText, ImageIcon } from 'lucide-react';

interface Row { item_id: number; item_number: string | null; item_name: string; has_image: boolean }

/** Customer portal › Orders › Spec Sheets: the products whose spec sheet the bakery shares, each opening the PDF. */
export function SpecSheetsList({ tenantId, customerId }: { tenantId: number; customerId: number }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/items/spec-sheets?tenant_id=${tenantId}&customer_id=${customerId}`)
      .then(async (r) => {
        const json = (await r.json()) as { data?: Row[]; error?: string };
        if (!live) return;
        if (!r.ok || json.error) setError(json.error ?? 'Could not load the spec sheets.');
        else setRows(json.data ?? []);
      })
      .catch(() => live && setError('Could not load the spec sheets.'));
    return () => { live = false; };
  }, [tenantId, customerId]);

  const q = `tenant_id=${tenantId}&customer_id=${customerId}`;
  if (error) return <p className="text-nav text-destructive">{error}</p>;
  if (!rows) return <p className="text-nav text-muted-foreground">Loading…</p>;
  if (!rows.length) return <p className="text-nav text-muted-foreground">No spec sheets have been shared yet.</p>;

  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full text-data">
        <thead className="bg-muted/50 text-data leading-4 text-muted-foreground">
          <tr>
            <th className="w-14 px-4 py-2 text-center align-bottom font-medium">Picture</th>
            <th className="px-4 py-2 text-center align-bottom font-medium">Product Code</th>
            <th className="px-4 py-2 text-center align-bottom font-medium">Product</th>
            <th className="px-4 py-2 text-center align-bottom font-medium">Spec Sheet</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.item_id} className="border-t border-border hover:bg-muted/40">
              <td className="px-4 py-1.5">
                {r.has_image
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={`/api/items/image?${q}&item_id=${r.item_id}`} alt="" className="h-10 w-10 rounded bg-white object-contain" />
                  : <span className="grid h-10 w-10 place-items-center rounded bg-muted text-muted-foreground"><ImageIcon className="h-4 w-4" /></span>}
              </td>
              <td className="px-4 py-1.5 tabular-nums">{r.item_number}</td>
              <td className="px-4 py-1.5">{r.item_name}</td>
              <td className="px-4 py-1.5 text-center">
                <a className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  href={`/api/items/spec-sheet?${q}&item_id=${r.item_id}`} target="_blank" rel="noreferrer">
                  <FileText className="h-4 w-4" />Open PDF
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
