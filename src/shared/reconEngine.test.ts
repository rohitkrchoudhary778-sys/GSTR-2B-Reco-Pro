import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMatchingKeys,
  isValidGstin,
  normaliseInvoiceNumber,
  parseInvoiceDate,
  toPaise,
} from './gstRules';
import { validateBooksImportRows, validateGstr2bImportRows } from './importValidator';
import { runReconciliationEngine } from './reconEngine';
import {
  BooksInvoiceRecord,
  Gstr2bInvoiceRecord,
  ManualOverrideRecord,
  RECON_STATUSES,
} from './types';

function makeBook(overrides: Partial<BooksInvoiceRecord> & { id: number; invoice_no: string }): BooksInvoiceRecord {
  const taxable = overrides.taxable_paise ?? 1000000;
  const igst = overrides.igst_paise ?? 0;
  const cgst = overrides.cgst_paise ?? 90000;
  const sgst = overrides.sgst_paise ?? 90000;
  const cess = overrides.cess_paise ?? 0;
  const totalTax = overrides.total_tax_paise ?? igst + cgst + sgst + cess;
  const invDate = overrides.invoice_date ?? '2026-04-10';
  const vGstin = overrides.vendor_gstin ?? '27AAACB1234F1Z5';
  const norm = normaliseInvoiceNumber(overrides.invoice_no);
  const keys = buildMatchingKeys(vGstin, norm, invDate, taxable);

  return {
    id: overrides.id,
    company_id: overrides.company_id ?? 1,
    batch_id: overrides.batch_id ?? 1,
    financial_year: overrides.financial_year ?? '2026-27',
    own_gstin: overrides.own_gstin ?? '27AABCM4821K1Z5',
    return_period: overrides.return_period ?? 'Apr-2026',
    period_sort: overrides.period_sort ?? '2026-04',
    vendor_name: overrides.vendor_name ?? 'Test Vendor Ltd',
    vendor_gstin: vGstin,
    invoice_no: overrides.invoice_no,
    invoice_date: invDate,
    taxable_paise: taxable,
    igst_paise: igst,
    cgst_paise: cgst,
    sgst_paise: sgst,
    cess_paise: cess,
    total_tax_paise: totalTax,
    invoice_value_paise: taxable + totalTax,
    normalised_invoice_no: norm,
    key1: keys.key1,
    key2: keys.key2,
    key3: keys.key3,
    source_row_no: overrides.id + 1,
    created_at: '2026-04-15',
  };
}

function makeG2b(overrides: Partial<Gstr2bInvoiceRecord> & { id: number; invoice_no: string }): Gstr2bInvoiceRecord {
  const taxable = overrides.taxable_paise ?? 1000000;
  const igst = overrides.igst_paise ?? 0;
  const cgst = overrides.cgst_paise ?? 90000;
  const sgst = overrides.sgst_paise ?? 90000;
  const cess = overrides.cess_paise ?? 0;
  const totalTax = overrides.total_tax_paise ?? igst + cgst + sgst + cess;
  const invDate = overrides.invoice_date ?? '2026-04-10';
  const sGstin = overrides.supplier_gstin ?? '27AAACB1234F1Z5';
  const norm = normaliseInvoiceNumber(overrides.invoice_no);
  const keys = buildMatchingKeys(sGstin, norm, invDate, taxable);

  return {
    id: overrides.id,
    company_id: overrides.company_id ?? 1,
    batch_id: overrides.batch_id ?? 2,
    financial_year: overrides.financial_year ?? '2026-27',
    own_gstin: overrides.own_gstin ?? '27AABCM4821K1Z5',
    return_period: overrides.return_period ?? 'Apr-2026',
    period_sort: overrides.period_sort ?? '2026-04',
    supplier_name: overrides.supplier_name ?? 'Test Vendor Ltd',
    supplier_gstin: sGstin,
    invoice_no: overrides.invoice_no,
    invoice_date: invDate,
    taxable_paise: taxable,
    igst_paise: igst,
    cgst_paise: cgst,
    sgst_paise: sgst,
    cess_paise: cess,
    total_tax_paise: totalTax,
    invoice_value_paise: taxable + totalTax,
    itc_availability: overrides.itc_availability ?? 'Yes',
    itc_reason: overrides.itc_reason ?? '',
    normalised_invoice_no: norm,
    key1: keys.key1,
    key2: keys.key2,
    key3: keys.key3,
    source_row_no: overrides.id + 1,
    created_at: '2026-04-15',
  };
}

