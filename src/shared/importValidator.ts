import {
  buildMatchingKeys,
  isValidGstin,
  normaliseInvoiceNumber,
  normaliseReturnPeriod,
  parseInvoiceDate,
  toPaise,
} from './gstRules';
import { DEFAULT_NORMALISATION_RULES, NormalisationRules } from './types';

export interface ValidatedBooksRow {
  rowNumber: number;
  own_gstin: string;
  return_period: string;
  period_sort: string;
  vendor_name: string;
  vendor_gstin: string;
  invoice_no: string;
  invoice_date: string;
  taxable_paise: number;
  igst_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  cess_paise: number;
  total_tax_paise: number;
  invoice_value_paise: number;
  normalised_invoice_no: string;
  key1: string;
  key2: string;
  key3: string;
  is_duplicate: boolean;
  warnings: string[];
}

export interface ValidatedGstr2bRow {
  rowNumber: number;
  own_gstin: string;
  return_period: string;
  period_sort: string;
  supplier_name: string;
  supplier_gstin: string;
  invoice_no: string;
  invoice_date: string;
  taxable_paise: number;
  igst_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  cess_paise: number;
  total_tax_paise: number;
  invoice_value_paise: number;
  itc_availability: 'Yes' | 'No';
  itc_reason: string;
  normalised_invoice_no: string;
  key1: string;
  key2: string;
  key3: string;
  is_duplicate: boolean;
  warnings: string[];
}

export interface ImportRowError {
  rowNumber: number;
  raw: Record<string, unknown>;
  errors: string[];
}

export interface ImportPreviewSummary<T> {
  totalRows: number;
  validCount: number;
  invalidCount: number;
  duplicateCount: number;
  attentionCount: number;
  validRows: T[];
  invalidRows: ImportRowError[];
  duplicateRows: Array<{ rowNumber: number; key1: string; invoice_no: string; gstin: string; source: 'file' | 'database' }>;
}

function getField(row: Record<string, unknown>, mapping: Record<string, string>, key: string): unknown {
  const col = mapping[key];
  if (!col) return undefined;
  return row[col];
}

