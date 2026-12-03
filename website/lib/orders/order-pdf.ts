import { getDocumentProxy } from 'unpdf';
import { STANDARD_COLUMNS } from '@/lib/orders/import-csv';

interface Run { text: string; x: number; mid: number; y: number }
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Words of every page, grouped into lines (top to bottom, left to right). */
async function pdfLines(bytes: Uint8Array): Promise<Run[][]> {
  const pdf = await getDocumentProxy(bytes).catch(() => { throw new Error('The PDF could not be opened'); });
  const lines: Run[][] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const content = await (await pdf.getPage(p)).getTextContent();
    const runs: Run[] = [];
    for (const it of content.items as { str?: string; transform?: number[]; width?: number }[]) {
      if (!it.str?.trim() || !it.transform) continue;
      // The PDF may hand over neighbouring cells as one run ("Production date Production time"), so split it into words,
      // each placed by its share of the run's width.
      const x0 = it.transform[4];
      const perChar = it.str.length ? (it.width ?? 0) / it.str.length : 0;
      for (const m of it.str.matchAll(/\S+/g)) {
        const x = x0 + (m.index ?? 0) * perChar;
        runs.push({ text: m[0], x, mid: x + (m[0].length * perChar) / 2, y: it.transform[5] });
      }
    }
    runs.sort((a, b) => b.y - a.y || a.x - b.x);
    const pageLines: Run[][] = [];
    for (const r of runs) {
      const line = pageLines[pageLines.length - 1];
      if (line && Math.abs(line[0].y - r.y) <= 3) line.push(r); else pageLines.push([r]);
    }
    for (const l of pageLines) lines.push(l.sort((a, b) => a.x - b.x));
  }
  return lines;
}

/** Where each standard column starts, when this line is the standard header (labels may be split into several runs). */
function headerStarts(line: Run[]): number[] | null {
  const starts: number[] = [];
  let col = 0; let acc = ''; let accX = 0;
  for (const r of line) {
    if (col >= STANDARD_COLUMNS.length) return null;
    if (!acc) accX = r.x;
    acc = acc ? `${acc} ${r.text}` : r.text;
    const want = norm(STANDARD_COLUMNS[col]);
    if (norm(acc) === want) { starts.push(accX); col++; acc = ''; }
    else if (!want.startsWith(norm(acc))) return null;
  }
  return col >= 9 && !acc ? starts : null; // Prep Options and Notes may be left off
}

/**
 * A PDF of the standard order layout → cells for readOrderCells. Needs the standard header row (Cus no … Qty, Prep Options,
 * Notes) as text, so a printed or scanned PDF cannot be read. Each text run goes to the column its centre falls under; a line
 * with no Item no and no Qty continues the row above (wrapped text), a line starting with Total is the Total row.
 */
export async function readOrderPdfCells(bytes: Uint8Array): Promise<string[][]> {
  const lines = await pdfLines(bytes);
  let starts: number[] | null = null;
  const rows: string[][] = [];
  for (const line of lines) {
    const h = headerStarts(line);
    if (h) { starts = h; continue; } // the header, or the header repeated on a later page
    if (!starts) continue; // titles above the table
    const s = starts;
    const cells: string[] = s.map(() => '');
    for (const r of line) {
      let c = 0;
      while (c + 1 < s.length && s[c + 1] <= r.mid) c++;
      cells[c] = cells[c] ? `${cells[c]} ${r.text}` : r.text;
    }
    if (/^total\b/i.test(cells[0])) {
      rows.push(['Total', line.slice(1).map((r) => r.text).join(' ').trim()]);
      continue;
    }
    const prev = rows[rows.length - 1];
    if (!cells[6] && !cells[8] && prev && prev[0] !== 'Total') {
      cells.forEach((v, i) => { if (v) prev[i] = prev[i] ? `${prev[i]} ${v}` : v; });
      continue;
    }
    rows.push(cells);
  }
  if (!starts) {
    throw new Error(`The PDF has no header row with the standard columns (${STANDARD_COLUMNS.join(', ')}). Send the file as CSV or Excel.`);
  }
  return [STANDARD_COLUMNS.slice(0, starts.length), ...rows];
}