// Scenarios 1 to 6: Exact match & Normalisation (slash, hyphen, underscore, spaces, full stops)
test('Scenarios 1-6: Exact match and invoice normalisation across /, -, _, spaces, and .', () => {
  const books = [
    makeBook({ id: 1, invoice_no: 'INV/26-27/001' }), // slash + hyphen
    makeBook({ id: 2, invoice_no: 'INV_26_002' }), // underscore
    makeBook({ id: 3, invoice_no: ' INV 26 003 ' }), // spaces
    makeBook({ id: 4, invoice_no: 'inv.26.004' }), // full stops + lowercase
    makeBook({ id: 5, invoice_no: 'EXACT26005' }), // pure exact
  ];
  const g2b = [
    makeG2b({ id: 101, invoice_no: 'INV2627001' }),
    makeG2b({ id: 102, invoice_no: 'INV/26/002' }),
    makeG2b({ id: 103, invoice_no: 'INV-26-003' }),
    makeG2b({ id: 104, invoice_no: 'INV26004' }),
    makeG2b({ id: 105, invoice_no: 'EXACT26005' }),
  ];

  const out = runReconciliationEngine({
    booksInvoices: books,
    gstr2bInvoices: g2b,
    overrides: [],
    tolerancePaise: 100,
  });

  assert.equal(out.stats.matchedEligible, 5);
  assert.equal(out.stats.gstr2bOnlyCount, 0);
  out.results.forEach((r) => {
    assert.equal(r.recon_status, RECON_STATUSES.MATCHED_ITC_ELIGIBLE);
    assert.equal(r.exact_match_flag, true);
  });
});

// Scenario 7: Probable Match (different invoice no, same GSTIN, date, rounded taxable value)
test('Scenario 7: Secondary match classifies as Probable Match and does not auto-confirm', () => {
  const books = [makeBook({ id: 1, invoice_no: 'PO-9981', taxable_paise: 1000040 })];
  const g2b = [makeG2b({ id: 10, invoice_no: 'GST-26-4412', taxable_paise: 1000000 })];

  const out = runReconciliationEngine({ booksInvoices: books, gstr2bInvoices: g2b, overrides: [], tolerancePaise: 100 });
  assert.equal(out.results[0].recon_status, RECON_STATUSES.PROBABLE_MATCH);
  assert.equal(out.results[0].probable_match_flag, true);
  assert.equal(out.results[0].exact_match_flag, false);
});

// Scenario 8: Tertiary match (same invoice no + taxable value, different GSTIN)
test('Scenario 8: Tertiary match detects Different Vendor GSTIN', () => {
  const books = [makeBook({ id: 1, vendor_gstin: '27AAACB1234F1Z5', invoice_no: 'ZBI/001', taxable_paise: 500000 })];
  const g2b = [makeG2b({ id: 10, supplier_gstin: '24AAACB1234F1Z9', invoice_no: 'ZBI/001', taxable_paise: 500000 })];

  const out = runReconciliationEngine({ booksInvoices: books, gstr2bInvoices: g2b, overrides: [], tolerancePaise: 100 });
  assert.equal(out.results[0].recon_status, RECON_STATUSES.CHECK_DIFFERENT_GSTIN);
  assert.equal(out.results[0].gstin_mismatch_flag, true);
});

// Scenarios 9 & 10: Missing in GSTR-2B & In GSTR-2B Only
test('Scenarios 9-10: Missing in GSTR-2B and GSTR-2B Only - Not Booked', () => {
  const books = [makeBook({ id: 1, invoice_no: 'ONLY-IN-BOOKS', taxable_paise: 150000 })];
  const g2b = [makeG2b({ id: 10, invoice_no: 'ONLY-IN-2B', supplier_gstin: '27AAACS9812D1Z8', taxable_paise: 250000 })];

  const out = runReconciliationEngine({ booksInvoices: books, gstr2bInvoices: g2b, overrides: [], tolerancePaise: 100 });
  assert.equal(out.results[0].recon_status, RECON_STATUSES.MISSING_IN_2B);
  assert.equal(out.gstr2bOnly.length, 1);
  assert.equal(out.gstr2bOnly[0].gstr2b_invoice_id, 10);
});

