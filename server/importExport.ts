import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { formatDisplayDate, formatINR, formatNumberINR } from '../src/shared/gstRules';

export interface ParsedSpreadsheet {
  headers: string[];
  rows: Record<string, unknown>[];
  sheetName: string;
}

export function parseUploadedSpreadsheet(buffer: Buffer): ParsedSpreadsheet {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    return { headers: [], rows: [], sheetName: '' };
  }
  const sheet = workbook.Sheets[sheetName];
  const rawMatrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  if (rawMatrix.length === 0) {
    return { headers: [], rows: [], sheetName };
  }

  // Find first non-empty row as header
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(rawMatrix.length, 10); i++) {
    const row = rawMatrix[i] as unknown[];
    const nonEmpty = row.filter((c) => String(c ?? '').trim() !== '').length;
    if (nonEmpty >= 3) {
      headerRowIdx = i;
      break;
    }
  }

  const headerCells = (rawMatrix[headerRowIdx] as unknown[]).map((h, idx) => {
    const val = String(h ?? '').trim();
    return val || `Column_${idx + 1}`;
  });

  const rows: Record<string, unknown>[] = [];
  for (let r = headerRowIdx + 1; r < rawMatrix.length; r++) {
    const cells = rawMatrix[r] as unknown[];
    if (!cells || cells.every((c) => String(c ?? '').trim() === '')) continue;
    const obj: Record<string, unknown> = {};
    headerCells.forEach((h, cIdx) => {
      obj[h] = cells[cIdx] ?? '';
    });
    rows.push(obj);
  }

  return { headers: headerCells, rows, sheetName };
}

export interface ReportMetadata {
  reportTitle: string;
  companyName: string;
  financialYear: string;
  gstinFilter: string;
  periodFilter: string;
  filterSummary: string;
  generatedAt: string;
}

export interface ReportColumn {
  key: string;
  header: string;
  width?: number;
  type?: 'text' | 'currency' | 'integer' | 'date';
}

export async function generateExcelReport(
  meta: ReportMetadata,
  columns: ReportColumn[],
  rows: Record<string, unknown>[],
  totalsRow?: Record<string, unknown>
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'GST Recon Pro';
  wb.created = new Date();
  const ws = wb.addWorksheet('Report', { views: [{ state: 'frozen', ySplit: 6 }] });

  // Title & Metadata Header Block
  ws.mergeCells(1, 1, 1, Math.max(columns.length, 4));
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `${meta.companyName} — ${meta.reportTitle}`;
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 28;

  ws.getCell(2, 1).value = `Financial Year: ${meta.financialYear} | GSTIN: ${meta.gstinFilter || 'All GSTINs'} | Return Period: ${meta.periodFilter || 'All Periods'}`;
  ws.getCell(2, 1).font = { size: 10, bold: true, color: { argb: 'FF1E293B' } };
  ws.getCell(3, 1).value = `Filter Criteria: ${meta.filterSummary || 'None'} | Generated: ${meta.generatedAt}`;
  ws.getCell(3, 1).font = { size: 9, color: { argb: 'FF475569' } };
  ws.getRow(4).height = 8;

  // Table Headers at Row 6
  const headerRow = ws.getRow(6);
  headerRow.height = 24;
  columns.forEach((col, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = col.header;
    cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: col.type === 'currency' || col.type === 'integer' ? 'right' : 'left',
      wrapText: true,
    };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
    ws.getColumn(idx + 1).width = col.width || 18;
  });

  rows.forEach((r, rIdx) => {
    const row = ws.getRow(7 + rIdx);
    columns.forEach((col, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      const raw = r[col.key];
      if (col.type === 'currency') {
        cell.value = typeof raw === 'number' ? raw / 100 : Number(raw || 0);
        cell.numFmt = '₹#,##0.00';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      } else if (col.type === 'integer') {
        cell.value = Number(raw || 0);
        cell.numFmt = '#,##0';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      } else if (col.type === 'date') {
        cell.value = formatDisplayDate(String(raw || ''));
        cell.alignment = { horizontal: 'left', vertical: 'middle' };
      } else {
        cell.value = raw !== null && raw !== undefined ? String(raw) : '';
        cell.alignment = { horizontal: 'left', vertical: 'middle' };
      }
      cell.font = { size: 9.5, color: { argb: 'FF0F172A' } };
      if (rIdx % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      cell.border = {
        bottom: { style: 'hair', color: { argb: 'FFE2E8F0' } },
        left: { style: 'hair', color: { argb: 'FFE2E8F0' } },
        right: { style: 'hair', color: { argb: 'FFE2E8F0' } },
      };
    });
  });

  if (totalsRow) {
    const tRow = ws.getRow(7 + rows.length);
    tRow.height = 22;
    columns.forEach((col, cIdx) => {
      const cell = tRow.getCell(cIdx + 1);
      const raw = totalsRow[col.key];
      if (col.type === 'currency' && raw !== undefined) {
        cell.value = typeof raw === 'number' ? raw / 100 : Number(raw || 0);
        cell.numFmt = '₹#,##0.00';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      } else if (col.type === 'integer' && raw !== undefined) {
        cell.value = Number(raw || 0);
        cell.numFmt = '#,##0';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      } else {
        cell.value = raw !== undefined ? String(raw) : cIdx === 0 ? 'TOTAL' : '';
      }
      cell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF64748B' } },
        bottom: { style: 'double', color: { argb: 'FF0F172A' } },
      };
    });
  }

  const arr = await wb.xlsx.writeBuffer();
  return Buffer.from(arr);
}

