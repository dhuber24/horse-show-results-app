/**
 * The Excel file an organization's list is saved as.
 *
 * @jest-environment node
 */
import { crc32 } from 'node:zlib';
import { describe, expect, it } from '@jest/globals';

import { sheetFile, type Sheet } from './xlsx';

/** Each file in the zip by its path, read through its directory as Excel reads
 *  it, with the checksum worked out by Node rather than by the code under test. */
async function unzip(sheet: Sheet): Promise<Record<string, string>> {
  const zip = Buffer.from(await sheetFile(sheet).arrayBuffer());
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const files: Record<string, string> = {};
  let at = zip.readUInt32LE(end + 16);
  expect(at + zip.readUInt32LE(end + 12)).toBe(end);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const [size, nameLength, start] = [zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
    const path = zip.toString('utf8', at + 46, at + 46 + nameLength);
    // The file's own header says what the directory's does.
    expect(zip.readUInt32LE(start)).toBe(0x04034b50);
    expect(zip.subarray(start + 4, start + 30)).toEqual(zip.subarray(at + 6, at + 32));
    const data = zip.subarray(start + 30 + nameLength, start + 30 + nameLength + size);
    expect(zip.readUInt32LE(at + 16)).toBe(crc32(data));
    files[path] = data.toString('utf8');
    at += 46 + nameLength;
  }
  return files;
}

const sheetOf = async (sheet: Omit<Sheet, 'name'>) =>
  (await unzip({ name: 'Classes', ...sheet }))['xl/worksheets/sheet1.xml'];

describe('sheetFile', () => {
  it('is a zip of the files Excel looks for', async () => {
    const files = await unzip({ name: 'Classes', headings: ['Class'], rows: [['Trail Open']] });
    expect(Object.keys(files)).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    expect(files['xl/workbook.xml']).toContain('<sheet name="Classes" sheetId="1" r:id="rId1"/>');
  });

  it('keeps as text a code Excel would make a date or a number, and a number as a number', async () => {
    const xml = await sheetOf({
      headings: ['Code', 'From'],
      rows: [
        ['APR1', 11],
        ['00100', null],
      ],
    });
    const text = (at: string, value: string) => `<c r="${at}" s="1" t="inlineStr"><is><t>${value}</t></is></c>`;
    expect(xml).toContain(`<row r="2">${text('A2', 'APR1')}<c r="B2"><v>11</v></c></row>`);
    // A blank is no cell at all.
    expect(xml).toContain(`<row r="3">${text('A3', '00100')}</row>`);
  });

  it('writes a name with any characters in it', async () => {
    const xml = await sheetOf({ headings: ['Class'], rows: [['Youth 13 & Under <"Añejo">\u0002']] });
    expect(xml).toContain('>Youth 13 &amp; Under &lt;&quot;Añejo&quot;&gt;</t>');
  });

  it('makes each column as wide as its longest cell, up to a limit', async () => {
    const xml = await sheetOf({ headings: ['Association', 'Class'], rows: [['APHA', 'x'.repeat(200)]] });
    expect(xml).toContain('<col min="1" max="1" width="13" customWidth="1"/>');
    expect(xml).toContain('<col min="2" max="2" width="60" customWidth="1"/>');
  });
});