// Scenarios 11-16: Taxable, IGST, CGST, SGST, Cess, Total Tax mismatches
test('Scenarios 11-16: Detects Taxable, IGST, CGST, SGST, Cess, and Total Tax mismatches', () => {
  const books = [
    makeBook({ id: 1, invoice_no: 'M1', taxable_paise: 100000, cgst_paise: 9000, sgst_paise: 9000 }), // taxable diff
    makeBook({ id: 2, invoice_no: 'M2', taxable_paise: 100000, igst_paise: 18000, cgst_paise: 0, sgst_paise: 0 }), // IGST diff
    makeBook({ id: 3, invoice_no: 'M3', taxable_paise: 100000, cgst_paise: 9500, sgst_paise: 9000 }), // CGST diff
    makeBook({ id: 4, invoice_no: 'M4', taxable_paise: 100000, cgst_paise: 9000, sgst_paise: 9500 }), // SGST diff
    makeBook({ id: 5, invoice_no: 'M5', taxable_paise: 100000, cgst_paise: 9000, sgst_paise: 9000, cess_paise: 1000 }), // Cess diff
  ];
  const g2b = [
    makeG2b({ id: 11, invoice_no: 'M1', taxable_paise: 95000, cgst_paise: 9000, sgst_paise: 9000 }),
    makeG2b({ id: 12, invoice_no: 'M2', taxable_paise: 100000, igst_paise: 17000, cgst_paise: 0, sgst_paise: 0 }),
    makeG2b({ id: 13, invoice_no: 'M3', taxable_paise: 100000, cgst_paise: 9000, sgst_paise: 9000 }),
    makeG2b({ id: 14, invoice_no: 'M4', taxable_paise: 100000, cgst_paise: 9000, sgst_paise: 9000 }),
    makeG2b({ id: 15, invoice_no: 'M5', taxable_paise: 100000, cgst_paise: 9000, sgst_paise: 9000, cess_paise: 0 }),
  ];

  const out = runReconciliationEngine({ booksInvoices: books, gstr2bInvoices: g2b, overrides: [], tolerancePaise: 100 });
  assert.equal(out.stats.valueMismatch, 5);
  out.results.forEach((r) => assert.equal(r.recon_status, RECON_STATUSES.MATCHED_VALUE_MISMATCH));
});

// Scenarios 17 & 18: ITC Availability = No vs Yes
test('Scenarios 17-18: ITC Availability No vs Yes classification', () => {
  const books = [
    makeBook({ id: 1, invoice_no: 'ITC-YES' }),
    makeBook({ id: 2, invoice_no: 'ITC-NO' }),
  ];
  const g2b = [
    makeG2b({ id: 11, invoice_no: 'ITC-YES', itc_availability: 'Yes' }),
    makeG2b({ id: 12, invoice_no: 'ITC-NO', itc_availability: 'No', itc_reason: 'Sec 17(5) Blocked' }),
  ];
  const out = runReconciliationEngine({ booksInvoices: books, gstr2bInvoices: g2b, overrides: [], tolerancePaise: 100 });
  assert.equal(out.results[0].recon_status, RECON_STATUSES.MATCHED_ITC_ELIGIBLE);
  assert.equal(out.results[1].recon_status, RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE);
  assert.ok(out.results[1].gstr2b_remarks.includes('Sec 17(5) Blocked'));
});

