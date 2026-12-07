import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { DriveBackupFileInfo } from '../src/types/mess.ts';

const DATA_ROOT = path.resolve(process.cwd(), '.mess-data');
const SCRIPT_PROPS_FILE = path.join(DATA_ROOT, 'script-properties.json');
const DRIVE_DIR = path.join(DATA_ROOT, 'drive');
const DRIVE_INDEX_FILE = path.join(DRIVE_DIR, 'index.json');

export const LOCAL_WORKSPACE_TOKEN = 'LOCAL_WORKSPACE';

function ensureDirs() {
  if (!fs.existsSync(DATA_ROOT)) fs.mkdirSync(DATA_ROOT, { recursive: true });
  if (!fs.existsSync(DRIVE_DIR)) fs.mkdirSync(DRIVE_DIR, { recursive: true });
}

function safeId(raw: string): string {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

export function getScriptProperty(key: string): string {
  ensureDirs();
  if (!fs.existsSync(SCRIPT_PROPS_FILE)) return '';
  try {
    const data = JSON.parse(fs.readFileSync(SCRIPT_PROPS_FILE, 'utf8')) as Record<string, string>;
    return String(data?.[key] || '').trim();
  } catch {
    return '';
  }
}

export function setScriptProperty(key: string, value: string): void {
  ensureDirs();
  let data: Record<string, string> = {};
  if (fs.existsSync(SCRIPT_PROPS_FILE)) {
    try {
      data = JSON.parse(fs.readFileSync(SCRIPT_PROPS_FILE, 'utf8')) as Record<string, string>;
    } catch {
      data = {};
    }
  }
  data[key] = value;
  fs.writeFileSync(SCRIPT_PROPS_FILE, JSON.stringify(data, null, 2), 'utf8');
}

export function deleteScriptProperty(key: string): void {
  ensureDirs();
  if (!fs.existsSync(SCRIPT_PROPS_FILE)) return;
  try {
    const data = JSON.parse(fs.readFileSync(SCRIPT_PROPS_FILE, 'utf8')) as Record<string, string>;
    delete data[key];
    fs.writeFileSync(SCRIPT_PROPS_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch {}
}

interface LocalSheetTab {
  properties: {
    sheetId: number;
    title: string;
    gridProperties?: { frozenRowCount?: number; rowCount?: number; columnCount?: number };
  };
  rows: string[][];
}

interface LocalSpreadsheetDoc {
  spreadsheetId: string;
  spreadsheetUrl: string;
  properties: {
    title: string;
    locale?: string;
    timeZone?: string;
  };
  sheets: LocalSheetTab[];
}

function docFilePath(spreadsheetId: string): string {
  return path.join(DATA_ROOT, `${safeId(spreadsheetId)}.json`);
}

export function localSpreadsheetExists(spreadsheetId: string): boolean {
  const clean = safeId(spreadsheetId);
  return Boolean(clean && fs.existsSync(docFilePath(clean)));
}

function loadSpreadsheet(spreadsheetId: string): LocalSpreadsheetDoc {
  const filePath = docFilePath(spreadsheetId);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Spreadsheet ${spreadsheetId} not found.`);
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as LocalSpreadsheetDoc;
}

function saveSpreadsheet(doc: LocalSpreadsheetDoc): void {
  ensureDirs();
  fs.writeFileSync(docFilePath(doc.spreadsheetId), JSON.stringify(doc, null, 2), 'utf8');
}

function colLettersToIndex(letters: string): number {
  let idx = 0;
  const up = letters.toUpperCase();
  for (let i = 0; i < up.length; i++) {
    idx = idx * 26 + (up.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

interface ParsedRange {
  sheetTitle: string;
  startCol: number;
  endCol: number | null;
  startRow: number; // 0-based
  endRow: number | null; // 0-based inclusive
}

function parseA1Range(rawRange: string): ParsedRange {
  const trimmed = decodeURIComponent(rawRange).trim();
  const bangIdx = trimmed.indexOf('!');
  let sheetPart = trimmed;
  let cellPart = '';
  if (bangIdx >= 0) {
    sheetPart = trimmed.slice(0, bangIdx).trim();
    cellPart = trimmed.slice(bangIdx + 1).trim();
  }
  if (sheetPart.startsWith("'") && sheetPart.endsWith("'")) {
    sheetPart = sheetPart.slice(1, -1).replace(/''/g, "'");
  }

  if (!cellPart) {
    return { sheetTitle: sheetPart, startCol: 0, endCol: null, startRow: 0, endRow: null };
  }

  const [fromCell, toCell] = cellPart.split(':');
  const parseCell = (cell: string) => {
    const match = String(cell || '').trim().match(/^([A-Za-z]+)?(\d+)?$/);
    return {
      col: match?.[1] ? colLettersToIndex(match[1]) : null,
      row: match?.[2] ? Math.max(0, Number(match[2]) - 1) : null,
    };
  };

  const a = parseCell(fromCell);
  const b = toCell ? parseCell(toCell) : null;

  const startCol = a.col ?? 0;
  const startRow = a.row ?? 0;
  const endCol = b ? b.col : a.col;
  const endRow = b ? b.row : a.row;

  return {
    sheetTitle: sheetPart,
    startCol,
    endCol: endCol ?? null,
    startRow,
    endRow: toCell ? endRow : a.row,
  };
}

function readRangeValues(doc: LocalSpreadsheetDoc, rawRange: string): string[][] {
  const parsed = parseA1Range(rawRange);
  const tab = doc.sheets.find(
    (s) => s.properties.title.trim().toUpperCase() === parsed.sheetTitle.trim().toUpperCase()
  );
  if (!tab) return [];

  const maxRow =
    parsed.endRow !== null ? Math.min(tab.rows.length - 1, parsed.endRow) : tab.rows.length - 1;
  const result: string[][] = [];
  for (let r = parsed.startRow; r <= maxRow; r++) {
    const row = tab.rows[r] || [];
    const maxCol =
      parsed.endCol !== null ? parsed.endCol : Math.max(0, row.length - 1);
    const sliced: string[] = [];
    for (let c = parsed.startCol; c <= maxCol; c++) {
      sliced.push(String(row[c] ?? ''));
    }
    while (sliced.length > 0 && sliced[sliced.length - 1] === '' && parsed.endCol === null) {
      sliced.pop();
    }
    result.push(sliced);
  }
  return result;
}

function writeRangeValues(doc: LocalSpreadsheetDoc, rawRange: string, values: string[][]): void {
  const parsed = parseA1Range(rawRange);
  const tab = doc.sheets.find(
    (s) => s.properties.title.trim().toUpperCase() === parsed.sheetTitle.trim().toUpperCase()
  );
  if (!tab) {
    throw new Error(`Sheet ${parsed.sheetTitle} not found.`);
  }
  for (let rOff = 0; rOff < values.length; rOff++) {
    const targetRow = parsed.startRow + rOff;
    while (tab.rows.length <= targetRow) {
      tab.rows.push([]);
    }
    const rowValues = values[rOff] || [];
    for (let cOff = 0; cOff < rowValues.length; cOff++) {
      const targetCol = parsed.startCol + cOff;
      while (tab.rows[targetRow].length <= targetCol) {
        tab.rows[targetRow].push('');
      }
      tab.rows[targetRow][targetCol] = String(rowValues[cOff] ?? '');
    }
  }
}

function appendRangeValues(doc: LocalSpreadsheetDoc, rawRange: string, values: string[][]): void {
  const parsed = parseA1Range(rawRange);
  const tab = doc.sheets.find(
    (s) => s.properties.title.trim().toUpperCase() === parsed.sheetTitle.trim().toUpperCase()
  );
  if (!tab) {
    throw new Error(`Sheet ${parsed.sheetTitle} not found.`);
  }
  for (const rowValues of values) {
    const nextRow: string[] = [];
    for (let c = 0; c < parsed.startCol; c++) nextRow.push('');
    for (const cell of rowValues) nextRow.push(String(cell ?? ''));
    tab.rows.push(nextRow);
  }
}

function clearRangeValues(doc: LocalSpreadsheetDoc, rawRange: string): void {
  const parsed = parseA1Range(rawRange);
  const tab = doc.sheets.find(
    (s) => s.properties.title.trim().toUpperCase() === parsed.sheetTitle.trim().toUpperCase()
  );
  if (!tab) return;
  if (parsed.startRow === 0 && parsed.endRow === null && parsed.startCol === 0) {
    tab.rows = [];
    return;
  }
  const endRow = parsed.endRow !== null ? Math.min(tab.rows.length - 1, parsed.endRow) : tab.rows.length - 1;
  for (let r = parsed.startRow; r <= endRow; r++) {
    if (!tab.rows[r]) continue;
    const endCol = parsed.endCol !== null ? parsed.endCol : tab.rows[r].length - 1;
    for (let c = parsed.startCol; c <= endCol; c++) {
      if (c < tab.rows[r].length) tab.rows[r][c] = '';
    }
  }
}

export async function handleLocalSheetsRequest<T>(
  reqPath: string,
  options: RequestInit = {}
): Promise<T> {
  const method = String(options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(String(options.body)) : undefined;

  const [pathOnly, queryString = ''] = reqPath.split('?');
  const qs = new URLSearchParams(queryString);

  // POST '' -> Create spreadsheet
  if ((!pathOnly || pathOnly === '/') && method === 'POST') {
    ensureDirs();
    const spreadsheetId = `local_mess_${crypto.randomBytes(6).toString('hex')}`;
    const title = String(body?.properties?.title || 'THE MESS — MEAL 2027 DATABASE');
    const sheetDefs = Array.isArray(body?.sheets) ? body.sheets : [];
    const doc: LocalSpreadsheetDoc = {
      spreadsheetId,
      spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}`,
      properties: {
        title,
        locale: body?.properties?.locale || 'en_US',
        timeZone: body?.properties?.timeZone || 'Asia/Dhaka',
      },
      sheets: sheetDefs.map((s: any, idx: number) => ({
        properties: {
          sheetId: idx + 1,
          title: String(s?.properties?.title || `Sheet${idx + 1}`),
          gridProperties: {
            frozenRowCount: s?.properties?.gridProperties?.frozenRowCount ?? 1,
            rowCount: 1000,
            columnCount: 26,
          },
        },
        rows: [],
      })),
    };
    saveSpreadsheet(doc);
    return {
      spreadsheetId: doc.spreadsheetId,
      spreadsheetUrl: doc.spreadsheetUrl,
      properties: doc.properties,
      sheets: doc.sheets.map((s) => ({ properties: s.properties })),
    } as T;
  }

  const cleanPath = pathOnly.startsWith('/') ? pathOnly.slice(1) : pathOnly;

  // Match /:id/values:batchGet
  if (cleanPath.endsWith('/values:batchGet')) {
    const id = decodeURIComponent(cleanPath.slice(0, -'/values:batchGet'.length));
    const doc = loadSpreadsheet(id);
    const ranges = qs.getAll('ranges');
    const valueRanges = ranges.map((range) => ({
      range,
      values: readRangeValues(doc, range),
    }));
    return { valueRanges } as T;
  }

  // Match /:id/values:batchUpdate
  if (cleanPath.endsWith('/values:batchUpdate') && method === 'POST') {
    const id = decodeURIComponent(cleanPath.slice(0, -'/values:batchUpdate'.length));
    const doc = loadSpreadsheet(id);
    const updates = Array.isArray(body?.data) ? body.data : [];
    for (const item of updates) {
      writeRangeValues(doc, String(item.range || ''), Array.isArray(item.values) ? item.values : []);
    }
    saveSpreadsheet(doc);
    return { spreadsheetId: id } as T;
  }

  // Match /:id/values:batchClear
  if (cleanPath.endsWith('/values:batchClear') && method === 'POST') {
    const id = decodeURIComponent(cleanPath.slice(0, -'/values:batchClear'.length));
    const doc = loadSpreadsheet(id);
    const ranges = Array.isArray(body?.ranges) ? body.ranges : [];
    for (const rng of ranges) {
      clearRangeValues(doc, String(rng || ''));
    }
    saveSpreadsheet(doc);
    return { spreadsheetId: id } as T;
  }

  // Match /:id:batchUpdate
  if (cleanPath.endsWith(':batchUpdate') && method === 'POST') {
    const id = decodeURIComponent(cleanPath.slice(0, -':batchUpdate'.length));
    const doc = loadSpreadsheet(id);
    const requests = Array.isArray(body?.requests) ? body.requests : [];
    for (const r of requests) {
      if (r?.addSheet?.properties?.title) {
        const nextSheetId =
          doc.sheets.reduce((max, s) => Math.max(max, s.properties.sheetId), 0) + 1;
        doc.sheets.push({
          properties: {
            sheetId: nextSheetId,
            title: String(r.addSheet.properties.title),
            gridProperties: {
              frozenRowCount: r.addSheet.properties?.gridProperties?.frozenRowCount ?? 1,
              rowCount: 1000,
              columnCount: 26,
            },
          },
          rows: [],
        });
      } else if (r?.deleteDimension?.range?.dimension === 'ROWS') {
        const range = r.deleteDimension.range;
        const tab = doc.sheets.find((s) => s.properties.sheetId === Number(range.sheetId));
        if (tab) {
          const start = Math.max(0, Number(range.startIndex));
          const end = Math.max(start, Number(range.endIndex));
          tab.rows.splice(start, end - start);
        }
      }
    }
    saveSpreadsheet(doc);
    return { spreadsheetId: id } as T;
  }

  // Match /:id/values/:range(:append)
  const valuesMarker = '/values/';
  const valuesPos = cleanPath.indexOf(valuesMarker);
  if (valuesPos > 0) {
    const id = decodeURIComponent(cleanPath.slice(0, valuesPos));
    let rest = cleanPath.slice(valuesPos + valuesMarker.length);
    const isAppend = rest.endsWith(':append');
    if (isAppend) rest = rest.slice(0, -':append'.length);
    const range = decodeURIComponent(rest);
    const doc = loadSpreadsheet(id);

    if (method === 'GET') {
      return { range, values: readRangeValues(doc, range) } as T;
    }
    if (method === 'PUT') {
      writeRangeValues(doc, range, Array.isArray(body?.values) ? body.values : []);
      saveSpreadsheet(doc);
      return { spreadsheetId: id, updatedRange: range } as T;
    }
    if (method === 'POST' && isAppend) {
      appendRangeValues(doc, range, Array.isArray(body?.values) ? body.values : []);
      saveSpreadsheet(doc);
      return { spreadsheetId: id, tableRange: range } as T;
    }
  }

  // Match /:id (metadata GET)
  const spreadsheetId = decodeURIComponent(cleanPath);
  const doc = loadSpreadsheet(spreadsheetId);
  return {
    spreadsheetId: doc.spreadsheetId,
    spreadsheetUrl: doc.spreadsheetUrl,
    properties: doc.properties,
    sheets: doc.sheets.map((s) => ({
      properties: {
        ...s.properties,
        gridProperties: {
          ...s.properties.gridProperties,
          rowCount: Math.max(s.rows.length, s.properties.gridProperties?.rowCount || 1000),
          columnCount: s.properties.gridProperties?.columnCount || 26,
        },
      },
    })),
  } as T;
}

interface LocalDriveMeta {
  id: string;
  name: string;
  mimeType: string;
  folderPath: string;
  createdTime: string;
  sizeBytes: number;
  storedFileName: string;
}

function readDriveIndex(): LocalDriveMeta[] {
  ensureDirs();
  if (!fs.existsSync(DRIVE_INDEX_FILE)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(DRIVE_INDEX_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeDriveIndex(entries: LocalDriveMeta[]): void {
  ensureDirs();
  fs.writeFileSync(DRIVE_INDEX_FILE, JSON.stringify(entries, null, 2), 'utf8');
}

export function localUploadDriveFile(input: {
  name: string;
  mimeType: string;
  folderPath: string;
  buffer: Buffer;
  overwriteInFolder?: boolean;
}): { id: string; name: string; createdTime: string; sizeBytes: number; webViewLink: string } {
  ensureDirs();
  const entries = readDriveIndex();
  const existing = input.overwriteInFolder
    ? entries.find((e) => e.folderPath === input.folderPath && e.name === input.name)
    : undefined;

  const id = existing?.id || `drv_${crypto.randomBytes(8).toString('hex')}`;
  const storedFileName = existing?.storedFileName || `${id}.bin`;
  const createdTime = new Date().toISOString();
  fs.writeFileSync(path.join(DRIVE_DIR, storedFileName), input.buffer);

  const meta: LocalDriveMeta = {
    id,
    name: input.name,
    mimeType: input.mimeType,
    folderPath: input.folderPath,
    createdTime,
    sizeBytes: input.buffer.length,
    storedFileName,
  };

  if (existing) {
    const idx = entries.findIndex((e) => e.id === id);
    entries[idx] = meta;
  } else {
    entries.push(meta);
  }
  writeDriveIndex(entries);

  return {
    id,
    name: meta.name,
    createdTime,
    sizeBytes: meta.sizeBytes,
    webViewLink: `/api/mess/attachments/${encodeURIComponent(id)}`,
  };
}

export function localDownloadDriveFile(fileId: string): {
  buffer: Buffer;
  mimeType: string;
  name: string;
} {
  const entries = readDriveIndex();
  const found = entries.find((e) => e.id === fileId);
  if (!found) {
    throw new Error(`Stored file ${fileId} not found.`);
  }
  const filePath = path.join(DRIVE_DIR, found.storedFileName);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Stored file binary missing for ${fileId}.`);
  }
  return {
    buffer: fs.readFileSync(filePath),
    mimeType: found.mimeType,
    name: found.name,
  };
}

export function localListDriveFiles(folderPrefix: string, mimeType?: string): DriveBackupFileInfo[] {
  const entries = readDriveIndex();
  return entries
    .filter(
      (e) =>
        e.folderPath.startsWith(folderPrefix) &&
        (!mimeType || e.mimeType === mimeType)
    )
    .sort((a, b) => b.createdTime.localeCompare(a.createdTime))
    .slice(0, 30)
    .map((e) => ({
      fileId: e.id,
      name: e.name,
      createdTime: e.createdTime,
      sizeBytes: e.sizeBytes,
      webViewLink: `/api/mess/attachments/${encodeURIComponent(e.id)}`,
    }));
}