export function validateBooksImportRows(
  rawRows: Record<string, unknown>[],
  mapping: Record<string, string>,
  existingKey1Set: Set<string>,
  rules: NormalisationRules = DEFAULT_NORMALISATION_RULES,
  fallbackOwnGstin = ''
): ImportPreviewSummary<ValidatedBooksRow> {
  const validRows: ValidatedBooksRow[] = [];
  const invalidRows: ImportRowError[] = [];
  const duplicateRows: ImportPreviewSummary<ValidatedBooksRow>['duplicateRows'] = [];
  const seenInFile = new Set<string>();
  let attentionCount = 0;

  rawRows.forEach((raw, idx) => {
    const rowNumber = idx + 2; // 1-based header + 1
    const errors: string[] = [];
    const warnings: string[] = [];

    const rawOwnGstin = String(getField(raw, mapping, 'own_gstin') ?? fallbackOwnGstin ?? '').trim().toUpperCase();
    const rawPeriod = getField(raw, mapping, 'return_period');
    const vendorName = String(getField(raw, mapping, 'vendor_name') ?? '').trim();
    const vendorGstin = String(getField(raw, mapping, 'vendor_gstin') ?? '').trim().toUpperCase();
    const invoiceNo = String(getField(raw, mapping, 'invoice_no') ?? '').trim();
    const rawDate = getField(raw, mapping, 'invoice_date');

    if (!rawOwnGstin) errors.push('Blank Own GSTIN');
    else if (!isValidGstin(rawOwnGstin)) errors.push(`Invalid Own GSTIN format: ${rawOwnGstin}`);

    if (!vendorName) errors.push('Missing Vendor / Supplier Name');

    if (!vendorGstin) errors.push('Blank Vendor GSTIN');
    else if (!isValidGstin(vendorGstin)) errors.push(`Invalid Vendor GSTIN format: ${vendorGstin}`);

    if (!invoiceNo) errors.push('Missing Invoice Number');

    const parsedDate = parseInvoiceDate(rawDate);
    if (!parsedDate) errors.push(`Invalid Invoice Date: "${String(rawDate ?? '')}"`);

    const taxablePaise = toPaise(getField(raw, mapping, 'taxable_value'));
    const igstPaise = toPaise(getField(raw, mapping, 'igst') ?? 0);
    const cgstPaise = toPaise(getField(raw, mapping, 'cgst') ?? 0);
    const sgstPaise = toPaise(getField(raw, mapping, 'sgst') ?? 0);
    const cessPaise = toPaise(getField(raw, mapping, 'cess') ?? 0);

    if (taxablePaise === null) errors.push('Invalid numerical Taxable Value');
    else if (taxablePaise < 0) errors.push('Negative Taxable Value is not valid for B2B purchase invoice');

    if (igstPaise === null || igstPaise < 0) errors.push('Negative or invalid IGST value');
    if (cgstPaise === null || cgstPaise < 0) errors.push('Negative or invalid CGST value');
    if (sgstPaise === null || sgstPaise < 0) errors.push('Negative or invalid SGST value');
    if (cessPaise === null || cessPaise < 0) errors.push('Negative or invalid Cess value');

    const periodInfo = normaliseReturnPeriod(rawPeriod, parsedDate);
    if (!String(rawPeriod ?? '').trim() && !parsedDate) {
      errors.push('Blank Return Period (Month)');
    }

    if (errors.length > 0) {
      invalidRows.push({ rowNumber, raw, errors });
      return;
    }

    const totalTaxPaise = (igstPaise || 0) + (cgstPaise || 0) + (sgstPaise || 0) + (cessPaise || 0);
    const invoiceValuePaise = (taxablePaise || 0) + totalTaxPaise;
    const normInv = normaliseInvoiceNumber(invoiceNo, rules);
    if (!normInv) {
      invalidRows.push({ rowNumber, raw, errors: ['Invoice Number normalises to empty string'] });
      return;
    }

    const keys = buildMatchingKeys(vendorGstin, normInv, parsedDate!, taxablePaise!);
    const scopedKey = `${rawOwnGstin}|${keys.key1}`;
    let isDuplicate = false;

    if (seenInFile.has(scopedKey)) {
      isDuplicate = true;
      warnings.push('Duplicate Vendor GSTIN + Invoice Number within uploaded file');
      duplicateRows.push({ rowNumber, key1: keys.key1, invoice_no: invoiceNo, gstin: vendorGstin, source: 'file' });
    } else if (existingKey1Set.has(scopedKey)) {
      isDuplicate = true;
      warnings.push('Invoice already exists in Books database for this Own GSTIN');
      duplicateRows.push({ rowNumber, key1: keys.key1, invoice_no: invoiceNo, gstin: vendorGstin, source: 'database' });
    }
    seenInFile.add(scopedKey);

    if (totalTaxPaise === 0) {
      warnings.push('Zero total tax amount');
    }
    if (warnings.length > 0) attentionCount += 1;

    validRows.push({
      rowNumber,
      own_gstin: rawOwnGstin,
      return_period: periodInfo.label,
      period_sort: periodInfo.sortKey,
      vendor_name: vendorName,
      vendor_gstin: vendorGstin,
      invoice_no: invoiceNo,
      invoice_date: parsedDate!,
      taxable_paise: taxablePaise!,
      igst_paise: igstPaise || 0,
      cgst_paise: cgstPaise || 0,
      sgst_paise: sgstPaise || 0,
      cess_paise: cessPaise || 0,
      total_tax_paise: totalTaxPaise,
      invoice_value_paise: invoiceValuePaise,
      normalised_invoice_no: normInv,
      key1: keys.key1,
      key2: keys.key2,
      key3: keys.key3,
      is_duplicate: isDuplicate,
      warnings,
    });
  });

  return {
    totalRows: rawRows.length,
    validCount: validRows.length,
    invalidCount: invalidRows.length,
    duplicateCount: duplicateRows.length,
    attentionCount: attentionCount + invalidRows.length,
    validRows,
    invalidRows,
    duplicateRows,
  };
}