export function generateCsvReport(
  meta: ReportMetadata,
  columns: ReportColumn[],
  rows: Record<string, unknown>[],
  totalsRow?: Record<string, unknown>
): Buffer {
  const escapeCsv = (val: unknown): string => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const lines: string[] = [];
  lines.push(escapeCsv(`${meta.companyName} - ${meta.reportTitle}`));
  lines.push(escapeCsv(`FY: ${meta.financialYear} | GSTIN: ${meta.gstinFilter || 'All'} | Period: ${meta.periodFilter || 'All'} | Filters: ${meta.filterSummary || 'None'} | Generated: ${meta.generatedAt}`));
  lines.push('');
  lines.push(columns.map((c) => escapeCsv(c.header)).join(','));

  for (const r of rows) {
    const line = columns
      .map((col) => {
        const raw = r[col.key];
        if (col.type === 'currency') {
          return escapeCsv(((Number(raw || 0)) / 100).toFixed(2));
        }
        if (col.type === 'date') {
          return escapeCsv(formatDisplayDate(String(raw || '')));
        }
        return escapeCsv(raw);
      })
      .join(',');
    lines.push(line);
  }

  if (totalsRow) {
    const line = columns
      .map((col, idx) => {
        const raw = totalsRow[col.key];
        if (col.type === 'currency' && raw !== undefined) {
          return escapeCsv(((Number(raw || 0)) / 100).toFixed(2));
        }
        if (raw !== undefined) return escapeCsv(raw);
        return idx === 0 ? 'TOTAL' : '';
      })
      .join(',');
    lines.push(line);
  }

  return Buffer.from('\uFEFF' + lines.join('\n'), 'utf8');
}

export async function generatePdfReport(
  meta: ReportMetadata,
  columns: ReportColumn[],
  rows: Record<string, unknown>[],
  totalsRow?: Record<string, unknown>
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 28,
      bufferPages: true,
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 56;
    const drawHeader = () => {
      doc.rect(28, 24, pageWidth, 42).fill('#1E3A8A');
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(12).text(`${meta.companyName} — ${meta.reportTitle}`, 38, 32, {
        width: pageWidth - 20,
      });
      doc.font('Helvetica').fontSize(8).text(
        `FY: ${meta.financialYear}   |   GSTIN: ${meta.gstinFilter || 'All GSTINs'}   |   Period: ${meta.periodFilter || 'All Periods'}   |   Generated: ${meta.generatedAt}`,
        38,
        49,
        { width: pageWidth - 20 }
      );
      doc.fillColor('#334155').fontSize(7.5).text(`Active Filters: ${meta.filterSummary || 'None'}`, 28, 72);
    };

    // Scale column widths to fit landscape page
    const visibleCols = columns.slice(0, 10);
    const totalRequestedW = visibleCols.reduce((acc, c) => acc + (c.width || 16), 0);
    const colWidths = visibleCols.map((c) => ((c.width || 16) / totalRequestedW) * pageWidth);

    const drawTableHeader = (y: number) => {
      doc.rect(28, y, pageWidth, 20).fill('#0F172A');
      let x = 28;
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7);
      visibleCols.forEach((col, i) => {
        doc.text(col.header, x + 4, y + 6, {
          width: colWidths[i] - 8,
          align: col.type === 'currency' || col.type === 'integer' ? 'right' : 'left',
          lineBreak: false,
          ellipsis: true,
        });
        x += colWidths[i];
      });
      return y + 20;
    };

    drawHeader();
    let y = drawTableHeader(86);

    const rowHeight = 16;
    const maxY = doc.page.height - 44;

    rows.forEach((r, rIdx) => {
      if (y + rowHeight > maxY) {
        doc.addPage();
        drawHeader();
        y = drawTableHeader(86);
      }
      if (rIdx % 2 === 1) {
        doc.rect(28, y, pageWidth, rowHeight).fill('#F8FAFC');
      }
      let x = 28;
      doc.fillColor('#0F172A').font('Helvetica').fontSize(6.8);
      visibleCols.forEach((col, i) => {
        const raw = r[col.key];
        let valStr = '';
        if (col.type === 'currency') {
          valStr = `Rs. ${formatNumberINR(Number(raw || 0), 'indian')}`;
        } else if (col.type === 'integer') {
          valStr = String(Number(raw || 0));
        } else if (col.type === 'date') {
          valStr = formatDisplayDate(String(raw || ''));
        } else {
          valStr = raw !== null && raw !== undefined ? String(raw) : '';
        }
        doc.text(valStr, x + 4, y + 4, {
          width: colWidths[i] - 8,
          align: col.type === 'currency' || col.type === 'integer' ? 'right' : 'left',
          lineBreak: false,
          ellipsis: true,
        });
        x += colWidths[i];
      });
      doc.moveTo(28, y + rowHeight).lineTo(28 + pageWidth, y + rowHeight).strokeColor('#E2E8F0').lineWidth(0.4).stroke();
      y += rowHeight;
    });

    if (totalsRow) {
      if (y + 20 > maxY) {
        doc.addPage();
        drawHeader();
        y = drawTableHeader(86);
      }
      doc.rect(28, y, pageWidth, 18).fill('#E2E8F0');
      let x = 28;
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(7);
      visibleCols.forEach((col, i) => {
        const raw = totalsRow[col.key];
        let valStr = '';
        if (col.type === 'currency' && raw !== undefined) {
          valStr = `Rs. ${formatNumberINR(Number(raw || 0), 'indian')}`;
        } else if (col.type === 'integer' && raw !== undefined) {
          valStr = String(Number(raw || 0));
        } else {
          valStr = raw !== undefined ? String(raw) : i === 0 ? 'TOTAL' : '';
        }
        doc.text(valStr, x + 4, y + 5, {
          width: colWidths[i] - 8,
          align: col.type === 'currency' || col.type === 'integer' ? 'right' : 'left',
          lineBreak: false,
          ellipsis: true,
        });
        x += colWidths[i];
      });
    }

    // Add page numbers on all pages
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      doc.fillColor('#64748B').font('Helvetica').fontSize(7.5).text(
        `GST Recon Pro · Offline Statutory Reconciliation Report   |   Page ${i + 1} of ${range.count}`,
        28,
        doc.page.height - 24,
        { width: pageWidth, align: 'right' }
      );
    }

    doc.end();
  });
}

