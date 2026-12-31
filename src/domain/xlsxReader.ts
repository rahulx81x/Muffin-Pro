/**
 * Zero-dependency browser .xlsx reader using the Central Directory +
 * Web Compression Streams API (`DecompressionStream('deflate-raw')`) + DOMParser.
 * Supports Google Sheets' "File -> Download -> Microsoft Excel (.xlsx)" exports.
 */

export interface ParsedWorksheet {
  name: string;
  headers: string[];
  rows: Record<string, string>[];
}

interface ZipEntry {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  localHeaderOffset: number;
}

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

function readZipCentralDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');

  // Locate End of Central Directory record scanning backwards (max comment 65535 bytes)
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('This file does not appear to be a valid .xlsx workbook.');
  }

  const cdCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  const entries = new Map<string, ZipEntry>();
  let pos = cdOffset;

  for (let i = 0; i < cdCount && pos + 46 <= bytes.length; i++) {
    if (view.getUint32(pos, true) !== CD_SIG) break;
    const compressionMethod = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    entries.set(name, {
      name,
      compressionMethod,
      compressedSize,
      localHeaderOffset,
    });

    pos += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

async function decompressDeflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'Your browser does not support built-in .xlsx decompression. Please export tabs as CSV instead.'
    );
  }
  const stream = new Blob([compressed as unknown as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

async function readZipEntryText(
  bytes: Uint8Array,
  entries: Map<string, ZipEntry>,
  entryName: string
): Promise<string | null> {
  // Handle ZIP entry lookup case-insensitively as a fallback
  const findEntry = (target: string): ZipEntry | undefined => {
    const direct = entries.get(target);
    if (direct) return direct;
    const lower = target.toLowerCase();
    for (const [k, v] of entries.entries()) {
      if (k.toLowerCase() === lower) return v;
    }
    return undefined;
  };
  const entry = findEntry(entryName);
  if (!entry) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = entry.localHeaderOffset;
  if (offset + 30 > bytes.length || view.getUint32(offset, true) !== LOCAL_SIG) {
    return null;
  }

  const nameLen = view.getUint16(offset + 26, true);
  const extraLen = view.getUint16(offset + 28, true);
  const dataStart = offset + 30 + nameLen + extraLen;
  const compressed = bytes.slice(dataStart, dataStart + entry.compressedSize);

  let raw: Uint8Array;
  if (entry.compressionMethod === 0) {
    raw = compressed;
  } else if (entry.compressionMethod === 8) {
    raw = await decompressDeflateRaw(compressed);
  } else {
    throw new Error(
      `Unsupported .xlsx compression method (${entry.compressionMethod}). Try exporting as CSV.`
    );
  }

  return new TextDecoder('utf-8').decode(raw);
}

function parseXml(xml: string): Document {
  return new DOMParser().parseFromString(xml, 'application/xml');
}

function columnLettersToIndex(letters: string): number {
  let index = 0;
  for (let i = 0; i < letters.length; i++) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }
  return index - 1;
}

function cellRefToColIndex(ref: string | null): number {
  if (!ref) return -1;
  const match = ref.match(/^([A-Za-z]+)/);
  if (!match) return -1;
  return columnLettersToIndex(match[1].toUpperCase());
}

function normalizeZipPath(target: string): string {
  const parts = target.replace(/\\/g, '/').split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  const joined = resolved.join('/');
  if (joined.startsWith('xl/')) return joined;
  return `xl/${joined}`;
}

function getElementsByLocalName(parent: Document | Element, localName: string): Element[] {
  const all = parent.getElementsByTagName('*');
  const result: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) {
      result.push(all[i]);
    }
  }
  return result;
}

function extractSharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const doc = parseXml(xml);
  const items = getElementsByLocalName(doc, 'si');
  return items.map((si) => {
    const tNodes = getElementsByLocalName(si, 't');
    return tNodes.map((t) => t.textContent ?? '').join('');
  });
}

