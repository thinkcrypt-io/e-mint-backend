// Makes excel.xlsx (with exceljs, so the reader is checked against a file another library wrote) and excel.xls
// (Excel 97–2003, written by SheetJS from the same workbook). Run: node test/fixtures/doc-extraction/make-excel.mjs
import ExcelJS from 'exceljs';
import * as XLSX from 'xlsx';
import fs from 'fs';

const dir = new URL('.', import.meta.url).pathname;
const wb = new ExcelJS.Workbook();
wb.creator = 'Green Leaf';
wb.title = 'Green Leaf prices';
wb.created = new Date('2026-12-01T00:00:00Z');

// Sheet 1: a title, a price table (merged category cells, formulas, dates, number formats, a link), then a second table.
const p = wb.addWorksheet('Price list');
p.getCell('A1').value = 'Green Leaf Restaurant – Price list 2026';
p.mergeCells('A1:D1');
p.addRow([]);
p.addRow(['Item', 'Category', 'Price', 'On the menu since']);
p.addRow(['Chicken biryani', 'Rice', 350, new Date(Date.UTC(2024, 0, 15))]);
p.addRow(['Beef tehari', 'Rice', 320, new Date(Date.UTC(2024, 2, 1))]);
p.addRow(['Borhani', 'Drinks', 80, new Date(Date.UTC(2025, 5, 10))]);
p.addRow(['Mango lassi', null, 120, new Date(Date.UTC(2025, 5, 10))]);
p.mergeCells('B6:B7'); // "Drinks" covers two rows
p.addRow(['Family platter', 'Platters', 1200, new Date(Date.UTC(2026, 10, 1))]);
p.getCell('C8').numFmt = '#,##0';
for (let r = 4; r <= 8; r++) p.getCell(`D${r}`).numFmt = 'dd/mm/yyyy';
p.addRow(['Average price', null, { formula: 'AVERAGE(C4:C8)', result: 414 }, null]);
p.addRow(['Price with VAT', null, { formula: 'C4*1.05' }, null]); // a formula never calculated: no saved value
p.addRow([]);
p.addRow(['Delivery charges']);
p.addRow(['Area', 'Charge', 'Time']);
p.addRow(['Inside Dhaka', 60, 'Same day']);
p.addRow(['Outside Dhaka', 150, '3 to 5 days']);
p.addRow(['Map', { text: 'Delivery map', hyperlink: 'https://greenleaf.com.bd/delivery' }, '']);

// Sheet 2: label/value pairs.
const c = wb.addWorksheet('Contacts');
c.addRow(['Manager:', 'Rafiq Hasan']);
c.addRow(['Phone:', '01712-345678']);
c.addRow(['Email:', 'hello@greenleaf.com.bd']);

// Sheet 3: hidden (skipped, with a warning). Sheet 4: empty (skipped).
const h = wb.addWorksheet('Cost notes', { state: 'hidden' });
h.addRow(['Supplier', 'Cost']);
h.addRow(['Rice', 'secret cost']);
wb.addWorksheet('Sheet4');

await wb.xlsx.writeFile(dir + 'excel.xlsx');

// The .xls: SheetJS reads the exceljs file and writes it as BIFF8.
const sj = XLSX.read(fs.readFileSync(dir + 'excel.xlsx'), { cellDates: true, cellNF: true });
fs.writeFileSync(dir + 'excel.xls', XLSX.write(sj, { bookType: 'xls', type: 'buffer' }));
console.log('wrote excel.xlsx', fs.statSync(dir + 'excel.xlsx').size, 'excel.xls', fs.statSync(dir + 'excel.xls').size);