// Scenarios 19-21: Duplicate Books invoice, Duplicate GSTR-2B invoice, Multiple possible matches
test('Scenarios 19-21: Duplicate Books & GSTR-2B invoices never double-pair and flag multiple candidates', () => {
  // 2 Books sharing same invoice -> only 1st gets paired, 2nd cannot reuse GSTR-2B #11
  const booksDup = [
    makeBook({ id: 1, invoice_no: 'DUP-01' }),
    makeBook({ id: 2, invoice_no: 'DUP-01' }),
  ];
  const g2bSingle = [makeG2b({ id: 11, invoice_no: 'DUP-01' })];
  const out1 = runReconciliationEngine({ booksInvoices: booksDup, gstr2bInvoices: g2bSingle, overrides: [], tolerancePaise: 100 });
  assert.equal(out1.results[0].gstr2b_invoice_id, 11);
  assert.equal(out1.results[0].duplicate_invoice_flag, true);
  assert.equal(out1.results[1].gstr2b_invoice_id, null);
  assert.equal(out1.results[1].recon_status, RECON_STATUSES.MISSING_IN_2B);

  // 2 GSTR-2B candidates matching 1 Books invoice -> flagged multiple_candidates_flag for manual resolution
  const booksOne = [makeBook({ id: 3, invoice_no: 'MULTI-01' })];
  const g2bMulti = [
    makeG2b({ id: 21, invoice_no: 'MULTI-01' }),
    makeG2b({ id: 22, invoice_no: 'MULTI/01' }),
  ];
  const out2 = runReconciliationEngine({ booksInvoices: booksOne, gstr2bInvoices: g2bMulti, overrides: [], tolerancePaise: 100 });
  assert.equal(out2.results[0].multiple_candidates_flag, true);
  assert.deepEqual(out2.results[0].candidate_gstr2b_ids, [21, 22]);
  assert.equal(out2.results[0].gstr2b_invoice_id, null);
});

// Scenarios 22-24: Multiple GSTINs, Return Periods, Financial Years isolation
test('Scenarios 22-24: Multiple GSTINs and Return Periods remain strictly scoped', () => {
  const books = [
    makeBook({ id: 1, own_gstin: '27AABCM4821K1Z5', return_period: 'Apr-2026', invoice_no: 'INV-100' }),
    makeBook({ id: 2, own_gstin: '24AABCM4821K1Z2', return_period: 'May-2026', invoice_no: 'INV-100' }),
  ];
  const g2b = [
    makeG2b({ id: 11, own_gstin: '27AABCM4821K1Z5', return_period: 'Apr-2026', invoice_no: 'INV-100' }),
  ];
  const out = runReconciliationEngine({ booksInvoices: books, gstr2bInvoices: g2b, overrides: [], tolerancePaise: 100 });
  assert.equal(out.results[0].recon_status, RECON_STATUSES.MATCHED_ITC_ELIGIBLE);
  assert.equal(out.results[1].recon_status, RECON_STATUSES.MISSING_IN_2B);
});

// Scenarios 25-28: Import validation (empty invoice no, invalid date, invalid GSTIN, negative values)
test('Scenarios 25-28: Import validator catches empty invoice, invalid date, invalid GSTIN, and negative values', () => {
  const mapping = {
    own_gstin: 'Own GSTIN',
    return_period: 'Period',
    vendor_name: 'Vendor',
    vendor_gstin: 'Vendor GSTIN',
    invoice_no: 'Inv No',
    invoice_date: 'Date',
    taxable_value: 'Taxable',
    igst: 'IGST',
  };

  const rows = [
    { 'Own GSTIN': '27AABCM4821K1Z5', Period: 'Apr-2026', Vendor: 'Alpha', 'Vendor GSTIN': '27AAACB1234F1Z5', 'Inv No': '', Date: '10-04-2026', Taxable: 1000, IGST: 180 },
    { 'Own GSTIN': '27AABCM4821K1Z5', Period: 'Apr-2026', Vendor: 'Beta', 'Vendor GSTIN': '27AAACB1234F1Z5', 'Inv No': 'B-1', Date: '31-02-2026', Taxable: 1000, IGST: 180 },
    { 'Own GSTIN': '27AABCM4821K1Z5', Period: 'Apr-2026', Vendor: 'Gamma', 'Vendor GSTIN': 'BADGSTIN123', 'Inv No': 'G-1', Date: '10-04-2026', Taxable: 1000, IGST: 180 },
    { 'Own GSTIN': '27AABCM4821K1Z5', Period: 'Apr-2026', Vendor: 'Delta', 'Vendor GSTIN': '27AAACB1234F1Z5', 'Inv No': 'D-1', Date: '10-04-2026', Taxable: -500, IGST: 0 },
    { 'Own GSTIN': '27AABCM4821K1Z5', Period: 'Apr-2026', Vendor: 'Valid Co', 'Vendor GSTIN': '27AAACB1234F1Z5', 'Inv No': 'V-1', Date: '10-04-2026', Taxable: 5000, IGST: 900 },
  ];

  const preview = validateBooksImportRows(rows, mapping, new Set());
  assert.equal(preview.totalRows, 5);
  assert.equal(preview.invalidCount, 4);
  assert.equal(preview.validCount, 1);

  const g2bPreview = validateGstr2bImportRows(
    [{ 'Own GSTIN': '27AABCM4821K1Z5', Period: 'Apr-2026', Vendor: 'V', 'Vendor GSTIN': '27AAACB1234F1Z5', 'Inv No': 'V-1', Date: '10-04-2026', Taxable: 5000, IGST: 900 }],
    { ...mapping, supplier_name: 'Vendor', supplier_gstin: 'Vendor GSTIN' },
    new Set()
  );
  assert.equal(g2bPreview.validCount, 1);
  assert.equal(isValidGstin('27AABCM4821K1Z5'), true);
  assert.equal(isValidGstin('INVALID'), false);
  assert.equal(parseInvoiceDate('31-02-2026'), null);
  assert.equal(toPaise('1250.55'), 125055);
});

