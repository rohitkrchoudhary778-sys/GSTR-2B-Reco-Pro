import Database from 'better-sqlite3';
import {
  buildMatchingKeys,
  normaliseInvoiceNumber,
  normaliseReturnPeriod,
  toPaise,
} from '../src/shared/gstRules';
import { executeReconciliation } from './reconService';

export function seedInitialDataIfEmpty(db: Database.Database): void {
  const existing = db.prepare('SELECT COUNT(*) as cnt FROM companies').get() as { cnt: number };
  if (existing.cnt > 0) return;

  const insertCompany = db.prepare(`
    INSERT INTO companies (company_name, company_code, address, is_active)
    VALUES (?, ?, ?, 1)
  `);

  const c1 = insertCompany.run(
    'Meridian Precision Components Pvt. Ltd.',
    'MPCPL',
    'Plot 42, MIDC Chakan Industrial Area, Phase II, Pune, Maharashtra 410501'
  );
  const companyId = Number(c1.lastInsertRowid);

  const insertBranch = db.prepare(`
    INSERT INTO branch_master (company_id, branch_name, branch_location, address, is_active)
    VALUES (?, ?, ?, ?, 1)
  `);
  const bPune = Number(
    insertBranch.run(companyId, 'Pune Manufacturing Plant', 'Pune, Maharashtra', 'MIDC Chakan Phase II, Pune 410501').lastInsertRowid
  );
  const bAhd = Number(
    insertBranch.run(companyId, 'Ahmedabad Logistics Hub', 'Ahmedabad, Gujarat', 'Sanand Industrial Estate, Ahmedabad 382110').lastInsertRowid
  );
  const bBlr = Number(
    insertBranch.run(companyId, 'Bengaluru Engineering Centre', 'Bengaluru, Karnataka', 'Peenya Industrial Area, Bengaluru 560058').lastInsertRowid
  );

  const insertGstin = db.prepare(`
    INSERT INTO gstin_master (company_id, branch_id, gstin, state_name, state_code, is_active)
    VALUES (?, ?, ?, ?, ?, 1)
  `);
  const GSTIN_MH = '27AABCM4821K1Z5';
  const GSTIN_GJ = '24AABCM4821K1Z2';
  const GSTIN_KA = '29AABCM4821K1Z9';
  insertGstin.run(companyId, bPune, GSTIN_MH, 'Maharashtra', '27');
  insertGstin.run(companyId, bAhd, GSTIN_GJ, 'Gujarat', '24');
  insertGstin.run(companyId, bBlr, GSTIN_KA, 'Karnataka', '29');

  db.prepare(`
    INSERT INTO financial_years (company_id, fy_label, start_date, end_date, is_active)
    VALUES (?, '2026-27', '2026-04-01', '2027-03-31', 1)
  `).run(companyId);

  db.prepare(`UPDATE application_settings SET default_gstin = ? WHERE id = 1`).run(GSTIN_MH);

  const booksBatchId = Number(
    db.prepare(`
      INSERT INTO import_batches (company_id, financial_year, source_type, file_name, total_rows, valid_rows, imported_rows, status, imported_by)
      VALUES (?, '2026-27', 'books', 'Purchase_Register_Apr_Aug_2026.xlsx', 20, 20, 20, 'completed', 'Seed Loader')
    `).run(companyId).lastInsertRowid
  );

  const g2bBatchId = Number(
    db.prepare(`
      INSERT INTO import_batches (company_id, financial_year, source_type, file_name, total_rows, valid_rows, imported_rows, status, imported_by)
      VALUES (?, '2026-27', 'gstr2b', 'GSTR2B_Apr_Aug_2026.xlsx', 20, 20, 20, 'completed', 'Seed Loader')
    `).run(companyId).lastInsertRowid
  );

  const insertBook = db.prepare(`
    INSERT INTO books_invoices (
      company_id, batch_id, financial_year, own_gstin, return_period, period_sort,
      vendor_name, vendor_gstin, invoice_no, invoice_date,
      taxable_paise, igst_paise, cgst_paise, sgst_paise, cess_paise,
      total_tax_paise, invoice_value_paise, normalised_invoice_no, key1, key2, key3, source_row_no
    ) VALUES (?, ?, '2026-27', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertG2b = db.prepare(`
    INSERT INTO gstr2b_invoices (
      company_id, batch_id, financial_year, own_gstin, return_period, period_sort,
      supplier_name, supplier_gstin, invoice_no, invoice_date,
      taxable_paise, igst_paise, cgst_paise, sgst_paise, cess_paise,
      total_tax_paise, invoice_value_paise, itc_availability, itc_reason,
      normalised_invoice_no, key1, key2, key3, source_row_no
    ) VALUES (?, ?, '2026-27', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const booksSeed: Array<{
    own: string; period: string; vName: string; vGstin: string; inv: string; date: string;
    taxable: number; igst: number; cgst: number; sgst: number; cess: number;
  }> = [
    // 1-4: Cleanly Matched (including slash, hyphen, space, dot normalisation)
    { own: GSTIN_MH, period: 'Apr-2026', vName: 'Bharat Forgings Ltd', vGstin: '27AAACB1234F1Z5', inv: 'BFL/26-27/0142', date: '2026-04-06', taxable: 485000, igst: 0, cgst: 43650, sgst: 43650, cess: 0 },
    { own: GSTIN_MH, period: 'Apr-2026', vName: 'Shree Alloy Steels Pvt Ltd', vGstin: '27AAACS9812D1Z8', inv: 'SAS-2026-0891', date: '2026-04-14', taxable: 320000, igst: 0, cgst: 28800, sgst: 28800, cess: 0 },
    { own: GSTIN_MH, period: 'May-2026', vName: 'Kalyani Tooling Systems', vGstin: '29AAACK4512L1Z3', inv: 'KTS_26_0319', date: '2026-05-09', taxable: 215000, igst: 38700, cgst: 0, sgst: 0, cess: 0 },
    { own: GSTIN_GJ, period: 'May-2026', vName: 'Narmada Polymers LLP', vGstin: '24AAJFN7721Q1Z4', inv: 'NPL.2026.055', date: '2026-05-19', taxable: 175000, igst: 0, cgst: 15750, sgst: 15750, cess: 0 },
    { own: GSTIN_GJ, period: 'Jun-2026', vName: 'Surat Packaging Co', vGstin: '24AABCS6619P1Z1', inv: 'SPC 26 408', date: '2026-06-11', taxable: 94000, igst: 0, cgst: 8460, sgst: 8460, cess: 0 },
    { own: GSTIN_KA, period: 'Jun-2026', vName: 'Deccan Precision Drives', vGstin: '29AAACD8821M1Z7', inv: 'DPD/06/2026/118', date: '2026-06-22', taxable: 410000, igst: 0, cgst: 36900, sgst: 36900, cess: 0 },
    { own: GSTIN_MH, period: 'Jul-2026', vName: 'Tata Industrial Gases Ltd', vGstin: '27AAACT2290E1Z6', inv: 'TIG/26/7712', date: '2026-07-08', taxable: 142500, igst: 0, cgst: 12825, sgst: 12825, cess: 0 },
    { own: GSTIN_KA, period: 'Aug-2026', vName: 'Bengaluru Automation Labs', vGstin: '29AAACB9011R1Z2', inv: 'BAL-2627-099', date: '2026-08-12', taxable: 560000, igst: 0, cgst: 50400, sgst: 50400, cess: 0 },
    { own: GSTIN_MH, period: 'Aug-2026', vName: 'Vardhman Fasteners Pvt Ltd', vGstin: '27AAACV3312H1Z9', inv: 'VFPL/26/1044', date: '2026-08-21', taxable: 128000, igst: 0, cgst: 11520, sgst: 11520, cess: 0 },

    // 10-12: Matched - Value Mismatch (taxable or tax variance > Rs. 1)
    { own: GSTIN_MH, period: 'Apr-2026', vName: 'Apex CNC Machining Works', vGstin: '27AAACA7412N1Z4', inv: 'ACM/26-27/044', date: '2026-04-21', taxable: 265000, igst: 0, cgst: 23850, sgst: 23850, cess: 0 },
    { own: GSTIN_GJ, period: 'Jul-2026', vName: 'Gujarat Lubricants Corp', vGstin: '24AAACG5510B1Z8', inv: 'GLC-7021', date: '2026-07-15', taxable: 185000, igst: 0, cgst: 16650, sgst: 16650, cess: 0 },
    { own: GSTIN_KA, period: 'Jul-2026', vName: 'Kaveri Electricals Pvt Ltd', vGstin: '29AAACK1189C1Z1', inv: 'KEPL/26/312', date: '2026-07-24', taxable: 98000, igst: 17640, cgst: 0, sgst: 0, cess: 0 },

    // 13-14: Matched - ITC Not Available in 2B (Check Reason)
    { own: GSTIN_MH, period: 'May-2026', vName: 'Sahyadri Fleet Mobility', vGstin: '27AAACS4421G1Z2', inv: 'SFM/26/0198', date: '2026-05-27', taxable: 110000, igst: 0, cgst: 9900, sgst: 9900, cess: 0 },
    { own: GSTIN_MH, period: 'Jun-2026', vName: 'Maratha Hospitality & Catering', vGstin: '27AAACM9104J1Z5', inv: 'MHC-2026-884', date: '2026-06-18', taxable: 72000, igst: 0, cgst: 6480, sgst: 6480, cess: 0 },

    // 15-16: Probable Match - Verify Invoice Number Format (same GSTIN + date + taxable, different inv no)
    { own: GSTIN_MH, period: 'Jun-2026', vName: 'Reliance Industrial Hardware', vGstin: '27AAACR5055K1Z1', inv: 'RIH/PO991/26', date: '2026-06-05', taxable: 245000, igst: 0, cgst: 22050, sgst: 22050, cess: 0 },
    { own: GSTIN_GJ, period: 'Aug-2026', vName: 'Vapi Chemical Traders', vGstin: '24AAACV8210L1Z6', inv: 'VCT-AUG-017', date: '2026-08-04', taxable: 162000, igst: 0, cgst: 14580, sgst: 14580, cess: 0 },

    // 17: Check - Same Invoice Value & No. but Different Vendor GSTIN
    { own: GSTIN_MH, period: 'Jul-2026', vName: 'Zenith Bearings India', vGstin: '27AAACZ1190F1Z3', inv: 'ZBI/26/5502', date: '2026-07-19', taxable: 190000, igst: 34200, cgst: 0, sgst: 0, cess: 0 },

    // 18-20: Missing in GSTR-2B - Follow Up with Vendor
    { own: GSTIN_MH, period: 'May-2026', vName: 'Konkan Surface Coatings', vGstin: '27AAACK6621E1Z8', inv: 'KSC/26/0089', date: '2026-05-14', taxable: 280000, igst: 0, cgst: 25200, sgst: 25200, cess: 0 },
    { own: GSTIN_GJ, period: 'Jul-2026', vName: 'Baroda Heat Treatment LLP', vGstin: '24AAJFB3109D1Z5', inv: 'BHT/26-27/129', date: '2026-07-28', taxable: 340000, igst: 0, cgst: 30600, sgst: 30600, cess: 0 },
    { own: GSTIN_KA, period: 'Aug-2026', vName: 'Mysore Hydraulics Pvt Ltd', vGstin: '29AAACM5512P1Z4', inv: 'MHPL/26/441', date: '2026-08-26', taxable: 155000, igst: 0, cgst: 13950, sgst: 13950, cess: 0 },
  ];

  const g2bSeed: Array<{
    own: string; period: string; sName: string; sGstin: string; inv: string; date: string;
    taxable: number; igst: number; cgst: number; sgst: number; cess: number;
    itc: 'Yes' | 'No'; reason: string;
  }> = [
    // Matches 1-9 (with formatting differences like missing slashes/hyphens/spaces/dots + 0.40 rounding diff within tolerance)
    { own: GSTIN_MH, period: 'Apr-2026', sName: 'Bharat Forgings Ltd', sGstin: '27AAACB1234F1Z5', inv: 'BFL26270142', date: '2026-04-06', taxable: 485000, igst: 0, cgst: 43650, sgst: 43650, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_MH, period: 'Apr-2026', sName: 'Shree Alloy Steels Pvt Ltd', sGstin: '27AAACS9812D1Z8', inv: 'SAS/2026/0891', date: '2026-04-14', taxable: 320000.40, igst: 0, cgst: 28800, sgst: 28800, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_MH, period: 'May-2026', sName: 'Kalyani Tooling Systems', sGstin: '29AAACK4512L1Z3', inv: 'KTS/26/0319', date: '2026-05-09', taxable: 215000, igst: 38700, cgst: 0, sgst: 0, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_GJ, period: 'May-2026', sName: 'Narmada Polymers LLP', sGstin: '24AAJFN7721Q1Z4', inv: 'NPL-2026-055', date: '2026-05-19', taxable: 175000, igst: 0, cgst: 15750, sgst: 15750, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_GJ, period: 'Jun-2026', sName: 'Surat Packaging Co', sGstin: '24AABCS6619P1Z1', inv: 'SPC26408', date: '2026-06-11', taxable: 94000, igst: 0, cgst: 8460, sgst: 8460, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_KA, period: 'Jun-2026', sName: 'Deccan Precision Drives', sGstin: '29AAACD8821M1Z7', inv: 'DPD-06-2026-118', date: '2026-06-22', taxable: 410000, igst: 0, cgst: 36900, sgst: 36900, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_MH, period: 'Jul-2026', sName: 'Tata Industrial Gases Ltd', sGstin: '27AAACT2290E1Z6', inv: 'TIG/26/7712', date: '2026-07-08', taxable: 142500, igst: 0, cgst: 12825, sgst: 12825, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_KA, period: 'Aug-2026', sName: 'Bengaluru Automation Labs', sGstin: '29AAACB9011R1Z2', inv: 'BAL/2627/099', date: '2026-08-12', taxable: 560000, igst: 0, cgst: 50400, sgst: 50400, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_MH, period: 'Aug-2026', sName: 'Vardhman Fasteners Pvt Ltd', sGstin: '27AAACV3312H1Z9', inv: 'VFPL-26-1044', date: '2026-08-21', taxable: 128000, igst: 0, cgst: 11520, sgst: 11520, cess: 0, itc: 'Yes', reason: '' },

    // Value Mismatches 10-12
    { own: GSTIN_MH, period: 'Apr-2026', sName: 'Apex CNC Machining Works', sGstin: '27AAACA7412N1Z4', inv: 'ACM/26-27/044', date: '2026-04-21', taxable: 260000, igst: 0, cgst: 23400, sgst: 23400, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_GJ, period: 'Jul-2026', sName: 'Gujarat Lubricants Corp', sGstin: '24AAACG5510B1Z8', inv: 'GLC-7021', date: '2026-07-15', taxable: 185000, igst: 0, cgst: 16200, sgst: 16200, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_KA, period: 'Jul-2026', sName: 'Kaveri Electricals Pvt Ltd', sGstin: '29AAACK1189C1Z1', inv: 'KEPL/26/312', date: '2026-07-24', taxable: 98000, igst: 17000, cgst: 0, sgst: 0, cess: 0, itc: 'Yes', reason: '' },

    // ITC Not Available 13-14
    { own: GSTIN_MH, period: 'May-2026', sName: 'Sahyadri Fleet Mobility', sGstin: '27AAACS4421G1Z2', inv: 'SFM/26/0198', date: '2026-05-27', taxable: 110000, igst: 0, cgst: 9900, sgst: 9900, cess: 0, itc: 'No', reason: 'Section 17(5) Blocked Credit — Motor Vehicle Repair' },
    { own: GSTIN_MH, period: 'Jun-2026', sName: 'Maratha Hospitality & Catering', sGstin: '27AAACM9104J1Z5', inv: 'MHC-2026-884', date: '2026-06-18', taxable: 72000, igst: 0, cgst: 6480, sgst: 6480, cess: 0, itc: 'No', reason: 'POS in Different State / Section 17(5) Food & Beverages' },

    // Probable Matches 15-16 (same GSTIN + Date + Taxable Value, completely different invoice number)
    { own: GSTIN_MH, period: 'Jun-2026', sName: 'Reliance Industrial Hardware', sGstin: '27AAACR5055K1Z1', inv: 'INV-26-00991', date: '2026-06-05', taxable: 245000, igst: 0, cgst: 22050, sgst: 22050, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_GJ, period: 'Aug-2026', sName: 'Vapi Chemical Traders', sGstin: '24AAACV8210L1Z6', inv: '2627/CHM/017', date: '2026-08-04', taxable: 162000, igst: 0, cgst: 14580, sgst: 14580, cess: 0, itc: 'Yes', reason: '' },

    // GSTIN Mismatch Check 17 (same Invoice No & Taxable Value, different supplier GSTIN)
    { own: GSTIN_MH, period: 'Jul-2026', sName: 'Zenith Bearings (Gujarat Unit)', sGstin: '24AAACZ1190F1Z9', inv: 'ZBI/26/5502', date: '2026-07-19', taxable: 190000, igst: 34200, cgst: 0, sgst: 0, cess: 0, itc: 'Yes', reason: '' },

    // GSTR-2B Only (Not Booked in Books) 18-20
    { own: GSTIN_MH, period: 'Apr-2026', sName: 'Pune Industrial Calibration', sGstin: '27AAACP3301M1Z2', inv: 'PIC/26/0041', date: '2026-04-28', taxable: 84000, igst: 0, cgst: 7560, sgst: 7560, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_GJ, period: 'Jun-2026', sName: 'Western Logistics Carriers', sGstin: '24AAACW7729K1Z4', inv: 'WLC-26-882', date: '2026-06-29', taxable: 136000, igst: 0, cgst: 12240, sgst: 12240, cess: 0, itc: 'Yes', reason: '' },
    { own: GSTIN_KA, period: 'Aug-2026', sName: 'Southern Cloud Infra Pvt Ltd', sGstin: '29AAACS1104H1Z1', inv: 'SCI/2026/993', date: '2026-08-29', taxable: 195000, igst: 0, cgst: 17550, sgst: 17550, cess: 0, itc: 'Yes', reason: '' },
  ];

  const tx = db.transaction(() => {
    booksSeed.forEach((b, i) => {
      const period = normaliseReturnPeriod(b.period, b.date);
      const taxable = toPaise(b.taxable)!;
      const igst = toPaise(b.igst)!;
      const cgst = toPaise(b.cgst)!;
      const sgst = toPaise(b.sgst)!;
      const cess = toPaise(b.cess)!;
      const totalTax = igst + cgst + sgst + cess;
      const invVal = taxable + totalTax;
      const normInv = normaliseInvoiceNumber(b.inv);
      const keys = buildMatchingKeys(b.vGstin, normInv, b.date, taxable);
      insertBook.run(
        companyId,
        booksBatchId,
        b.own,
        period.label,
        period.sortKey,
        b.vName,
        b.vGstin,
        b.inv,
        b.date,
        taxable,
        igst,
        cgst,
        sgst,
        cess,
        totalTax,
        invVal,
        normInv,
        keys.key1,
        keys.key2,
        keys.key3,
        i + 2
      );
    });

    g2bSeed.forEach((g, i) => {
      const period = normaliseReturnPeriod(g.period, g.date);
      const taxable = toPaise(g.taxable)!;
      const igst = toPaise(g.igst)!;
      const cgst = toPaise(g.cgst)!;
      const sgst = toPaise(g.sgst)!;
      const cess = toPaise(g.cess)!;
      const totalTax = igst + cgst + sgst + cess;
      const invVal = taxable + totalTax;
      const normInv = normaliseInvoiceNumber(g.inv);
      const keys = buildMatchingKeys(g.sGstin, normInv, g.date, taxable);
      insertG2b.run(
        companyId,
        g2bBatchId,
        g.own,
        period.label,
        period.sortKey,
        g.sName,
        g.sGstin,
        g.inv,
        g.date,
        taxable,
        igst,
        cgst,
        sgst,
        cess,
        totalTax,
        invVal,
        g.itc,
        g.reason,
        normInv,
        keys.key1,
        keys.key2,
        keys.key3,
        i + 2
      );
    });
  });

  tx();

  executeReconciliation(db, {
    companyId,
    financialYear: '2026-27',
    runBy: 'Initial Reconciliation',
  });
}
