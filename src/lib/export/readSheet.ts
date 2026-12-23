// Read the first sheet of an Excel file (.xlsx) or a CSV in the browser, with no
// extra library: .xlsx is a zip; its parts are inflated with the browser's own
// DecompressionStream('deflate-raw') and the sheet XML is read with DOMParser.
// Returns rows of cell text (the first row is usually the header).

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Files of a zip by name (central directory), inflated on demand. */
async function unzip(buf: ArrayBuffer, wanted: (name: string) => boolean): Promise<Map<string, string>> {
  const v = new DataView(buf); const bytes = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('এটা সঠিক Excel (.xlsx) ফাইল না');
  const count = v.getUint16(eocd + 10, true); let p = v.getUint32(eocd + 16, true);
  const out = new Map<string, string>(); const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true), extraLen = v.getUint16(p + 30, true), commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true); const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (!wanted(name)) continue;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = bytes.subarray(start, start + size);
    out.set(name, dec.decode(method === 0 ? raw : await inflateRaw(raw)));
  }
  return out;
}

const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

async function readXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const files = await unzip(buf, n => n === 'xl/sharedStrings.xml' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n) || n === 'xl/workbook.xml');
  const sheetName = [...files.keys()].filter(n => n.startsWith('xl/worksheets/')).sort()[0];
  if (!sheetName) throw new Error('Excel ফাইলে কোনো শিট পাওয়া যায়নি');
  const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
  const shared = files.get('xl/sharedStrings.xml') ? [...xml(files.get('xl/sharedStrings.xml')!).getElementsByTagName('si')].map(si => [...si.getElementsByTagName('t')].map(t => t.textContent ?? '').join('')) : [];
  const rows: string[][] = [];
  for (const r of [...xml(files.get(sheetName)!).getElementsByTagName('row')]) {
    const row: string[] = [];
    for (const c of [...r.getElementsByTagName('c')]) {
      const type = c.getAttribute('t'); const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
      const text = type === 's' ? (shared[Number(v)] ?? '') : type === 'inlineStr' ? [...c.getElementsByTagName('t')].map(t => t.textContent ?? '').join('') : v;
      row[colIndex(c.getAttribute('r') ?? 'A')] = text.trim();
    }
    rows.push(Array.from(row, x => x ?? ''));
  }
  return rows;
}

function readCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === ',') { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}

/** Rows of the first sheet; blank rows dropped. */
export async function readSheet(file: File): Promise<string[][]> {
  const rows = /\.xlsx$/i.test(file.name) ? await readXlsx(await file.arrayBuffer()) : readCsv((await file.text()).replace(/^\uFEFF/, ''));
  return rows.filter(r => r.some(c => c && c.trim()));
}