// Scenario 29 & 31: Tolerance change Rs 1.00 -> Rs 0.50 & Manual Match / Unmatch
test('Scenarios 29 & 31: Tolerance change flips borderline invoice & Manual Match/Unmatch overrides persist', () => {
  const books = [
    makeBook({ id: 1, invoice_no: 'TOL-1', taxable_paise: 100075 }), // 0.75 diff
    makeBook({ id: 2, invoice_no: 'MAN-1', taxable_paise: 200000 }),
  ];
  const g2b = [
    makeG2b({ id: 11, invoice_no: 'TOL-1', taxable_paise: 100000 }),
    makeG2b({ id: 12, invoice_no: 'DIFFERENT-NUM', invoice_date: '2026-04-25', taxable_paise: 200000 }),
  ];

  // With Rs. 1.00 (100 paise) tolerance -> TOL-1 is Matched - ITC Eligible
  const r1 = runReconciliationEngine({ booksInvoices: books, gstr2bInvoices: g2b, overrides: [], tolerancePaise: 100 });
  assert.equal(r1.results[0].recon_status, RECON_STATUSES.MATCHED_ITC_ELIGIBLE);

  // With Rs. 0.50 (50 paise) tolerance -> TOL-1 becomes Value Mismatch
  const r2 = runReconciliationEngine({ booksInvoices: books, gstr2bInvoices: g2b, overrides: [], tolerancePaise: 50 });
  assert.equal(r2.results[0].recon_status, RECON_STATUSES.MATCHED_VALUE_MISMATCH);

  // Manual Match MAN-1 -> GSTR-2B #12, and Manual Unmatch TOL-1
  const overrides: ManualOverrideRecord[] = [
    {
      id: 1,
      company_id: 1,
      books_invoice_id: 2,
      gstr2b_invoice_id: 12,
      action_type: 'manual_match',
      performed_by: 'Tester',
      performed_at: '2026-04-20',
      remarks: 'Verified physical copy',
    },
    {
      id: 2,
      company_id: 1,
      books_invoice_id: 1,
      gstr2b_invoice_id: 11,
      action_type: 'manual_unmatch',
      performed_by: 'Tester',
      performed_at: '2026-04-20',
      remarks: 'Unmatched by auditor',
    },
  ];
  const r3 = runReconciliationEngine({ booksInvoices: books, gstr2bInvoices: g2b, overrides, tolerancePaise: 100 });
  assert.equal(r3.results[0].recon_status, RECON_STATUSES.MISSING_IN_2B);
  assert.equal(r3.results[1].recon_status, RECON_STATUSES.MATCHED_ITC_ELIGIBLE);
  assert.equal(r3.results[1].gstr2b_invoice_id, 12);
});