function extractCellValue(cell: Element, sharedStrings: string[]): string {
  const type = cell.getAttribute('t');
  if (type === 'inlineStr') {
    const tNodes = getElementsByLocalName(cell, 't');
    return tNodes.map((t) => t.textContent ?? '').join('').trim();
  }

  const vNode = getElementsByLocalName(cell, 'v')[0];
  const raw = vNode?.textContent ?? '';
  if (!raw) return '';

  if (type === 's') {
    const idx = Number(raw);
    return (Number.isInteger(idx) ? sharedStrings[idx] ?? '' : '').trim();
  }
  if (type === 'b') {
    return raw === '1' ? 'TRUE' : 'FALSE';
  }
  return raw.trim();
}

function parseSheetRows(xml: string, sharedStrings: string[]): string[][] {
  const doc = parseXml(xml);
  const rowElements = getElementsByLocalName(doc, 'row');
  const matrix: string[][] = [];

  for (const rowEl of rowElements) {
    const cells = getElementsByLocalName(rowEl, 'c');
    const rowArr: string[] = [];
    let nextCol = 0;

    for (const cell of cells) {
      const refIdx = cellRefToColIndex(cell.getAttribute('r'));
      const col = refIdx >= 0 ? refIdx : nextCol;
      rowArr[col] = extractCellValue(cell, sharedStrings);
      nextCol = col + 1;
    }

    for (let i = 0; i < rowArr.length; i++) {
      if (rowArr[i] === undefined) rowArr[i] = '';
    }
    matrix.push(rowArr);
  }

  return matrix;
}

export async function readXlsxWorkbook(buffer: ArrayBuffer): Promise<ParsedWorksheet[]> {
  const bytes = new Uint8Array(buffer);
  const entries = readZipCentralDirectory(bytes);

  const [workbookXml, relsXml, sharedStringsXml] = await Promise.all([
    readZipEntryText(bytes, entries, 'xl/workbook.xml'),
    readZipEntryText(bytes, entries, 'xl/_rels/workbook.xml.rels'),
    readZipEntryText(bytes, entries, 'xl/sharedStrings.xml'),
  ]);

  if (!workbookXml || !relsXml) {
    throw new Error('Could not read workbook structure from this .xlsx file.');
  }

  const sharedStrings = extractSharedStrings(sharedStringsXml);

  // Map rId -> target path
  const relDoc = parseXml(relsXml);
  const relMap = new Map<string, string>();
  for (const rel of getElementsByLocalName(relDoc, 'Relationship')) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    if (id && target) {
      relMap.set(id, normalizeZipPath(target));
    }
  }

  // Read sheets in workbook order
  const wbDoc = parseXml(workbookXml);
  const worksheets: ParsedWorksheet[] = [];

  for (const sheetEl of getElementsByLocalName(wbDoc, 'sheet')) {
    const name = sheetEl.getAttribute('name') ?? '';
    const rId =
      sheetEl.getAttribute('r:id') ??
      sheetEl.getAttributeNS(
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
        'id'
      );
    if (!name || !rId) continue;

    const targetPath = relMap.get(rId);
    if (!targetPath) continue;

    const sheetXml = await readZipEntryText(bytes, entries, targetPath);
    if (!sheetXml) continue;

    const matrix = parseSheetRows(sheetXml, sharedStrings);
    const nonEmpty = matrix.filter((r) => r.some((c) => c.trim() !== ''));
    if (nonEmpty.length === 0) {
      worksheets.push({ name, headers: [], rows: [] });
      continue;
    }

    const headers = nonEmpty[0].map((h) => h.trim());
    const rows: Record<string, string>[] = [];
    for (let i = 1; i < nonEmpty.length; i++) {
      const obj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        if (h) obj[h] = (nonEmpty[i][idx] ?? '').trim();
      });
      rows.push(obj);
    }

    worksheets.push({ name, headers, rows });
  }

  return worksheets;
}
