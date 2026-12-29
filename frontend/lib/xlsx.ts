/**
 * A list as an Excel file: one sheet, its headings in the first row, written in
 * the browser from the rows on screen.
 *
 * **Not a CSV, as the app's other exports are, because Excel rewrites what it
 * reads from one.** APHA's class code APR1 (Amateur Ranch Pleasure) opens as the
 * date 1-Apr, and PtHA's 00100 as 100. Here each cell says what it holds, so a
 * name or a code stays as it is, even once somebody edits it.
 *
 * An .xlsx is a zip of XML files. These are the few Excel needs, stored without
 * compression, which keeps the zip short to write: 1,000 classes are about 320 KB.
 */

/** Text stays text, a number can be sorted and summed, and null is a blank cell. */
export type SheetValue = string | number | null;

export type Sheet = {
  /** The sheet's tab in Excel: 31 characters at most, and none of `[]:*?/\`. */
  name: string;
  /** At most 26, one letter each. */
  headings: string[];
  /** Each in the order of the headings. */
  rows: SheetValue[][];
};

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

/** The two ways a cell is drawn, by their place in `STYLES`. Text is formatted as
 *  text too, or Excel would turn APR1 into a date when its cell is edited. */
const TEXT = 1;
const HEADING = 2;
const STYLES = `${XML}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Text as XML holds it. A control character, which a paste can bring in, would
 *  stop Excel opening the file, so it is dropped. */
const escape = (text: string) =>
  text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const letter = (column: number) => String.fromCharCode(65 + column);

function cell(value: SheetValue, column: number, row: number, style: number): string {
  if (value === null || value === '') return '';
  const at = `r="${letter(column)}${row}"`;
  if (typeof value === 'number') return `<c ${at}><v>${value}</v></c>`;
  return `<c ${at} s="${style}" t="inlineStr"><is><t>${escape(value)}</t></is></c>`;
}

const line = (values: SheetValue[], row: number, style: number) =>
  `<row r="${row}">${values.map((value, column) => cell(value, column, row, style)).join('')}</row>`;

/** The sheet, each column as wide as its longest cell and the headings kept in
 *  view as it scrolls. */
function sheetXml({ headings, rows }: Sheet): string {
  const widths = headings.map((heading, column) =>
    Math.min(60, 2 + rows.reduce((most, row) => Math.max(most, String(row[column] ?? '').length), heading.length)),
  );
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`);
  const lines = [line(headings, 1, HEADING), ...rows.map((row, i) => line(row, i + 2, TEXT))];
  return `${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols.join('')}</cols><sheetData>${lines.join('')}</sheetData></worksheet>`;
}

const relationships = (targets: [type: string, target: string][]) =>
  `${XML}<Relationships xmlns="${PACKAGE}/relationships">${targets
    .map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${OFFICE}/${type}" Target="${target}"/>`)
    .join('')}</Relationships>`;

/** The checksum a zip keeps of each of its files. */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Numbers as a zip's headers hold them, each two bytes or four. */
function header(...numbers: [value: number, size: 2 | 4][]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(numbers.reduce((sum, [, size]) => sum + size, 0));
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const [value, size] of numbers) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return bytes;
}

/** A zip of text files, uncompressed: each file behind a header, then a
 *  directory of them all, then where the directory is. */
function zip(files: [path: string, text: string][]): Uint8Array<ArrayBuffer>[] {
  const utf8 = new TextEncoder();
  const body: Uint8Array<ArrayBuffer>[] = [];
  const directory: Uint8Array<ArrayBuffer>[] = [];
  const sizeOf = (parts: Uint8Array[]) => parts.reduce((sum, part) => sum + part.length, 0);
  for (const [path, text] of files) {
    const name = utf8.encode(path);
    const data = utf8.encode(text);
    // Version 2.0, no flags, stored, and dated 1980-01-01, the first day a zip has.
    const about = header(
      ...([20, 0, 0, 0, 0x21] as const).map((n): [number, 2] => [n, 2]),
      [crc32(data), 4],
      [data.length, 4],
      [data.length, 4],
      [name.length, 2],
      [0, 2],
    );
    directory.push(
      header([0x02014b50, 4], [20, 2]),
      about,
      header([0, 2], [0, 2], [0, 2], [0, 4], [sizeOf(body), 4]),
      name,
    );
    body.push(header([0x04034b50, 4]), about, name, data);
  }
  const count = files.length;
  const end = header(
    [0x06054b50, 4],
    [0, 2],
    [0, 2],
    [count, 2],
    [count, 2],
    [sizeOf(directory), 4],
    [sizeOf(body), 4],
    [0, 2],
  );
  return [...body, ...directory, end];
}

/** The sheet as a file Excel opens. */
export function sheetFile(sheet: Sheet): Blob {
  const types = [
    ['workbook', 'sheet.main'],
    ['worksheets/sheet1', 'worksheet'],
    ['styles', 'styles'],
  ].map(([part, type]) => `<Override PartName="/xl/${part}.xml" ContentType="${TYPE}.${type}+xml"/>`);
  const parts = zip([
    [
      '[Content_Types].xml',
      `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.join('')}</Types>`,
    ],
    ['_rels/.rels', relationships([['officeDocument', 'xl/workbook.xml']])],
    [
      'xl/workbook.xml',
      `${XML}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><bookViews><workbookView/></bookViews><sheets><sheet name="${escape(sheet.name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      relationships([
        ['worksheet', 'worksheets/sheet1.xml'],
        ['styles', 'styles.xml'],
      ]),
    ],
    ['xl/styles.xml', STYLES],
    ['xl/worksheets/sheet1.xml', sheetXml(sheet)],
  ]);
  return new Blob(parts, { type: `${TYPE}.sheet` });
}

/** Saves the sheet to the reader's downloads. */
export function downloadSheet(fileName: string, sheet: Sheet): void {
  const url = URL.createObjectURL(sheetFile(sheet));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