export function validateGstr2bImportRows(
  rawRows: Record<string, unknown>[],
  mapping: Record<string, string>,
  existingKey1Set: Set<string>,
  rules: NormalisationRules = DEFAULT_NORMALISATION_RULES,
  fallbackOwnGstin = ''
): ImportPreviewSummary<ValidatedGstr2bRow> {
  const validRows: ValidatedGstr2bRow[] = [];
  const invalidRows: ImportRowError[] = [];
  const duplicateRows: ImportPreviewSummary<ValidatedGstr2bRow>['duplicateRows'] = [];
  const seenInFile = new Set<string>();
  let attentionCount = 0;

  rawRows.forEach((raw, idx) => {
    const rowNumber = idx + 2;
    const errors: string[] = [];
    const warnings: string[] = [];

    const rawOwnGstin = String(getField(raw, mapping, 'own_gstin') ?? fallbackOwnGstin ?? '').trim().toUpperCase();
    const rawPeriod = getField(raw, mapping, 'return_period');
    const supplierName = String(getField(raw, mapping, 'supplier_name') ?? '').trim();
    const supplierGstin = String(getField(raw, mapping, 'supplier_gstin') ?? '').trim().toUpperCase();
    const invoiceNo = String(getField(raw, mapping, 'invoice_no') ?? '').trim();
    const rawDate = getField(raw, mapping, 'invoice_date');
    const rawItcAvail = String(getField(raw, mapping, 'itc_availability') ?? 'Yes').trim().toLowerCase();
    const itcReason = String(getField(raw, mapping, 'itc_reason') ?? '').trim();

    if (!rawOwnGstin) errors.push('Blank Own / Recipient GSTIN');
    else if (!isValidGstin(rawOwnGstin)) errors.push(`Invalid Recipient GSTIN format: ${rawOwnGstin}`);

    if (!supplierName) errors.push('Missing Supplier Name');

    if (!supplierGstin) errors.push('Blank Supplier GSTIN');
    else if (!isValidGstin(supplierGstin)) errors.push(`Invalid Supplier GSTIN format: ${supplierGstin}`);

    if (!invoiceNo) errors.push('Missing Invoice Number');

    const parsedDate = parseInvoiceDate(rawDate);
    if (!parsedDate) errors.push(`Invalid Invoice Date: "${String(rawDate ?? '')}"`);

    const taxablePaise = toPaise(getField(raw, mapping, 'taxable_value'));
    const igstPaise = toPaise(getField(raw, mapping, 'igst') ?? 0);
    const cgstPaise = toPaise(getField(raw, mapping, 'cgst') ?? 0);
    const sgstPaise = toPaise(getField(raw, mapping, 'sgst') ?? 0);
    const cessPaise = toPaise(getField(raw, mapping, 'cess') ?? 0);

    if (taxablePaise === null) errors.push('Invalid numerical Taxable Value');
    else if (taxablePaise < 0) errors.push('Negative Taxable Value');

    if (igstPaise === null || igstPaise < 0) errors.push('Negative or invalid IGST value');
    if (cgstPaise === null || cgstPaise < 0) errors.push('Negative or invalid CGST value');
    if (sgstPaise === null || sgstPaise < 0) errors.push('Negative or invalid SGST value');
    if (cessPaise === null || cessPaise < 0) errors.push('Negative or invalid Cess value');

    const periodInfo = normaliseReturnPeriod(rawPeriod, parsedDate);
    if (!String(rawPeriod ?? '').trim() && !parsedDate) {
      errors.push('Blank Return Period (Month)');
    }

    if (errors.length > 0) {
      invalidRows.push({ rowNumber, raw, errors });
      return;
    }

    const itcAvailability: 'Yes' | 'No' =
      rawItcAvail === 'no' || rawItcAvail === 'n' || rawItcAvail === 'false' || rawItcAvail === 'ineligible'
        ? 'No'
        : 'Yes';

    const totalTaxPaise = (igstPaise || 0) + (cgstPaise || 0) + (sgstPaise || 0) + (cessPaise || 0);
    const invoiceValuePaise = (taxablePaise || 0) + totalTaxPaise;
    const normInv = normaliseInvoiceNumber(invoiceNo, rules);
    if (!normInv) {
      invalidRows.push({ rowNumber, raw, errors: ['Invoice Number normalises to empty string'] });
      return;
    }

    const keys = buildMatchingKeys(supplierGstin, normInv, parsedDate!, taxablePaise!);
    const scopedKey = `${rawOwnGstin}|${keys.key1}`;
    let isDuplicate = false;

    if (seenInFile.has(scopedKey)) {
      isDuplicate = true;
      warnings.push('Duplicate Supplier GSTIN + Invoice Number within uploaded file');
      duplicateRows.push({ rowNumber, key1: keys.key1, invoice_no: invoiceNo, gstin: supplierGstin, source: 'file' });
    } else if (existingKey1Set.has(scopedKey)) {
      isDuplicate = true;
      warnings.push('Invoice already exists in GSTR-2B database for this Own GSTIN');
      duplicateRows.push({ rowNumber, key1: keys.key1, invoice_no: invoiceNo, gstin: supplierGstin, source: 'database' });
    }
    seenInFile.add(scopedKey);

    if (itcAvailability === 'No') {
      warnings.push(`ITC Unavailable${itcReason ? `: ${itcReason}` : ''}`);
    }
    if (warnings.length > 0) attentionCount += 1;

    validRows.push({
      rowNumber,
      own_gstin: rawOwnGstin,
      return_period: periodInfo.label,
      period_sort: periodInfo.sortKey,
      supplier_name: supplierName,
      supplier_gstin: supplierGstin,
      invoice_no: invoiceNo,
      invoice_date: parsedDate!,
      taxable_paise: taxablePaise!,
      igst_paise: igstPaise || 0,
      cgst_paise: cgstPaise || 0,
      sgst_paise: sgstPaise || 0,
      cess_paise: cessPaise || 0,
      total_tax_paise: totalTaxPaise,
      invoice_value_paise: invoiceValuePaise,
      itc_availability: itcAvailability,
      itc_reason: itcReason,
      normalised_invoice_no: normInv,
      key1: keys.key1,
      key2: keys.key2,
      key3: keys.key3,
      is_duplicate: isDuplicate,
      warnings,
    });
  });

  return {
    totalRows: rawRows.length,
    validCount: validRows.length,
    invalidCount: invalidRows.length,
    duplicateCount: duplicateRows.length,
    attentionCount: attentionCount + invalidRows.length,
    validRows,
    invalidRows,
    duplicateRows,
  };
}