export function buildSampleWorkbookBuffer(type: 'books' | 'gstr2b'): Buffer {
  const wb = XLSX.utils.book_new();
  if (type === 'books') {
    const rows = [
      {
        'Own GSTIN': '27AABCM4821K1Z5',
        'Return Period': 'Aug-2026',
        'Vendor Name': 'Precision Fasteners Pvt Ltd',
        'Vendor GSTIN': '27AAACP8811K1Z2',
        'Invoice Number': 'PFPL/26-27/101',
        'Invoice Date': '05-08-2026',
        'Taxable Value': 125000,
        IGST: 0,
        CGST: 11250,
        SGST: 11250,
        Cess: 0,
      },
      {
        'Own GSTIN': '27AABCM4821K1Z5',
        'Return Period': 'Aug-2026',
        'Vendor Name': 'Omega Logistics Solutions',
        'Vendor GSTIN': '29AAACO2210D1Z8',
        'Invoice Number': 'OLS-2026-508',
        'Invoice Date': '14-08-2026',
        'Taxable Value': 85000,
        IGST: 15300,
        CGST: 0,
        SGST: 0,
        Cess: 0,
      },
    ];
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'Purchase_Register');
  } else {
    const rows = [
      {
        'Own GSTIN': '27AABCM4821K1Z5',
        'Return Period': 'Aug-2026',
        'Supplier Name': 'Precision Fasteners Pvt Ltd',
        'Supplier GSTIN': '27AAACP8811K1Z2',
        'Invoice Number': 'PFPL2627101',
        'Invoice Date': '05-08-2026',
        'Taxable Value': 125000,
        IGST: 0,
        CGST: 11250,
        SGST: 11250,
        Cess: 0,
        'ITC Availability': 'Yes',
        Reason: '',
      },
      {
        'Own GSTIN': '27AABCM4821K1Z5',
        'Return Period': 'Aug-2026',
        'Supplier Name': 'Alpha Industrial Tools',
        'Supplier GSTIN': '27AAACA9901M1Z4',
        'Invoice Number': 'AIT/26/884',
        'Invoice Date': '19-08-2026',
        'Taxable Value': 64000,
        IGST: 0,
        CGST: 5760,
        SGST: 5760,
        Cess: 0,
        'ITC Availability': 'Yes',
        Reason: '',
      },
    ];
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, 'GSTR2B_B2B');
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function buildErrorReportBuffer(
  invalidRows: Array<{ rowNumber: number; raw: Record<string, unknown>; errors: string[] }>
): Buffer {
  const wb = XLSX.utils.book_new();
  const formatted = invalidRows.map((r) => ({
    'Source Row #': r.rowNumber,
    'Validation Errors': r.errors.join(' | '),
    ...r.raw,
  }));
  const ws = XLSX.utils.json_to_sheet(formatted);
  XLSX.utils.book_append_sheet(wb, ws, 'Import_Errors');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export { formatINR };
