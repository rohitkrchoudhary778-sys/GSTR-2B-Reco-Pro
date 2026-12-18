import express, { Request, Response } from 'express';
import multer from 'multer';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import {
  getBackupDir,
  getDb,
  getDbPath,
  logAudit,
  reopenDb,
} from './db';
import { executeReconciliation } from './reconService';
import {
  buildErrorReportBuffer,
  buildSampleWorkbookBuffer,
  generateCsvReport,
  generateExcelReport,
  generatePdfReport,
  parseUploadedSpreadsheet,
  ReportColumn,
} from './importExport';
import {
  autoMapColumns,
  buildMatchingKeys,
  extractStateFromGstin,
  isValidGstin,
  normaliseInvoiceNumber,
} from '../src/shared/gstRules';
import {
  validateBooksImportRows,
  validateGstr2bImportRows,
} from '../src/shared/importValidator';
import {
  DEFAULT_NORMALISATION_RULES,
  NormalisationRules,
  RECON_STATUSES,
} from '../src/shared/types';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB for large 100k row registers
});

function getNormalisationRules(db: Database.Database): NormalisationRules {
  const row = db
    .prepare('SELECT normalisation_rules_json FROM application_settings WHERE id = 1')
    .get() as { normalisation_rules_json: string } | undefined;
  if (!row) return DEFAULT_NORMALISATION_RULES;
  try {
    return { ...DEFAULT_NORMALISATION_RULES, ...JSON.parse(row.normalisation_rules_json) };
  } catch {
    return DEFAULT_NORMALISATION_RULES;
  }
}

function buildScopeWhere(
  alias: string,
  params: {
    companyId: number;
    financialYear?: string;
    ownGstin?: string;
    branchId?: string;
    returnPeriod?: string;
  },
  db: Database.Database
): { sql: string; args: unknown[] } {
  const clauses: string[] = [`${alias}.company_id = ?`];
  const args: unknown[] = [params.companyId];

  if (params.financialYear && params.financialYear !== 'ALL') {
    clauses.push(`${alias}.financial_year = ?`);
    args.push(params.financialYear);
  }
  if (params.ownGstin && params.ownGstin !== 'ALL') {
    clauses.push(`${alias}.own_gstin = ?`);
    args.push(params.ownGstin);
  } else if (params.branchId && params.branchId !== 'ALL') {
    const gstins = db
      .prepare('SELECT gstin FROM gstin_master WHERE company_id = ? AND branch_id = ?')
      .all(params.companyId, Number(params.branchId)) as Array<{ gstin: string }>;
    if (gstins.length > 0) {
      clauses.push(`${alias}.own_gstin IN (${gstins.map(() => '?').join(',')})`);
      gstins.forEach((g) => args.push(g.gstin));
    } else {
      clauses.push('1 = 0');
    }
  }
  if (params.returnPeriod && params.returnPeriod !== 'ALL') {
    clauses.push(`${alias}.return_period = ?`);
    args.push(params.returnPeriod);
  }

  return { sql: clauses.join(' AND '), args };
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  // =========================================================================
  // BOOTSTRAP & SETTINGS
  // =========================================================================
  router.get('/bootstrap', (_req: Request, res: Response) => {
    const db = getDb();
    const companies = db.prepare('SELECT * FROM companies ORDER BY id ASC').all();
    const branches = db.prepare('SELECT * FROM branch_master ORDER BY id ASC').all();
    const gstins = db
      .prepare(
        `SELECT g.*, b.branch_name FROM gstin_master g
         LEFT JOIN branch_master b ON g.branch_id = b.id
         ORDER BY g.id ASC`
      )
      .all();
    const financialYears = db.prepare('SELECT * FROM financial_years ORDER BY fy_label DESC').all();
    const settingsRaw = db.prepare('SELECT * FROM application_settings WHERE id = 1').get() as Record<string, unknown>;
    const settings = {
      ...settingsRaw,
      normalisation_rules: JSON.parse(String(settingsRaw.normalisation_rules_json || '{}')),
      auto_backup_enabled: Boolean(settingsRaw.auto_backup_enabled),
    };
    res.json({ companies, branches, gstins, financialYears, settings });
  });

  router.get('/settings', (_req: Request, res: Response) => {
    const db = getDb();
    const settingsRaw = db.prepare('SELECT * FROM application_settings WHERE id = 1').get() as Record<string, unknown>;
    res.json({
      ...settingsRaw,
      normalisation_rules: JSON.parse(String(settingsRaw.normalisation_rules_json || '{}')),
      auto_backup_enabled: Boolean(settingsRaw.auto_backup_enabled),
    });
  });

  router.put('/settings', (req: Request, res: Response) => {
    const db = getDb();
    const oldSettings = db.prepare('SELECT * FROM application_settings WHERE id = 1').get() as Record<string, unknown>;
    const body = req.body || {};

    const tolerancePaise =
      body.tolerance_paise !== undefined ? Math.max(0, Math.round(Number(body.tolerance_paise))) : Number(oldSettings.tolerance_paise);
    const normRules: NormalisationRules = body.normalisation_rules
      ? { ...DEFAULT_NORMALISATION_RULES, ...body.normalisation_rules }
      : JSON.parse(String(oldSettings.normalisation_rules_json));
    const defaultFy = String(body.default_financial_year ?? oldSettings.default_financial_year);
    const dateFormat = String(body.date_format ?? oldSettings.date_format);
    const numberFormat = body.number_format === 'international' ? 'international' : 'indian';
    const defaultGstin = String(body.default_gstin ?? oldSettings.default_gstin);
    const themePreference = body.theme_preference === 'dark' ? 'dark' : 'light';
    const autoBackupEnabled =
      body.auto_backup_enabled !== undefined ? (body.auto_backup_enabled ? 1 : 0) : Number(oldSettings.auto_backup_enabled);
    const backupLocation = String(body.backup_location ?? oldSettings.backup_location);

    const toleranceChanged = tolerancePaise !== Number(oldSettings.tolerance_paise);
    const normChanged = JSON.stringify(normRules) !== String(oldSettings.normalisation_rules_json);

    db.prepare(`
      UPDATE application_settings
      SET tolerance_paise = ?, normalisation_rules_json = ?, default_financial_year = ?,
          date_format = ?, number_format = ?, default_gstin = ?, theme_preference = ?,
          auto_backup_enabled = ?, backup_location = ?, updated_at = datetime('now')
      WHERE id = 1
    `).run(
      tolerancePaise,
      JSON.stringify(normRules),
      defaultFy,
      dateFormat,
      numberFormat,
      defaultGstin,
      themePreference,
      autoBackupEnabled,
      backupLocation
    );

    // If normalisation rules changed, re-compute normalised_invoice_no & keys while preserving raw invoice_no
    if (normChanged) {
      const booksRows = db.prepare('SELECT id, vendor_gstin, invoice_no, invoice_date, taxable_paise FROM books_invoices').all() as Array<{
        id: number; vendor_gstin: string; invoice_no: string; invoice_date: string; taxable_paise: number;
      }>;
      const updateBook = db.prepare(
        'UPDATE books_invoices SET normalised_invoice_no = ?, key1 = ?, key2 = ?, key3 = ? WHERE id = ?'
      );
      const g2bRows = db.prepare('SELECT id, supplier_gstin, invoice_no, invoice_date, taxable_paise FROM gstr2b_invoices').all() as Array<{
        id: number; supplier_gstin: string; invoice_no: string; invoice_date: string; taxable_paise: number;
      }>;
      const updateG2b = db.prepare(
        'UPDATE gstr2b_invoices SET normalised_invoice_no = ?, key1 = ?, key2 = ?, key3 = ? WHERE id = ?'
      );
      db.transaction(() => {
        for (const r of booksRows) {
          const norm = normaliseInvoiceNumber(r.invoice_no, normRules);
          const keys = buildMatchingKeys(r.vendor_gstin, norm, r.invoice_date, r.taxable_paise);
          updateBook.run(norm, keys.key1, keys.key2, keys.key3, r.id);
        }
        for (const r of g2bRows) {
          const norm = normaliseInvoiceNumber(r.invoice_no, normRules);
          const keys = buildMatchingKeys(r.supplier_gstin, norm, r.invoice_date, r.taxable_paise);
          updateG2b.run(norm, keys.key1, keys.key2, keys.key3, r.id);
        }
      })();
    }

    // Trigger reconciliation recalculation across active company/FY pairs when tolerance or norm rules change
    let recalculatedRuns = 0;
    if (toleranceChanged || normChanged) {
      const pairs = db
        .prepare('SELECT DISTINCT company_id, financial_year FROM books_invoices')
        .all() as Array<{ company_id: number; financial_year: string }>;
      for (const p of pairs) {
        executeReconciliation(db, {
          companyId: p.company_id,
          financialYear: p.financial_year,
          runBy: 'Settings Recalculation',
        });
        recalculatedRuns += 1;
      }
    }

    logAudit(db, {
      companyId: null,
      action: 'UPDATE_SETTINGS',
      entityType: 'application_settings',
      recordId: 1,
      oldValue: { tolerance_paise: oldSettings.tolerance_paise },
      newValue: { tolerance_paise: tolerancePaise, recalculatedRuns },
    });

    res.json({ ok: true, recalculatedRuns });
  });

  // =========================================================================
  // MODULE 1: COMPANY, BRANCH, GSTIN & FINANCIAL YEAR MASTER
  // =========================================================================
  router.post('/companies', (req: Request, res: Response) => {
    const db = getDb();
    const { company_name, company_code, address, financial_year } = req.body || {};
    if (!company_name?.trim() || !company_code?.trim()) {
      res.status(400).json({ error: 'Company name and code are required' });
      return;
    }
    try {
      const info = db
        .prepare('INSERT INTO companies (company_name, company_code, address, is_active) VALUES (?, ?, ?, 1)')
        .run(company_name.trim(), company_code.trim().toUpperCase(), String(address || '').trim());
      const companyId = Number(info.lastInsertRowid);

      const fy = String(financial_year || '2026-27').trim();
      const startYear = Number(fy.slice(0, 4)) || 2026;
      db.prepare(
        'INSERT INTO financial_years (company_id, fy_label, start_date, end_date, is_active) VALUES (?, ?, ?, ?, 1)'
      ).run(companyId, fy, `${startYear}-04-01`, `${startYear + 1}-03-31`);

      logAudit(db, {
        companyId,
        action: 'CREATE_COMPANY',
        entityType: 'companies',
        recordId: companyId,
        newValue: { company_name, company_code },
      });

      res.status(201).json({ id: companyId });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create company' });
    }
  });

  router.put('/companies/:id', (req: Request, res: Response) => {
    const db = getDb();
    const id = Number(req.params.id);
    const { company_name, company_code, address, is_active } = req.body || {};
    const old = db.prepare('SELECT * FROM companies WHERE id = ?').get(id);
    if (!old) {
      res.status(404).json({ error: 'Company not found' });
      return;
    }
    db.prepare(
      'UPDATE companies SET company_name = ?, company_code = ?, address = ?, is_active = ? WHERE id = ?'
    ).run(
      String(company_name || '').trim(),
      String(company_code || '').trim().toUpperCase(),
      String(address || '').trim(),
      is_active ? 1 : 0,
      id
    );
    logAudit(db, { companyId: id, action: 'UPDATE_COMPANY', entityType: 'companies', recordId: id, oldValue: old, newValue: req.body });
    res.json({ ok: true });
  });

  router.post('/branches', (req: Request, res: Response) => {
    const db = getDb();
    const { company_id, branch_name, branch_location, address } = req.body || {};
    if (!company_id || !branch_name?.trim()) {
      res.status(400).json({ error: 'Company and branch name are required' });
      return;
    }
    const info = db
      .prepare('INSERT INTO branch_master (company_id, branch_name, branch_location, address, is_active) VALUES (?, ?, ?, ?, 1)')
      .run(Number(company_id), branch_name.trim(), String(branch_location || '').trim(), String(address || '').trim());
    logAudit(db, {
      companyId: Number(company_id),
      action: 'CREATE_BRANCH',
      entityType: 'branch_master',
      recordId: Number(info.lastInsertRowid),
      newValue: req.body,
    });
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  router.put('/branches/:id', (req: Request, res: Response) => {
    const db = getDb();
    const id = Number(req.params.id);
    const { branch_name, branch_location, address, is_active } = req.body || {};
    const existing = db.prepare('SELECT * FROM branch_master WHERE id = ?').get(id) as { company_id: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Branch not found' });
      return;
    }
    db.prepare('UPDATE branch_master SET branch_name = ?, branch_location = ?, address = ?, is_active = ? WHERE id = ?').run(
      String(branch_name || '').trim(),
      String(branch_location || '').trim(),
      String(address || '').trim(),
      is_active ? 1 : 0,
      id
    );
    logAudit(db, { companyId: existing.company_id, action: 'UPDATE_BRANCH', entityType: 'branch_master', recordId: id, oldValue: existing, newValue: req.body });
    res.json({ ok: true });
  });

  router.post('/gstins', (req: Request, res: Response) => {
    const db = getDb();
    const { company_id, branch_id, gstin } = req.body || {};
    const cleanGstin = String(gstin || '').trim().toUpperCase();
    if (!company_id || !isValidGstin(cleanGstin)) {
      res.status(400).json({ error: 'Valid 15-character Indian GSTIN and company are required' });
      return;
    }
    const { stateCode, stateName } = extractStateFromGstin(cleanGstin);
    try {
      const info = db
        .prepare('INSERT INTO gstin_master (company_id, branch_id, gstin, state_name, state_code, is_active) VALUES (?, ?, ?, ?, ?, 1)')
        .run(Number(company_id), branch_id ? Number(branch_id) : null, cleanGstin, stateName, stateCode);
      logAudit(db, {
        companyId: Number(company_id),
        action: 'CREATE_GSTIN',
        entityType: 'gstin_master',
        recordId: Number(info.lastInsertRowid),
        newValue: { gstin: cleanGstin, stateName, stateCode },
      });
      res.status(201).json({ id: Number(info.lastInsertRowid), state_name: stateName, state_code: stateCode });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'GSTIN already exists for company' });
    }
  });

  router.put('/gstins/:id', (req: Request, res: Response) => {
    const db = getDb();
    const id = Number(req.params.id);
    const { branch_id, is_active } = req.body || {};
    const existing = db.prepare('SELECT * FROM gstin_master WHERE id = ?').get(id) as { company_id: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'GSTIN not found' });
      return;
    }
    db.prepare('UPDATE gstin_master SET branch_id = ?, is_active = ? WHERE id = ?').run(
      branch_id ? Number(branch_id) : null,
      is_active ? 1 : 0,
      id
    );
    logAudit(db, { companyId: existing.company_id, action: 'UPDATE_GSTIN', entityType: 'gstin_master', recordId: id, oldValue: existing, newValue: req.body });
    res.json({ ok: true });
  });

  router.post('/financial-years', (req: Request, res: Response) => {
    const db = getDb();
    const { company_id, fy_label, start_date, end_date } = req.body || {};
    if (!company_id || !fy_label?.trim()) {
      res.status(400).json({ error: 'Company and FY label are required' });
      return;
    }
    try {
      const info = db
        .prepare('INSERT INTO financial_years (company_id, fy_label, start_date, end_date, is_active) VALUES (?, ?, ?, ?, 1)')
        .run(Number(company_id), fy_label.trim(), start_date || '2026-04-01', end_date || '2027-03-31');
      res.status(201).json({ id: Number(info.lastInsertRowid) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'FY already exists' });
    }
  });

  // =========================================================================
  // MODULE 2 & 3: BOOKS & GSTR-2B IMPORT, MAPPING TEMPLATES, VALIDATION
  // =========================================================================
  router.get('/import/sample/:type', (req: Request, res: Response) => {
    const type = req.params.type === 'gstr2b' ? 'gstr2b' : 'books';
    const buf = buildSampleWorkbookBuffer(type);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="sample_${type}_template.xlsx"`);
    res.send(buf);
  });

  router.get('/import/templates', (req: Request, res: Response) => {
    const db = getDb();
    const companyId = Number(req.query.companyId);
    const sourceType = req.query.sourceType === 'gstr2b' ? 'gstr2b' : 'books';
    const rows = db
      .prepare('SELECT * FROM import_column_mappings WHERE company_id = ? AND source_type = ? ORDER BY template_name ASC')
      .all(companyId, sourceType);
    res.json(rows);
  });

  router.post('/import/templates', (req: Request, res: Response) => {
    const db = getDb();
    const { company_id, template_name, source_type, mapping } = req.body || {};
    if (!company_id || !template_name?.trim() || !mapping) {
      res.status(400).json({ error: 'Company, template name, and mapping are required' });
      return;
    }
    db.prepare(`
      INSERT INTO import_column_mappings (company_id, template_name, source_type, mapping_json)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(company_id, template_name, source_type) DO UPDATE SET mapping_json = excluded.mapping_json
    `).run(Number(company_id), template_name.trim(), source_type === 'gstr2b' ? 'gstr2b' : 'books', JSON.stringify(mapping));
    res.json({ ok: true });
  });

  router.get('/import/batches', (req: Request, res: Response) => {
    const db = getDb();
    const companyId = Number(req.query.companyId);
    const rows = db
      .prepare('SELECT * FROM import_batches WHERE company_id = ? ORDER BY id DESC LIMIT 100')
      .all(companyId);
    res.json(rows);
  });

  router.delete('/import/batches/:id', (req: Request, res: Response) => {
    const db = getDb();
    const batchId = Number(req.params.id);
    const batch = db.prepare('SELECT * FROM import_batches WHERE id = ?').get(batchId) as
      | { id: number; company_id: number; financial_year: string; source_type: string; file_name: string }
      | undefined;
    if (!batch) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }
    db.transaction(() => {
      db.prepare('DELETE FROM import_batches WHERE id = ?').run(batchId);
      logAudit(db, {
        companyId: batch.company_id,
        action: 'DELETE_IMPORT_BATCH',
        entityType: 'import_batches',
        recordId: batchId,
        oldValue: batch,
      });
    })();
    executeReconciliation(db, {
      companyId: batch.company_id,
      financialYear: batch.financial_year,
      runBy: 'Post-Batch Delete Recalculation',
    });
    res.json({ ok: true });
  });

  router.post('/import/:type/preview', upload.single('file'), (req: Request, res: Response) => {
    const db = getDb();
    const type = req.params.type === 'gstr2b' ? 'gstr2b' : 'books';
    const companyId = Number(req.body.companyId);
    const financialYear = String(req.body.financialYear || '2026-27');
    const fallbackOwnGstin = String(req.body.fallbackOwnGstin || '');
    if (!req.file) {
      res.status(400).json({ error: 'No spreadsheet file uploaded' });
      return;
    }

    const parsed = parseUploadedSpreadsheet(req.file.buffer);
    if (parsed.headers.length === 0) {
      res.status(400).json({ error: 'Uploaded file has no readable header columns' });
      return;
    }

    let mapping: Record<string, string>;
    if (req.body.mappingJson) {
      mapping = JSON.parse(req.body.mappingJson);
    } else {
      mapping = autoMapColumns(parsed.headers, type);
    }

    const rules = getNormalisationRules(db);
    const fileHash = crypto.createHash('sha256').update(req.file.buffer).digest('hex');

    const previousBatch = db
      .prepare('SELECT id, file_name, created_at FROM import_batches WHERE company_id = ? AND source_type = ? AND file_hash = ? LIMIT 1')
      .get(companyId, type, fileHash);

    if (type === 'books') {
      const existingRows = db
        .prepare('SELECT own_gstin, key1 FROM books_invoices WHERE company_id = ? AND financial_year = ?')
        .all(companyId, financialYear) as Array<{ own_gstin: string; key1: string }>;
      const existingSet = new Set(existingRows.map((r) => `${r.own_gstin}|${r.key1}`));
      const preview = validateBooksImportRows(parsed.rows, mapping, existingSet, rules, fallbackOwnGstin);
      res.json({
        fileName: req.file.originalname,
        fileHash,
        sheetName: parsed.sheetName,
        headers: parsed.headers,
        mapping,
        previousBatch: previousBatch || null,
        preview: {
          ...preview,
          validRows: preview.validRows.slice(0, 200), // cap preview payload while returning exact counts
          invalidRows: preview.invalidRows.slice(0, 200),
          duplicateRows: preview.duplicateRows.slice(0, 200),
        },
      });
    } else {
      const existingRows = db
        .prepare('SELECT own_gstin, key1 FROM gstr2b_invoices WHERE company_id = ? AND financial_year = ?')
        .all(companyId, financialYear) as Array<{ own_gstin: string; key1: string }>;
      const existingSet = new Set(existingRows.map((r) => `${r.own_gstin}|${r.key1}`));
      const preview = validateGstr2bImportRows(parsed.rows, mapping, existingSet, rules, fallbackOwnGstin);
      res.json({
        fileName: req.file.originalname,
        fileHash,
        sheetName: parsed.sheetName,
        headers: parsed.headers,
        mapping,
        previousBatch: previousBatch || null,
        preview: {
          ...preview,
          validRows: preview.validRows.slice(0, 200),
          invalidRows: preview.invalidRows.slice(0, 200),
          duplicateRows: preview.duplicateRows.slice(0, 200),
        },
      });
    }
  });

  router.post('/import/error-report', express.json({ limit: '15mb' }), (req: Request, res: Response) => {
    const invalidRows = req.body?.invalidRows || [];
    const buf = buildErrorReportBuffer(invalidRows);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="import_validation_errors.xlsx"');
    res.send(buf);
  });

  router.post('/import/:type/commit', upload.single('file'), (req: Request, res: Response) => {
    const db = getDb();
    const type = req.params.type === 'gstr2b' ? 'gstr2b' : 'books';
    const companyId = Number(req.body.companyId);
    const financialYear = String(req.body.financialYear || '2026-27');
    const fallbackOwnGstin = String(req.body.fallbackOwnGstin || '');
    const skipDuplicates = req.body.skipDuplicates !== 'false';
    const runReconAfter = req.body.runReconAfter !== 'false';

    if (!req.file || !companyId) {
      res.status(400).json({ error: 'File and companyId are required' });
      return;
    }

    const parsed = parseUploadedSpreadsheet(req.file.buffer);
    const mapping: Record<string, string> = req.body.mappingJson
      ? JSON.parse(req.body.mappingJson)
      : autoMapColumns(parsed.headers, type);
    const rules = getNormalisationRules(db);
    const fileHash = crypto.createHash('sha256').update(req.file.buffer).digest('hex');

    if (type === 'books') {
      const existingRows = db
        .prepare('SELECT own_gstin, key1 FROM books_invoices WHERE company_id = ? AND financial_year = ?')
        .all(companyId, financialYear) as Array<{ own_gstin: string; key1: string }>;
      const existingSet = new Set(existingRows.map((r) => `${r.own_gstin}|${r.key1}`));
      const validation = validateBooksImportRows(parsed.rows, mapping, existingSet, rules, fallbackOwnGstin);
      const rowsToInsert = skipDuplicates
        ? validation.validRows.filter((r) => !r.is_duplicate)
        : validation.validRows;

      const batchId = db.transaction(() => {
        const bInfo = db
          .prepare(`
            INSERT INTO import_batches (
              company_id, financial_year, source_type, file_name, file_hash,
              total_rows, valid_rows, invalid_rows, duplicate_rows, imported_rows, status
            ) VALUES (?, ?, 'books', ?, ?, ?, ?, ?, ?, ?, 'completed')
          `)
          .run(
            companyId,
            financialYear,
            req.file!.originalname,
            fileHash,
            validation.totalRows,
            validation.validCount,
            validation.invalidCount,
            validation.duplicateCount,
            rowsToInsert.length
          );
        const bid = Number(bInfo.lastInsertRowid);

        const ins = db.prepare(`
          INSERT INTO books_invoices (
            company_id, batch_id, financial_year, own_gstin, return_period, period_sort,
            vendor_name, vendor_gstin, invoice_no, invoice_date,
            taxable_paise, igst_paise, cgst_paise, sgst_paise, cess_paise,
            total_tax_paise, invoice_value_paise, normalised_invoice_no, key1, key2, key3, source_row_no
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const r of rowsToInsert) {
          ins.run(
            companyId,
            bid,
            financialYear,
            r.own_gstin,
            r.return_period,
            r.period_sort,
            r.vendor_name,
            r.vendor_gstin,
            r.invoice_no,
            r.invoice_date,
            r.taxable_paise,
            r.igst_paise,
            r.cgst_paise,
            r.sgst_paise,
            r.cess_paise,
            r.total_tax_paise,
            r.invoice_value_paise,
            r.normalised_invoice_no,
            r.key1,
            r.key2,
            r.key3,
            r.rowNumber
          );
        }

        logAudit(db, {
          companyId,
          action: 'IMPORT_BOOKS',
          entityType: 'import_batches',
          recordId: bid,
          newValue: {
            file: req.file!.originalname,
            imported: rowsToInsert.length,
            invalid: validation.invalidCount,
            duplicates: validation.duplicateCount,
          },
        });
        return bid;
      })();

      const reconSummary = runReconAfter
        ? executeReconciliation(db, { companyId, financialYear, runBy: 'Post-Books Import' })
        : null;

      res.json({
        batchId,
        importedRows: rowsToInsert.length,
        invalidCount: validation.invalidCount,
        duplicateCount: validation.duplicateCount,
        reconSummary,
      });
    } else {
      const existingRows = db
        .prepare('SELECT own_gstin, key1 FROM gstr2b_invoices WHERE company_id = ? AND financial_year = ?')
        .all(companyId, financialYear) as Array<{ own_gstin: string; key1: string }>;
      const existingSet = new Set(existingRows.map((r) => `${r.own_gstin}|${r.key1}`));
      const validation = validateGstr2bImportRows(parsed.rows, mapping, existingSet, rules, fallbackOwnGstin);
      const rowsToInsert = skipDuplicates
        ? validation.validRows.filter((r) => !r.is_duplicate)
        : validation.validRows;

      const batchId = db.transaction(() => {
        const bInfo = db
          .prepare(`
            INSERT INTO import_batches (
              company_id, financial_year, source_type, file_name, file_hash,
              total_rows, valid_rows, invalid_rows, duplicate_rows, imported_rows, status
            ) VALUES (?, ?, 'gstr2b', ?, ?, ?, ?, ?, ?, ?, 'completed')
          `)
          .run(
            companyId,
            financialYear,
            req.file!.originalname,
            fileHash,
            validation.totalRows,
            validation.validCount,
            validation.invalidCount,
            validation.duplicateCount,
            rowsToInsert.length
          );
        const bid = Number(bInfo.lastInsertRowid);

        const ins = db.prepare(`
          INSERT INTO gstr2b_invoices (
            company_id, batch_id, financial_year, own_gstin, return_period, period_sort,
            supplier_name, supplier_gstin, invoice_no, invoice_date,
            taxable_paise, igst_paise, cgst_paise, sgst_paise, cess_paise,
            total_tax_paise, invoice_value_paise, itc_availability, itc_reason,
            normalised_invoice_no, key1, key2, key3, source_row_no
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const r of rowsToInsert) {
          ins.run(
            companyId,
            bid,
            financialYear,
            r.own_gstin,
            r.return_period,
            r.period_sort,
            r.supplier_name,
            r.supplier_gstin,
            r.invoice_no,
            r.invoice_date,
            r.taxable_paise,
            r.igst_paise,
            r.cgst_paise,
            r.sgst_paise,
            r.cess_paise,
            r.total_tax_paise,
            r.invoice_value_paise,
            r.itc_availability,
            r.itc_reason,
            r.normalised_invoice_no,
            r.key1,
            r.key2,
            r.key3,
            r.rowNumber
          );
        }

        logAudit(db, {
          companyId,
          action: 'IMPORT_GSTR2B',
          entityType: 'import_batches',
          recordId: bid,
          newValue: {
            file: req.file!.originalname,
            imported: rowsToInsert.length,
            invalid: validation.invalidCount,
            duplicates: validation.duplicateCount,
          },
        });
        return bid;
      })();

      const reconSummary = runReconAfter
        ? executeReconciliation(db, { companyId, financialYear, runBy: 'Post-2B Import' })
        : null;

      res.json({
        batchId,
        importedRows: rowsToInsert.length,
        invalidCount: validation.invalidCount,
        duplicateCount: validation.duplicateCount,
        reconSummary,
      });
    }
  });

  // =========================================================================
  // MODULE 4: RECONCILIATION ENGINE, RESULTS, CANDIDATES & MANUAL ACTIONS
  // =========================================================================
  router.post('/reconcile/run', (req: Request, res: Response) => {
    const db = getDb();
    const companyId = Number(req.body.companyId);
    const financialYear = String(req.body.financialYear || '2026-27');
    if (!companyId) {
      res.status(400).json({ error: 'companyId is required' });
      return;
    }
    const result = executeReconciliation(db, {
      companyId,
      financialYear,
      runBy: String(req.body.runBy || 'Accounts User'),
    });
    res.json(result);
  });

  router.get('/reconcile/results', (req: Request, res: Response) => {
    const db = getDb();
    const companyId = Number(req.query.companyId);
    const financialYear = String(req.query.financialYear || '2026-27');
    const ownGstin = String(req.query.ownGstin || 'ALL');
    const branchId = String(req.query.branchId || 'ALL');
    const returnPeriod = String(req.query.returnPeriod || 'ALL');
    const status = String(req.query.status || 'ALL');
    const search = String(req.query.search || '').trim();
    const itcAvail = String(req.query.itcAvailability || 'ALL');
    const vendorFilter = String(req.query.vendor || 'ALL');
    const dateFrom = String(req.query.dateFrom || '');
    const dateTo = String(req.query.dateTo || '');
    const minTaxable = req.query.minTaxable !== undefined && req.query.minTaxable !== '' ? Number(req.query.minTaxable) * 100 : null;
    const maxTaxable = req.query.maxTaxable !== undefined && req.query.maxTaxable !== '' ? Number(req.query.maxTaxable) * 100 : null;
    const minTax = req.query.minTax !== undefined && req.query.minTax !== '' ? Number(req.query.minTax) * 100 : null;
    const maxTax = req.query.maxTax !== undefined && req.query.maxTax !== '' ? Number(req.query.maxTax) * 100 : null;
    const followupFilter = String(req.query.followupStatus || 'ALL');
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(200, Math.max(10, Number(req.query.pageSize || 50)));
    const sortBy = String(req.query.sortBy || 'invoice_date');
    const sortDir = String(req.query.sortDir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';

    const scope = buildScopeWhere('rr', { companyId, financialYear, ownGstin, branchId, returnPeriod }, db);
    const clauses = [scope.sql];
    const args = [...scope.args];

    if (status && status !== 'ALL') {
      clauses.push('rr.recon_status = ?');
      args.push(status);
    }
    if (itcAvail === 'Yes' || itcAvail === 'No') {
      clauses.push('g.itc_availability = ?');
      args.push(itcAvail);
    }
    if (vendorFilter && vendorFilter !== 'ALL') {
      clauses.push('b.vendor_gstin = ?');
      args.push(vendorFilter);
    }
    if (dateFrom) {
      clauses.push('b.invoice_date >= ?');
      args.push(dateFrom);
    }
    if (dateTo) {
      clauses.push('b.invoice_date <= ?');
      args.push(dateTo);
    }
    if (minTaxable !== null && Number.isFinite(minTaxable)) {
      clauses.push('b.taxable_paise >= ?');
      args.push(minTaxable);
    }
    if (maxTaxable !== null && Number.isFinite(maxTaxable)) {
      clauses.push('b.taxable_paise <= ?');
      args.push(maxTaxable);
    }
    if (minTax !== null && Number.isFinite(minTax)) {
      clauses.push('b.total_tax_paise >= ?');
      args.push(minTax);
    }
    if (maxTax !== null && Number.isFinite(maxTax)) {
      clauses.push('b.total_tax_paise <= ?');
      args.push(maxTax);
    }
    if (followupFilter === 'Flagged') {
      clauses.push('rr.follow_up_flag = 1');
    } else if (followupFilter === 'Clear') {
      clauses.push('rr.follow_up_flag = 0');
    }
    if (search) {
      const like = `%${search}%`;
      clauses.push(`(
        b.vendor_name LIKE ? OR b.vendor_gstin LIKE ? OR b.invoice_no LIKE ? OR
        rr.own_gstin LIKE ? OR rr.return_period LIKE ? OR rr.recon_status LIKE ? OR
        COALESCE(g.invoice_no, '') LIKE ? OR COALESCE(g.supplier_name, '') LIKE ?
      )`);
      args.push(like, like, like, like, like, like, like, like);
    }

    const sortColumns: Record<string, string> = {
      invoice_date: 'b.invoice_date',
      vendor_name: 'b.vendor_name',
      taxable_paise: 'b.taxable_paise',
      total_tax_paise: 'b.total_tax_paise',
      taxable_variance_paise: 'ABS(rr.taxable_variance_paise)',
      tax_variance_paise: 'ABS(rr.tax_variance_paise)',
      recon_status: 'rr.recon_status',
      return_period: 'rr.period_sort',
      sequential_rank: 'rr.sequential_rank',
    };
    const orderExpr = sortColumns[sortBy] || 'b.invoice_date';

    const whereSql = clauses.join(' AND ');
    const countRow = db
      .prepare(
        `SELECT COUNT(*) as total,
                COALESCE(SUM(b.taxable_paise), 0) as total_books_taxable,
                COALESCE(SUM(b.total_tax_paise), 0) as total_books_tax,
                COALESCE(SUM(g.taxable_paise), 0) as total_2b_taxable,
                COALESCE(SUM(g.total_tax_paise), 0) as total_2b_tax
         FROM reconciliation_results rr
         JOIN books_invoices b ON rr.books_invoice_id = b.id
         LEFT JOIN gstr2b_invoices g ON rr.gstr2b_invoice_id = g.id
         WHERE ${whereSql}`
      )
      .get(...args) as Record<string, number>;

    const rows = db
      .prepare(
        `SELECT rr.*,
                b.vendor_name as books_vendor_name,
                b.vendor_gstin as books_vendor_gstin,
                b.invoice_no as books_invoice_no,
                b.invoice_date as books_invoice_date,
                b.taxable_paise as books_taxable_paise,
                b.igst_paise as books_igst_paise,
                b.cgst_paise as books_cgst_paise,
                b.sgst_paise as books_sgst_paise,
                b.cess_paise as books_cess_paise,
                b.total_tax_paise as books_total_tax_paise,
                b.invoice_value_paise as books_invoice_value_paise,
                b.normalised_invoice_no as books_normalised_invoice_no,
                g.supplier_name as g2b_supplier_name,
                g.supplier_gstin as g2b_supplier_gstin,
                g.invoice_no as g2b_invoice_no,
                g.invoice_date as g2b_invoice_date,
                g.taxable_paise as g2b_taxable_paise,
                g.igst_paise as g2b_igst_paise,
                g.cgst_paise as g2b_cgst_paise,
                g.sgst_paise as g2b_sgst_paise,
                g.cess_paise as g2b_cess_paise,
                g.total_tax_paise as g2b_total_tax_paise,
                g.invoice_value_paise as g2b_invoice_value_paise,
                g.itc_availability as g2b_itc_availability,
                g.itc_reason as g2b_itc_reason,
                g.return_period as g2b_return_period
         FROM reconciliation_results rr
         JOIN books_invoices b ON rr.books_invoice_id = b.id
         LEFT JOIN gstr2b_invoices g ON rr.gstr2b_invoice_id = g.id
         WHERE ${whereSql}
         ORDER BY ${orderExpr} ${sortDir}, rr.id ASC
         LIMIT ? OFFSET ?`
      )
      .all(...args, pageSize, (page - 1) * pageSize);

    // Also provide unique vendors & periods for dropdowns
    const vendors = db
      .prepare('SELECT DISTINCT vendor_gstin, vendor_name FROM books_invoices WHERE company_id = ? ORDER BY vendor_name ASC')
      .all(companyId);
    const periods = db
      .prepare(
        `SELECT DISTINCT return_period, period_sort FROM (
           SELECT return_period, period_sort FROM books_invoices WHERE company_id = ?
           UNION
           SELECT return_period, period_sort FROM gstr2b_invoices WHERE company_id = ?
         ) ORDER BY period_sort ASC`
      )
      .all(companyId, companyId);

    res.json({
      rows: rows.map((r: any) => ({
        ...r,
        exact_match_flag: Boolean(r.exact_match_flag),
        probable_match_flag: Boolean(r.probable_match_flag),
        gstin_mismatch_flag: Boolean(r.gstin_mismatch_flag),
        multiple_candidates_flag: Boolean(r.multiple_candidates_flag),
        duplicate_invoice_flag: Boolean(r.duplicate_invoice_flag),
        follow_up_flag: Boolean(r.follow_up_flag),
        candidate_gstr2b_ids: JSON.parse(r.candidate_gstr2b_ids || '[]'),
      })),
      total: countRow.total,
      totals: {
        booksTaxable: countRow.total_books_taxable,
        booksTax: countRow.total_books_tax,
        g2bTaxable: countRow.total_2b_taxable,
        g2bTax: countRow.total_2b_tax,
      },
      page,
      pageSize,
      vendors,
      periods,
    });
  });

  router.get('/reconcile/candidates', (req: Request, res: Response) => {
    const db = getDb();
    const companyId = Number(req.query.companyId);
    const booksInvoiceId = Number(req.query.booksInvoiceId);
    const search = String(req.query.search || '').trim();

    const book = db.prepare('SELECT * FROM books_invoices WHERE id = ? AND company_id = ?').get(booksInvoiceId, companyId) as any;
    if (!book) {
      res.status(404).json({ error: 'Books invoice not found' });
      return;
    }

    // Find unclaimed GSTR-2B invoices (or currently linked to this book) for same company + FY + own_gstin
    const clauses = [
      'g.company_id = ?',
      'g.financial_year = ?',
      'g.own_gstin = ?',
      `(g.id NOT IN (SELECT gstr2b_invoice_id FROM reconciliation_results WHERE company_id = ? AND gstr2b_invoice_id IS NOT NULL AND books_invoice_id != ?))`,
    ];
    const args: unknown[] = [companyId, book.financial_year, book.own_gstin, companyId, booksInvoiceId];

    if (search) {
      const like = `%${search}%`;
      clauses.push('(g.supplier_name LIKE ? OR g.supplier_gstin LIKE ? OR g.invoice_no LIKE ?)');
      args.push(like, like, like);
    }

    const candidates = db
      .prepare(
        `SELECT g.*,
                CASE WHEN g.supplier_gstin = ? THEN 1 ELSE 0 END as same_gstin,
                ABS(g.taxable_paise - ?) as taxable_diff_paise
         FROM gstr2b_invoices g
         WHERE ${clauses.join(' AND ')}
         ORDER BY same_gstin DESC, taxable_diff_paise ASC, g.invoice_date ASC
         LIMIT 50`
      )
      .all(book.vendor_gstin, book.taxable_paise, ...args);

    res.json({ book, candidates });
  });

  router.post('/reconcile/manual-action', (req: Request, res: Response) => {
    const db = getDb();
    const { company_id, books_invoice_id, gstr2b_invoice_id, action_type, remarks, performed_by } = req.body || {};
    const companyId = Number(company_id);
    const booksId = Number(books_invoice_id);
    const g2bId = gstr2b_invoice_id ? Number(gstr2b_invoice_id) : null;
    const actor = String(performed_by || 'Accounts User');

    const book = db.prepare('SELECT * FROM books_invoices WHERE id = ? AND company_id = ?').get(booksId, companyId) as
      | { financial_year: string }
      | undefined;
    if (!book) {
      res.status(404).json({ error: 'Books invoice not found' });
      return;
    }

    if (action_type === 'update_remarks') {
      const oldRow = db
        .prepare('SELECT user_remarks FROM reconciliation_results WHERE books_invoice_id = ?')
        .get(booksId) as { user_remarks: string } | undefined;
      db.prepare("UPDATE reconciliation_results SET user_remarks = ?, updated_at = datetime('now') WHERE books_invoice_id = ?").run(
        String(remarks || ''),
        booksId
      );
      logAudit(db, {
        companyId,
        userName: actor,
        action: 'UPDATE_USER_REMARKS',
        entityType: 'reconciliation_results',
        recordId: booksId,
        oldValue: oldRow?.user_remarks || '',
        newValue: String(remarks || ''),
      });
      res.json({ ok: true });
      return;
    }

    if (!['manual_match', 'manual_unmatch', 'approve_probable', 'reject_probable'].includes(action_type)) {
      res.status(400).json({ error: 'Invalid manual action type' });
      return;
    }

    if ((action_type === 'manual_match' || action_type === 'approve_probable') && !g2bId) {
      res.status(400).json({ error: 'Target GSTR-2B invoice is required' });
      return;
    }

    db.transaction(() => {
      db.prepare(`
        INSERT INTO manual_match_overrides (company_id, books_invoice_id, gstr2b_invoice_id, action_type, performed_by, remarks)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(companyId, booksId, g2bId, action_type, actor, String(remarks || ''));

      logAudit(db, {
        companyId,
        userName: actor,
        action: `MANUAL_${action_type.toUpperCase()}`,
        entityType: 'reconciliation_results',
        recordId: booksId,
        newValue: { gstr2b_invoice_id: g2bId, remarks },
      });
    })();

    const reconResult = executeReconciliation(db, {
      companyId,
      financialYear: book.financial_year,
      runBy: actor,
    });

    res.json({ ok: true, reconResult });
  });

  // =========================================================================
  // MODULE 5: GSTR-2B ONLY – NOT BOOKED (ITC OPPORTUNITIES)
  // =========================================================================
  router.get('/itc-opportunities', (req: Request, res: Response) => {
    const db = getDb();
    const companyId = Number(req.query.companyId);
    const financialYear = String(req.query.financialYear || '2026-27');
    const ownGstin = String(req.query.ownGstin || 'ALL');
    const branchId = String(req.query.branchId || 'ALL');
    const returnPeriod = String(req.query.returnPeriod || 'ALL');
    const verificationStatus = String(req.query.verificationStatus || 'ALL');
    const search = String(req.query.search || '').trim();

    const scope = buildScopeWhere('g', { companyId, financialYear, ownGstin, branchId, returnPeriod }, db);
    const clauses = [scope.sql];
    const args = [...scope.args];

    if (verificationStatus && verificationStatus !== 'ALL') {
      clauses.push('opp.verification_status = ?');
      args.push(verificationStatus);
    }
    if (search) {
      const like = `%${search}%`;
      clauses.push('(g.supplier_name LIKE ? OR g.supplier_gstin LIKE ? OR g.invoice_no LIKE ?)');
      args.push(like, like, like);
    }

    const rows = db
      .prepare(
        `SELECT opp.*,
                g.supplier_name, g.supplier_gstin, g.invoice_no, g.invoice_date,
                g.taxable_paise, g.total_tax_paise, g.invoice_value_paise,
                g.itc_availability, g.itc_reason
         FROM itc_opportunities opp
         JOIN gstr2b_invoices g ON opp.gstr2b_invoice_id = g.id
         WHERE ${clauses.join(' AND ')}
         ORDER BY opp.sequential_rank ASC, g.invoice_date ASC`
      )
      .all(...args) as any[];

    let verifiedEligiblePaise = 0;
    let unverifiedPotentialPaise = 0;
    let bookedInAccountsPaise = 0;
    let unavailableIn2bPaise = 0;

    for (const r of rows) {
      if (r.itc_availability === 'No') {
        unavailableIn2bPaise += r.total_tax_paise;
      } else if (r.verification_status === 'Verified') {
        verifiedEligiblePaise += r.total_tax_paise;
      } else if (r.verification_status === 'Booked in Accounts') {
        bookedInAccountsPaise += r.total_tax_paise;
      } else if (r.verification_status === 'Pending Verification') {
        unverifiedPotentialPaise += r.total_tax_paise;
      }
    }

    res.json({
      rows,
      summary: {
        totalCount: rows.length,
        verifiedEligiblePaise,
        unverifiedPotentialPaise,
        bookedInAccountsPaise,
        unavailableIn2bPaise,
      },
    });
  });

  router.put('/itc-opportunities/:id', (req: Request, res: Response) => {
    const db = getDb();
    const id = Number(req.params.id);
    const { verification_status, user_remarks, updated_by } = req.body || {};
    const existing = db.prepare('SELECT * FROM itc_opportunities WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Record not found' });
      return;
    }

    const history = JSON.parse(existing.status_history || '[]');
    history.push({
      status: verification_status || existing.verification_status,
      at: new Date().toISOString(),
      by: String(updated_by || 'Accounts User'),
      remarks: String(user_remarks || ''),
    });

    db.prepare(`
      UPDATE itc_opportunities
      SET verification_status = ?, user_remarks = ?, status_history = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      verification_status || existing.verification_status,
      user_remarks !== undefined ? String(user_remarks) : existing.user_remarks,
      JSON.stringify(history),
      id
    );

    logAudit(db, {
      companyId: existing.company_id,
      userName: String(updated_by || 'Accounts User'),
      action: 'UPDATE_ITC_OPPORTUNITY_STATUS',
      entityType: 'itc_opportunities',
      recordId: id,
      oldValue: existing.verification_status,
      newValue: verification_status,
    });

    res.json({ ok: true });
  });

  // =========================================================================
  // MODULE 6: VENDOR FOLLOW-UP
  // =========================================================================
  router.get('/vendor-followups', (req: Request, res: Response) => {
    const db = getDb();
    const companyId = Number(req.query.companyId);
    const financialYear = String(req.query.financialYear || '2026-27');
    const ownGstin = String(req.query.ownGstin || 'ALL');
    const branchId = String(req.query.branchId || 'ALL');
    const returnPeriod = String(req.query.returnPeriod || 'ALL');
    const statusFilter = String(req.query.followupStatus || 'ALL');
    const vendorGstin = String(req.query.vendorGstin || 'ALL');
    const search = String(req.query.search || '').trim();

    const scope = buildScopeWhere('b', { companyId, financialYear, ownGstin, branchId, returnPeriod }, db);
    const clauses = [scope.sql];
    const args = [...scope.args];

    if (statusFilter && statusFilter !== 'ALL') {
      clauses.push('vf.followup_status = ?');
      args.push(statusFilter);
    }
    if (vendorGstin && vendorGstin !== 'ALL') {
      clauses.push('b.vendor_gstin = ?');
      args.push(vendorGstin);
    }
    if (search) {
      const like = `%${search}%`;
      clauses.push('(b.vendor_name LIKE ? OR b.vendor_gstin LIKE ? OR b.invoice_no LIKE ?)');
      args.push(like, like, like);
    }

    const rows = db
      .prepare(
        `SELECT vf.*,
                b.vendor_name, b.vendor_gstin, b.invoice_no, b.invoice_date,
                b.taxable_paise, b.total_tax_paise, b.invoice_value_paise
         FROM vendor_followups vf
         JOIN books_invoices b ON vf.books_invoice_id = b.id
         WHERE ${clauses.join(' AND ')}
         ORDER BY b.vendor_name ASC, b.invoice_date ASC`
      )
      .all(...args) as any[];

    // Group vendor-wise summary
    const vendorMap = new Map<
      string,
      {
        vendor_gstin: string;
        vendor_name: string;
        totalInvoices: number;
        pendingInvoices: number;
        resolvedInvoices: number;
        totalTaxExposurePaise: number;
        pendingTaxExposurePaise: number;
      }
    >();

    for (const r of rows) {
      const cur = vendorMap.get(r.vendor_gstin) || {
        vendor_gstin: r.vendor_gstin,
        vendor_name: r.vendor_name,
        totalInvoices: 0,
        pendingInvoices: 0,
        resolvedInvoices: 0,
        totalTaxExposurePaise: 0,
        pendingTaxExposurePaise: 0,
      };
      cur.totalInvoices += 1;
      cur.totalTaxExposurePaise += r.total_tax_paise;
      if (r.followup_status === 'Resolved') {
        cur.resolvedInvoices += 1;
      } else {
        cur.pendingInvoices += 1;
        cur.pendingTaxExposurePaise += r.total_tax_paise;
      }
      vendorMap.set(r.vendor_gstin, cur);
    }

    res.json({
      rows,
      vendorSummary: Array.from(vendorMap.values()).sort(
        (a, b) => b.pendingTaxExposurePaise - a.pendingTaxExposurePaise
      ),
    });
  });

  router.put('/vendor-followups/:id', (req: Request, res: Response) => {
    const db = getDb();
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM vendor_followups WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Follow-up record not found' });
      return;
    }
    const {
      followup_status,
      last_followup_date,
      next_followup_date,
      vendor_response,
      internal_remarks,
      channel,
      updated_by,
    } = req.body || {};

    db.transaction(() => {
      db.prepare(`
        UPDATE vendor_followups
        SET followup_status = ?, last_followup_date = ?, next_followup_date = ?,
            vendor_response = ?, internal_remarks = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(
        followup_status ?? existing.followup_status,
        last_followup_date !== undefined ? last_followup_date : existing.last_followup_date,
        next_followup_date !== undefined ? next_followup_date : existing.next_followup_date,
        vendor_response !== undefined ? String(vendor_response) : existing.vendor_response,
        internal_remarks !== undefined ? String(internal_remarks) : existing.internal_remarks,
        id
      );

      if (vendor_response && vendor_response !== existing.vendor_response) {
        db.prepare(`
          INSERT INTO vendor_responses (followup_id, channel, summary, recorded_by)
          VALUES (?, ?, ?, ?)
        `).run(id, String(channel || 'Email'), String(vendor_response), String(updated_by || 'Accounts User'));
      }

      logAudit(db, {
        companyId: existing.company_id,
        userName: String(updated_by || 'Accounts User'),
        action: 'UPDATE_VENDOR_FOLLOWUP',
        entityType: 'vendor_followups',
        recordId: id,
        oldValue: existing.followup_status,
        newValue: { followup_status, vendor_response },
      });
    })();

    res.json({ ok: true });
  });

  // =========================================================================
  // MODULE 7: INTERACTIVE DASHBOARD & MIS BREAKUPS
  // =========================================================================
  router.get('/dashboard', (req: Request, res: Response) => {
    const db = getDb();
    const companyId = Number(req.query.companyId);
    const financialYear = String(req.query.financialYear || '2026-27');
    const ownGstin = String(req.query.ownGstin || 'ALL');
    const branchId = String(req.query.branchId || 'ALL');
    const returnPeriod = String(req.query.returnPeriod || 'ALL');

    const scopeRR = buildScopeWhere('rr', { companyId, financialYear, ownGstin, branchId, returnPeriod }, db);
    const scopeG2b = buildScopeWhere('g', { companyId, financialYear, ownGstin, branchId, returnPeriod }, db);

    const statusRows = db
      .prepare(
        `SELECT rr.recon_status,
                COUNT(*) as invoice_count,
                COALESCE(SUM(b.taxable_paise), 0) as taxable_paise,
                COALESCE(SUM(b.total_tax_paise), 0) as tax_paise
         FROM reconciliation_results rr
         JOIN books_invoices b ON rr.books_invoice_id = b.id
         WHERE ${scopeRR.sql}
         GROUP BY rr.recon_status`
      )
      .all(...scopeRR.args) as Array<{
      recon_status: string;
      invoice_count: number;
      taxable_paise: number;
      tax_paise: number;
    }>;

    const statusMap = new Map(statusRows.map((r) => [r.recon_status, r]));
    const allSixStatuses = [
      RECON_STATUSES.MATCHED_ITC_ELIGIBLE,
      RECON_STATUSES.MATCHED_VALUE_MISMATCH,
      RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE,
      RECON_STATUSES.PROBABLE_MATCH,
      RECON_STATUSES.CHECK_DIFFERENT_GSTIN,
      RECON_STATUSES.MISSING_IN_2B,
    ].map((status) => {
      const found = statusMap.get(status);
      return {
        status,
        invoice_count: found?.invoice_count || 0,
        taxable_paise: found?.taxable_paise || 0,
        tax_paise: found?.tax_paise || 0,
      };
    });

    const totalBooks = allSixStatuses.reduce((acc, s) => acc + s.invoice_count, 0);
    const totalGstr2bRow = db
      .prepare(`SELECT COUNT(*) as cnt, COALESCE(SUM(taxable_paise), 0) as taxable_paise, COALESCE(SUM(total_tax_paise), 0) as tax_paise FROM gstr2b_invoices g WHERE ${scopeG2b.sql}`)
      .get(...scopeG2b.args) as { cnt: number; taxable_paise: number; tax_paise: number };

    const g2bOnlySummary = db
      .prepare(
        `SELECT COUNT(*) as invoice_count,
                COALESCE(SUM(g.taxable_paise), 0) as taxable_paise,
                COALESCE(SUM(g.total_tax_paise), 0) as tax_paise,
                COALESCE(SUM(CASE WHEN g.itc_availability = 'Yes' AND opp.verification_status = 'Verified' THEN g.total_tax_paise ELSE 0 END), 0) as verified_itc_paise,
                COALESCE(SUM(CASE WHEN g.itc_availability = 'Yes' AND opp.verification_status = 'Pending Verification' THEN g.total_tax_paise ELSE 0 END), 0) as unverified_itc_paise
         FROM itc_opportunities opp
         JOIN gstr2b_invoices g ON opp.gstr2b_invoice_id = g.id
         WHERE ${scopeG2b.sql}`
      )
      .get(...scopeG2b.args) as {
      invoice_count: number;
      taxable_paise: number;
      tax_paise: number;
      verified_itc_paise: number;
      unverified_itc_paise: number;
    };

    const matchedEligible = statusMap.get(RECON_STATUSES.MATCHED_ITC_ELIGIBLE);
    const missingIn2b = statusMap.get(RECON_STATUSES.MISSING_IN_2B);
    const valueMismatch = statusMap.get(RECON_STATUSES.MATCHED_VALUE_MISMATCH);
    const itcUnavailable = statusMap.get(RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE);
    const probableMatch = statusMap.get(RECON_STATUSES.PROBABLE_MATCH);
    const gstinError = statusMap.get(RECON_STATUSES.CHECK_DIFFERENT_GSTIN);

    const cleanMatchRate =
      totalBooks > 0 ? Number((((matchedEligible?.invoice_count || 0) / totalBooks) * 100).toFixed(2)) : 0;

    // GSTIN-wise breakup
    const gstinBreakup = db
      .prepare(
        `SELECT rr.own_gstin as gstin,
                COUNT(*) as total_booked,
                SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as matched_eligible,
                SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as missing_in_2b,
                COALESCE(SUM(CASE WHEN rr.recon_status = ? THEN b.total_tax_paise ELSE 0 END), 0) as tax_at_risk_paise,
                SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as value_mismatch,
                SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as itc_not_available,
                SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as probable_matches
         FROM reconciliation_results rr
         JOIN books_invoices b ON rr.books_invoice_id = b.id
         WHERE ${scopeRR.sql}
         GROUP BY rr.own_gstin
         ORDER BY rr.own_gstin ASC`
      )
      .all(
        RECON_STATUSES.MATCHED_ITC_ELIGIBLE,
        RECON_STATUSES.MISSING_IN_2B,
        RECON_STATUSES.MISSING_IN_2B,
        RECON_STATUSES.MATCHED_VALUE_MISMATCH,
        RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE,
        RECON_STATUSES.PROBABLE_MATCH,
        ...scopeRR.args
      );

    // Month-wise breakup
    const monthBooksRows = db
      .prepare(
        `SELECT rr.return_period as month, rr.period_sort,
                COUNT(*) as total_booked,
                SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as matched_eligible,
                SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as missing_in_2b,
                COALESCE(SUM(CASE WHEN rr.recon_status = ? THEN b.total_tax_paise ELSE 0 END), 0) as tax_at_risk_paise,
                SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as value_mismatch,
                SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as itc_not_available
         FROM reconciliation_results rr
         JOIN books_invoices b ON rr.books_invoice_id = b.id
         WHERE ${scopeRR.sql}
         GROUP BY rr.return_period, rr.period_sort
         ORDER BY rr.period_sort ASC`
      )
      .all(
        RECON_STATUSES.MATCHED_ITC_ELIGIBLE,
        RECON_STATUSES.MISSING_IN_2B,
        RECON_STATUSES.MISSING_IN_2B,
        RECON_STATUSES.MATCHED_VALUE_MISMATCH,
        RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE,
        ...scopeRR.args
      ) as any[];

    const monthOppRows = db
      .prepare(
        `SELECT g.return_period as month, g.period_sort,
                COUNT(*) as opp_count,
                COALESCE(SUM(CASE WHEN g.itc_availability = 'Yes' THEN g.total_tax_paise ELSE 0 END), 0) as additional_itc_paise
         FROM itc_opportunities opp
         JOIN gstr2b_invoices g ON opp.gstr2b_invoice_id = g.id
         WHERE ${scopeG2b.sql}
         GROUP BY g.return_period, g.period_sort`
      )
      .all(...scopeG2b.args) as any[];

    const oppByMonth = new Map(monthOppRows.map((o) => [o.month, o]));
    const monthBreakup = monthBooksRows.map((m) => ({
      ...m,
      additional_itc_paise: oppByMonth.get(m.month)?.additional_itc_paise || 0,
      g2b_only_count: oppByMonth.get(m.month)?.opp_count || 0,
    }));

    // Vendor-wise pending follow-up chart data (top 8 by tax exposure)
    const scopeBooks = buildScopeWhere('b', { companyId, financialYear, ownGstin, branchId, returnPeriod }, db);
    const vendorRiskChart = db
      .prepare(
        `SELECT b.vendor_name, b.vendor_gstin,
                COUNT(*) as pending_count,
                COALESCE(SUM(b.total_tax_paise), 0) as tax_at_risk_paise
         FROM vendor_followups vf
         JOIN books_invoices b ON vf.books_invoice_id = b.id
         WHERE ${scopeBooks.sql} AND vf.followup_status != 'Resolved'
         GROUP BY b.vendor_gstin, b.vendor_name
         ORDER BY tax_at_risk_paise DESC
         LIMIT 8`
      )
      .all(...scopeBooks.args);

    const lastRun = db
      .prepare('SELECT * FROM reconciliation_runs WHERE company_id = ? AND financial_year = ? ORDER BY id DESC LIMIT 1')
      .get(companyId, financialYear);

    const batchCounts = db
      .prepare('SELECT source_type, COUNT(*) as cnt FROM import_batches WHERE company_id = ? AND financial_year = ? GROUP BY source_type')
      .all(companyId, financialYear);

    const backupCount = db.prepare('SELECT COUNT(*) as cnt FROM backup_history').get() as { cnt: number };

    res.json({
      kpis: {
        totalBooksInvoices: totalBooks,
        totalGstr2bInvoices: totalGstr2bRow.cnt,
        matchedEligibleCount: matchedEligible?.invoice_count || 0,
        matchedEligibleTaxPaise: matchedEligible?.tax_paise || 0,
        missingIn2bCount: missingIn2b?.invoice_count || 0,
        missingIn2bTaxRiskPaise: missingIn2b?.tax_paise || 0,
        valueMismatchCount: valueMismatch?.invoice_count || 0,
        itcUnavailableCount: itcUnavailable?.invoice_count || 0,
        probableMatchCount: probableMatch?.invoice_count || 0,
        gstinErrorCount: gstinError?.invoice_count || 0,
        gstr2bOnlyCount: g2bOnlySummary.invoice_count,
        additionalPotentialItcPaise: g2bOnlySummary.verified_itc_paise + g2bOnlySummary.unverified_itc_paise,
        verifiedAdditionalItcPaise: g2bOnlySummary.verified_itc_paise,
        unverifiedAdditionalItcPaise: g2bOnlySummary.unverified_itc_paise,
        cleanMatchRate,
      },
      statusBreakup: allSixStatuses,
      gstr2bOnlySummary: g2bOnlySummary,
      gstinBreakup,
      monthBreakup,
      vendorRiskChart,
      lastRun,
      workflowState: {
        hasBooksImport: (batchCounts as any[]).some((b) => b.source_type === 'books' && b.cnt > 0),
        hasGstr2bImport: (batchCounts as any[]).some((b) => b.source_type === 'gstr2b' && b.cnt > 0),
        hasReconciliation: Boolean(lastRun),
        hasBackups: backupCount.cnt > 0,
      },
    });
  });

  // =========================================================================
  // MODULE 10: REPORTING & EXPORTS (15 REPORTS IN EXCEL, CSV, PDF)
  // =========================================================================
  router.post('/reports/export', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const {
        reportType,
        format,
        companyId,
        financialYear = '2026-27',
        ownGstin = 'ALL',
        branchId = 'ALL',
        returnPeriod = 'ALL',
        selectedIds,
      } = req.body || {};

      const company = db.prepare('SELECT company_name FROM companies WHERE id = ?').get(Number(companyId)) as
        | { company_name: string }
        | undefined;
      const companyName = company?.company_name || 'Company';
      const generatedAt = new Date().toISOString().replace('T', ' ').slice(0, 19);

      const scopeRR = buildScopeWhere('rr', { companyId: Number(companyId), financialYear, ownGstin, branchId, returnPeriod }, db);
      const scopeB = buildScopeWhere('b', { companyId: Number(companyId), financialYear, ownGstin, branchId, returnPeriod }, db);
      const scopeG = buildScopeWhere('g', { companyId: Number(companyId), financialYear, ownGstin, branchId, returnPeriod }, db);

      let reportTitle = 'Reconciliation Report';
      let columns: ReportColumn[] = [];
      let rows: Record<string, unknown>[] = [];
      let totalsRow: Record<string, unknown> | undefined;

      const selectedFilterSql =
        Array.isArray(selectedIds) && selectedIds.length > 0
          ? ` AND rr.id IN (${selectedIds.map(() => '?').join(',')})`
          : '';
      const selectedFilterArgs = Array.isArray(selectedIds) && selectedIds.length > 0 ? selectedIds.map(Number) : [];

      const queryReconByStatus = (statusFilter?: string) => {
        const extra = statusFilter ? ' AND rr.recon_status = ?' : '';
        const args = [...scopeRR.args, ...(statusFilter ? [statusFilter] : []), ...selectedFilterArgs];
        return db
          .prepare(
            `SELECT rr.sequential_rank, rr.own_gstin, rr.return_period,
                    b.vendor_name, b.vendor_gstin, b.invoice_no as books_inv, b.invoice_date as books_date,
                    b.taxable_paise as books_taxable, b.total_tax_paise as books_tax, b.invoice_value_paise as books_total,
                    COALESCE(g.invoice_no, '') as g2b_inv, COALESCE(g.invoice_date, '') as g2b_date,
                    COALESCE(g.taxable_paise, 0) as g2b_taxable, COALESCE(g.total_tax_paise, 0) as g2b_tax,
                    COALESCE(g.itc_availability, '') as itc_avail,
                    rr.taxable_variance_paise, rr.tax_variance_paise, rr.recon_status, rr.gstr2b_remarks, rr.user_remarks
             FROM reconciliation_results rr
             JOIN books_invoices b ON rr.books_invoice_id = b.id
             LEFT JOIN gstr2b_invoices g ON rr.gstr2b_invoice_id = g.id
             WHERE ${scopeRR.sql}${extra}${selectedFilterSql}
             ORDER BY rr.period_sort ASC, b.invoice_date ASC`
          )
          .all(...args) as Record<string, unknown>[];
      };

      const reconCols: ReportColumn[] = [
        { key: 'own_gstin', header: 'Own GSTIN', width: 18 },
        { key: 'return_period', header: 'Period', width: 11 },
        { key: 'vendor_name', header: 'Vendor Name', width: 24 },
        { key: 'vendor_gstin', header: 'Vendor GSTIN', width: 18 },
        { key: 'books_inv', header: 'Books Inv #', width: 16 },
        { key: 'books_date', header: 'Inv Date', width: 12, type: 'date' },
        { key: 'books_taxable', header: 'Books Taxable', width: 15, type: 'currency' },
        { key: 'books_tax', header: 'Books Tax', width: 14, type: 'currency' },
        { key: 'g2b_inv', header: '2B Inv #', width: 16 },
        { key: 'g2b_taxable', header: '2B Taxable', width: 15, type: 'currency' },
        { key: 'g2b_tax', header: '2B Tax', width: 14, type: 'currency' },
        { key: 'taxable_variance_paise', header: 'Taxable Var', width: 14, type: 'currency' },
        { key: 'tax_variance_paise', header: 'Tax Var', width: 14, type: 'currency' },
        { key: 'recon_status', header: 'Reconciliation Status', width: 30 },
      ];

      switch (reportType) {
        case 'complete_books': {
          reportTitle = 'Complete Books Purchase Register';
          columns = [
            { key: 'own_gstin', header: 'Own GSTIN', width: 18 },
            { key: 'return_period', header: 'Period', width: 12 },
            { key: 'vendor_name', header: 'Vendor Name', width: 26 },
            { key: 'vendor_gstin', header: 'Vendor GSTIN', width: 18 },
            { key: 'invoice_no', header: 'Invoice No', width: 18 },
            { key: 'invoice_date', header: 'Invoice Date', width: 12, type: 'date' },
            { key: 'taxable_paise', header: 'Taxable Value', width: 16, type: 'currency' },
            { key: 'igst_paise', header: 'IGST', width: 13, type: 'currency' },
            { key: 'cgst_paise', header: 'CGST', width: 13, type: 'currency' },
            { key: 'sgst_paise', header: 'SGST', width: 13, type: 'currency' },
            { key: 'total_tax_paise', header: 'Total Tax', width: 14, type: 'currency' },
            { key: 'invoice_value_paise', header: 'Invoice Value', width: 16, type: 'currency' },
          ];
          rows = db.prepare(`SELECT * FROM books_invoices b WHERE ${scopeB.sql} ORDER BY b.period_sort ASC, b.invoice_date ASC`).all(...scopeB.args) as any[];
          totalsRow = {
            own_gstin: 'TOTAL',
            taxable_paise: rows.reduce((a, r) => a + Number(r.taxable_paise || 0), 0),
            igst_paise: rows.reduce((a, r) => a + Number(r.igst_paise || 0), 0),
            cgst_paise: rows.reduce((a, r) => a + Number(r.cgst_paise || 0), 0),
            sgst_paise: rows.reduce((a, r) => a + Number(r.sgst_paise || 0), 0),
            total_tax_paise: rows.reduce((a, r) => a + Number(r.total_tax_paise || 0), 0),
            invoice_value_paise: rows.reduce((a, r) => a + Number(r.invoice_value_paise || 0), 0),
          };
          break;
        }
        case 'complete_gstr2b': {
          reportTitle = 'Complete GSTR-2B Data';
          columns = [
            { key: 'own_gstin', header: 'Own GSTIN', width: 18 },
            { key: 'return_period', header: 'Period', width: 12 },
            { key: 'supplier_name', header: 'Supplier Name', width: 26 },
            { key: 'supplier_gstin', header: 'Supplier GSTIN', width: 18 },
            { key: 'invoice_no', header: 'Invoice No', width: 18 },
            { key: 'invoice_date', header: 'Invoice Date', width: 12, type: 'date' },
            { key: 'taxable_paise', header: 'Taxable Value', width: 16, type: 'currency' },
            { key: 'total_tax_paise', header: 'Total Tax', width: 14, type: 'currency' },
            { key: 'invoice_value_paise', header: 'Invoice Value', width: 16, type: 'currency' },
            { key: 'itc_availability', header: 'ITC Avail', width: 10 },
            { key: 'itc_reason', header: 'Reason', width: 26 },
          ];
          rows = db.prepare(`SELECT * FROM gstr2b_invoices g WHERE ${scopeG.sql} ORDER BY g.period_sort ASC, g.invoice_date ASC`).all(...scopeG.args) as any[];
          totalsRow = {
            own_gstin: 'TOTAL',
            taxable_paise: rows.reduce((a, r) => a + Number(r.taxable_paise || 0), 0),
            total_tax_paise: rows.reduce((a, r) => a + Number(r.total_tax_paise || 0), 0),
            invoice_value_paise: rows.reduce((a, r) => a + Number(r.invoice_value_paise || 0), 0),
          };
          break;
        }
        case 'full_reconciliation':
        case 'matched_eligible':
        case 'value_mismatch':
        case 'itc_not_available':
        case 'probable_match':
        case 'gstin_mismatch':
        case 'missing_in_2b': {
          const titleAndStatus: Record<string, { title: string; status?: string }> = {
            full_reconciliation: { title: 'Full Reconciliation Report' },
            matched_eligible: { title: 'Matched ITC Eligible Invoices', status: RECON_STATUSES.MATCHED_ITC_ELIGIBLE },
            value_mismatch: { title: 'Value Mismatch Report', status: RECON_STATUSES.MATCHED_VALUE_MISMATCH },
            itc_not_available: { title: 'ITC Not Available in 2B Report', status: RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE },
            probable_match: { title: 'Probable Match Verification Report', status: RECON_STATUSES.PROBABLE_MATCH },
            gstin_mismatch: { title: 'GSTIN Mismatch Check Report', status: RECON_STATUSES.CHECK_DIFFERENT_GSTIN },
            missing_in_2b: { title: 'Missing in GSTR-2B Report', status: RECON_STATUSES.MISSING_IN_2B },
          };
          const cfg = titleAndStatus[reportType];
          reportTitle = cfg.title;
          columns = reconCols;
          rows = queryReconByStatus(cfg.status);
          totalsRow = {
            own_gstin: 'TOTAL',
            books_taxable: rows.reduce((a, r) => a + Number(r.books_taxable || 0), 0),
            books_tax: rows.reduce((a, r) => a + Number(r.books_tax || 0), 0),
            g2b_taxable: rows.reduce((a, r) => a + Number(r.g2b_taxable || 0), 0),
            g2b_tax: rows.reduce((a, r) => a + Number(r.g2b_tax || 0), 0),
            taxable_variance_paise: rows.reduce((a, r) => a + Number(r.taxable_variance_paise || 0), 0),
            tax_variance_paise: rows.reduce((a, r) => a + Number(r.tax_variance_paise || 0), 0),
          };
          break;
        }
        case 'gstr2b_only': {
          reportTitle = 'GSTR-2B Only — Not Booked (Potential ITC)';
          columns = [
            { key: 'sequential_rank', header: 'Sr.', width: 7, type: 'integer' },
            { key: 'own_gstin', header: 'Own GSTIN', width: 18 },
            { key: 'return_period', header: 'Month', width: 11 },
            { key: 'supplier_name', header: 'Supplier Name', width: 25 },
            { key: 'supplier_gstin', header: 'Supplier GSTIN', width: 18 },
            { key: 'invoice_no', header: 'Invoice No', width: 16 },
            { key: 'invoice_date', header: 'Invoice Date', width: 12, type: 'date' },
            { key: 'taxable_paise', header: 'Taxable Value', width: 15, type: 'currency' },
            { key: 'total_tax_paise', header: 'Tax Value', width: 14, type: 'currency' },
            { key: 'itc_availability', header: '2B ITC', width: 9 },
            { key: 'verification_status', header: 'Verification Status', width: 20 },
          ];
          rows = db
            .prepare(
              `SELECT opp.sequential_rank, opp.own_gstin, opp.return_period, opp.verification_status,
                      g.supplier_name, g.supplier_gstin, g.invoice_no, g.invoice_date,
                      g.taxable_paise, g.total_tax_paise, g.itc_availability
               FROM itc_opportunities opp
               JOIN gstr2b_invoices g ON opp.gstr2b_invoice_id = g.id
               WHERE ${scopeG.sql}
               ORDER BY opp.sequential_rank ASC`
            )
            .all(...scopeG.args) as any[];
          totalsRow = {
            own_gstin: 'TOTAL',
            taxable_paise: rows.reduce((a, r) => a + Number(r.taxable_paise || 0), 0),
            total_tax_paise: rows.reduce((a, r) => a + Number(r.total_tax_paise || 0), 0),
          };
          break;
        }
        case 'vendor_followup': {
          reportTitle = 'Vendor Follow-up Report (Missing in GSTR-2B)';
          columns = [
            { key: 'own_gstin', header: 'Own GSTIN', width: 18 },
            { key: 'return_period', header: 'Month', width: 11 },
            { key: 'vendor_name', header: 'Vendor Name', width: 24 },
            { key: 'vendor_gstin', header: 'Vendor GSTIN', width: 18 },
            { key: 'invoice_no', header: 'Invoice No', width: 16 },
            { key: 'invoice_date', header: 'Invoice Date', width: 12, type: 'date' },
            { key: 'taxable_paise', header: 'Taxable Value', width: 15, type: 'currency' },
            { key: 'total_tax_paise', header: 'Tax at Risk', width: 14, type: 'currency' },
            { key: 'followup_status', header: 'Status', width: 16 },
            { key: 'vendor_response', header: 'Vendor Response', width: 26 },
          ];
          rows = db
            .prepare(
              `SELECT vf.own_gstin, vf.return_period, vf.followup_status, vf.vendor_response,
                      b.vendor_name, b.vendor_gstin, b.invoice_no, b.invoice_date,
                      b.taxable_paise, b.total_tax_paise
               FROM vendor_followups vf
               JOIN books_invoices b ON vf.books_invoice_id = b.id
               WHERE ${scopeB.sql}
               ORDER BY b.vendor_name ASC, b.invoice_date ASC`
            )
            .all(...scopeB.args) as any[];
          totalsRow = {
            own_gstin: 'TOTAL',
            taxable_paise: rows.reduce((a, r) => a + Number(r.taxable_paise || 0), 0),
            total_tax_paise: rows.reduce((a, r) => a + Number(r.total_tax_paise || 0), 0),
          };
          break;
        }
        case 'vendor_exposure': {
          reportTitle = 'Vendor-wise ITC Exposure Summary';
          columns = [
            { key: 'vendor_name', header: 'Vendor Name', width: 28 },
            { key: 'vendor_gstin', header: 'Vendor GSTIN', width: 20 },
            { key: 'invoice_count', header: 'Missing Invoices', width: 16, type: 'integer' },
            { key: 'pending_count', header: 'Pending Follow-up', width: 16, type: 'integer' },
            { key: 'taxable_paise', header: 'Taxable Value', width: 18, type: 'currency' },
            { key: 'tax_exposure_paise', header: 'ITC Exposure', width: 18, type: 'currency' },
          ];
          rows = db
            .prepare(
              `SELECT b.vendor_name, b.vendor_gstin,
                      COUNT(*) as invoice_count,
                      SUM(CASE WHEN vf.followup_status != 'Resolved' THEN 1 ELSE 0 END) as pending_count,
                      COALESCE(SUM(b.taxable_paise), 0) as taxable_paise,
                      COALESCE(SUM(b.total_tax_paise), 0) as tax_exposure_paise
               FROM vendor_followups vf
               JOIN books_invoices b ON vf.books_invoice_id = b.id
               WHERE ${scopeB.sql}
               GROUP BY b.vendor_gstin, b.vendor_name
               ORDER BY tax_exposure_paise DESC`
            )
            .all(...scopeB.args) as any[];
          totalsRow = {
            vendor_name: 'TOTAL',
            invoice_count: rows.reduce((a, r) => a + Number(r.invoice_count || 0), 0),
            pending_count: rows.reduce((a, r) => a + Number(r.pending_count || 0), 0),
            taxable_paise: rows.reduce((a, r) => a + Number(r.taxable_paise || 0), 0),
            tax_exposure_paise: rows.reduce((a, r) => a + Number(r.tax_exposure_paise || 0), 0),
          };
          break;
        }
        case 'gstin_summary': {
          reportTitle = 'GSTIN-wise Reconciliation Summary';
          columns = [
            { key: 'gstin', header: 'Own GSTIN', width: 20 },
            { key: 'total_booked', header: 'Total Booked', width: 13, type: 'integer' },
            { key: 'matched_eligible', header: 'Matched Eligible', width: 15, type: 'integer' },
            { key: 'missing_in_2b', header: 'Missing in 2B', width: 14, type: 'integer' },
            { key: 'tax_at_risk_paise', header: 'Tax at Risk', width: 16, type: 'currency' },
            { key: 'value_mismatch', header: 'Value Mismatch', width: 14, type: 'integer' },
            { key: 'itc_not_available', header: 'ITC Unavail', width: 13, type: 'integer' },
            { key: 'probable_matches', header: 'Probable Match', width: 14, type: 'integer' },
          ];
          rows = db
            .prepare(
              `SELECT rr.own_gstin as gstin,
                      COUNT(*) as total_booked,
                      SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as matched_eligible,
                      SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as missing_in_2b,
                      COALESCE(SUM(CASE WHEN rr.recon_status = ? THEN b.total_tax_paise ELSE 0 END), 0) as tax_at_risk_paise,
                      SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as value_mismatch,
                      SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as itc_not_available,
                      SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as probable_matches
               FROM reconciliation_results rr
               JOIN books_invoices b ON rr.books_invoice_id = b.id
               WHERE ${scopeRR.sql}
               GROUP BY rr.own_gstin
               ORDER BY rr.own_gstin ASC`
            )
            .all(
              RECON_STATUSES.MATCHED_ITC_ELIGIBLE,
              RECON_STATUSES.MISSING_IN_2B,
              RECON_STATUSES.MISSING_IN_2B,
              RECON_STATUSES.MATCHED_VALUE_MISMATCH,
              RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE,
              RECON_STATUSES.PROBABLE_MATCH,
              ...scopeRR.args
            ) as any[];
          totalsRow = {
            gstin: 'TOTAL',
            total_booked: rows.reduce((a, r) => a + Number(r.total_booked || 0), 0),
            matched_eligible: rows.reduce((a, r) => a + Number(r.matched_eligible || 0), 0),
            missing_in_2b: rows.reduce((a, r) => a + Number(r.missing_in_2b || 0), 0),
            tax_at_risk_paise: rows.reduce((a, r) => a + Number(r.tax_at_risk_paise || 0), 0),
            value_mismatch: rows.reduce((a, r) => a + Number(r.value_mismatch || 0), 0),
            itc_not_available: rows.reduce((a, r) => a + Number(r.itc_not_available || 0), 0),
            probable_matches: rows.reduce((a, r) => a + Number(r.probable_matches || 0), 0),
          };
          break;
        }
        case 'month_summary': {
          reportTitle = 'Month-wise Reconciliation Summary';
          columns = [
            { key: 'month', header: 'Return Month', width: 16 },
            { key: 'total_booked', header: 'Total Booked', width: 14, type: 'integer' },
            { key: 'matched_eligible', header: 'Matched Eligible', width: 16, type: 'integer' },
            { key: 'missing_in_2b', header: 'Missing in 2B', width: 14, type: 'integer' },
            { key: 'tax_at_risk_paise', header: 'Tax at Risk', width: 16, type: 'currency' },
            { key: 'value_mismatch', header: 'Value Mismatch', width: 14, type: 'integer' },
            { key: 'itc_not_available', header: 'ITC Unavail', width: 13, type: 'integer' },
          ];
          rows = db
            .prepare(
              `SELECT rr.return_period as month,
                      COUNT(*) as total_booked,
                      SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as matched_eligible,
                      SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as missing_in_2b,
                      COALESCE(SUM(CASE WHEN rr.recon_status = ? THEN b.total_tax_paise ELSE 0 END), 0) as tax_at_risk_paise,
                      SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as value_mismatch,
                      SUM(CASE WHEN rr.recon_status = ? THEN 1 ELSE 0 END) as itc_not_available
               FROM reconciliation_results rr
               JOIN books_invoices b ON rr.books_invoice_id = b.id
               WHERE ${scopeRR.sql}
               GROUP BY rr.return_period, rr.period_sort
               ORDER BY rr.period_sort ASC`
            )
            .all(
              RECON_STATUSES.MATCHED_ITC_ELIGIBLE,
              RECON_STATUSES.MISSING_IN_2B,
              RECON_STATUSES.MISSING_IN_2B,
              RECON_STATUSES.MATCHED_VALUE_MISMATCH,
              RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE,
              ...scopeRR.args
            ) as any[];
          totalsRow = {
            month: 'TOTAL',
            total_booked: rows.reduce((a, r) => a + Number(r.total_booked || 0), 0),
            matched_eligible: rows.reduce((a, r) => a + Number(r.matched_eligible || 0), 0),
            missing_in_2b: rows.reduce((a, r) => a + Number(r.missing_in_2b || 0), 0),
            tax_at_risk_paise: rows.reduce((a, r) => a + Number(r.tax_at_risk_paise || 0), 0),
            value_mismatch: rows.reduce((a, r) => a + Number(r.value_mismatch || 0), 0),
            itc_not_available: rows.reduce((a, r) => a + Number(r.itc_not_available || 0), 0),
          };
          break;
        }
        case 'management_summary':
        default: {
          reportTitle = 'Management Reconciliation Summary';
          columns = [
            { key: 'category', header: 'Reconciliation Classification', width: 42 },
            { key: 'invoice_count', header: 'Invoice Count', width: 16, type: 'integer' },
            { key: 'taxable_paise', header: 'Taxable Value', width: 20, type: 'currency' },
            { key: 'tax_paise', header: 'Total GST (ITC)', width: 20, type: 'currency' },
          ];
          const statusRows = db
            .prepare(
              `SELECT rr.recon_status as category, COUNT(*) as invoice_count,
                      COALESCE(SUM(b.taxable_paise), 0) as taxable_paise,
                      COALESCE(SUM(b.total_tax_paise), 0) as tax_paise
               FROM reconciliation_results rr
               JOIN books_invoices b ON rr.books_invoice_id = b.id
               WHERE ${scopeRR.sql}
               GROUP BY rr.recon_status`
            )
            .all(...scopeRR.args) as any[];
          const g2bOnlyRow = db
            .prepare(
              `SELECT 'In GSTR-2B Only - Not Booked (Claim ITC)' as category, COUNT(*) as invoice_count,
                      COALESCE(SUM(g.taxable_paise), 0) as taxable_paise,
                      COALESCE(SUM(g.total_tax_paise), 0) as tax_paise
               FROM itc_opportunities opp
               JOIN gstr2b_invoices g ON opp.gstr2b_invoice_id = g.id
               WHERE ${scopeG.sql}`
            )
            .get(...scopeG.args) as any;
          rows = [...statusRows, g2bOnlyRow];
          totalsRow = {
            category: 'TOTAL (BOOKS + 2B ONLY)',
            invoice_count: rows.reduce((a, r) => a + Number(r.invoice_count || 0), 0),
            taxable_paise: rows.reduce((a, r) => a + Number(r.taxable_paise || 0), 0),
            tax_paise: rows.reduce((a, r) => a + Number(r.tax_paise || 0), 0),
          };
          break;
        }
      }

      const meta = {
        reportTitle,
        companyName,
        financialYear,
        gstinFilter: ownGstin,
        periodFilter: returnPeriod,
        filterSummary: `Branch: ${branchId}, GSTIN: ${ownGstin}, Period: ${returnPeriod}`,
        generatedAt,
      };

      const safeFileBase = `${reportType}_${financialYear}_${Date.now()}`;
      if (format === 'csv') {
        const buf = generateCsvReport(meta, columns, rows, totalsRow);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safeFileBase}.csv"`);
        res.send(buf);
      } else if (format === 'pdf') {
        const buf = await generatePdfReport(meta, columns, rows, totalsRow);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${safeFileBase}.pdf"`);
        res.send(buf);
      } else {
        const buf = await generateExcelReport(meta, columns, rows, totalsRow);
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${safeFileBase}.xlsx"`);
        res.send(buf);
      }
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  // =========================================================================
  // MODULE 11 & 12: AUDIT TRAIL + SQLITE BACKUP & RESTORE
  // =========================================================================
  router.get('/audit-logs', (req: Request, res: Response) => {
    const db = getDb();
    const companyId = req.query.companyId ? Number(req.query.companyId) : null;
    const action = String(req.query.action || 'ALL');
    const clauses: string[] = ['1 = 1'];
    const args: unknown[] = [];
    if (companyId) {
      clauses.push('(company_id = ? OR company_id IS NULL)');
      args.push(companyId);
    }
    if (action !== 'ALL') {
      clauses.push('action = ?');
      args.push(action);
    }
    const logs = db
      .prepare(`SELECT * FROM audit_logs WHERE ${clauses.join(' AND ')} ORDER BY id DESC LIMIT 250`)
      .all(...args);
    res.json(logs);
  });

  router.get('/backup/list', (_req: Request, res: Response) => {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM backup_history ORDER BY id DESC LIMIT 50').all();
    res.json(rows);
  });

  router.get('/backup/verify', (_req: Request, res: Response) => {
    const db = getDb();
    const check = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
    const status = check?.[0]?.integrity_check || 'unknown';
    res.json({ ok: status === 'ok', result: status });
  });

  router.post('/backup/create', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const backupDir = getBackupDir();
      const backupType = req.body?.backupType === 'auto' ? 'auto' : 'manual';
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const fileName = `gst_recon_backup_${stamp}.db`;
      const targetPath = path.resolve(backupDir, fileName);

      if (!targetPath.startsWith(path.resolve(backupDir) + path.sep)) {
        res.status(400).json({ error: 'Invalid backup path' });
        return;
      }

      await db.backup(targetPath);
      const stat = fs.statSync(targetPath);

      // Verify backup integrity
      const checkDb = new Database(targetPath, { readonly: true });
      const integrity = (checkDb.pragma('integrity_check') as Array<{ integrity_check: string }>)[0]?.integrity_check || 'failed';
      checkDb.close();

      const info = db
        .prepare('INSERT INTO backup_history (file_name, file_path, file_size_bytes, backup_type, integrity_status) VALUES (?, ?, ?, ?, ?)')
        .run(fileName, targetPath, stat.size, backupType, integrity);

      logAudit(db, {
        action: 'CREATE_BACKUP',
        entityType: 'backup_history',
        recordId: Number(info.lastInsertRowid),
        newValue: { fileName, sizeBytes: stat.size, integrity },
      });

      res.json({
        id: Number(info.lastInsertRowid),
        file_name: fileName,
        file_size_bytes: stat.size,
        integrity_status: integrity,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Backup creation failed' });
    }
  });

  router.get('/backup/download/:id', (req: Request, res: Response) => {
    const db = getDb();
    if (req.params.id === 'current') {
      const dbPath = getDbPath();
      res.download(dbPath, `gst_recon_live_${Date.now()}.db`);
      return;
    }
    const row = db.prepare('SELECT * FROM backup_history WHERE id = ?').get(Number(req.params.id)) as
      | { file_name: string; file_path: string }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Backup not found' });
      return;
    }
    const backupDir = path.resolve(getBackupDir());
    const resolved = path.resolve(row.file_path);
    if (!resolved.startsWith(backupDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Backup file missing' });
      return;
    }
    res.download(resolved, row.file_name);
  });

  router.post('/backup/restore', (req: Request, res: Response) => {
    const db = getDb();
    const { backupId, confirmOverwrite } = req.body || {};
    if (!confirmOverwrite) {
      res.status(400).json({ error: 'Explicit restore confirmation is required' });
      return;
    }
    const row = db.prepare('SELECT * FROM backup_history WHERE id = ?').get(Number(backupId)) as
      | { file_name: string; file_path: string }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Backup record not found' });
      return;
    }
    const backupDir = path.resolve(getBackupDir());
    const resolved = path.resolve(row.file_path);
    if (!resolved.startsWith(backupDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Backup file not found on disk' });
      return;
    }

    // Verify integrity of target backup before overwriting live DB
    const testConn = new Database(resolved, { readonly: true });
    const integrity = (testConn.pragma('integrity_check') as Array<{ integrity_check: string }>)[0]?.integrity_check;
    testConn.close();
    if (integrity !== 'ok') {
      res.status(400).json({ error: 'Backup file failed SQLite integrity check' });
      return;
    }

    const dbPath = getDbPath();
    db.close();
    fs.copyFileSync(resolved, dbPath);
    const freshDb = reopenDb();
    logAudit(freshDb, {
      action: 'RESTORE_BACKUP',
      entityType: 'backup_history',
      recordId: Number(backupId),
      newValue: { restoredFrom: row.file_name },
    });

    res.json({ ok: true, restoredFrom: row.file_name });
  });

  router.post('/backup/upload-restore', upload.single('file'), (req: Request, res: Response) => {
    if (!req.file || req.body?.confirmOverwrite !== 'true') {
      res.status(400).json({ error: 'Backup file and explicit confirmation are required' });
      return;
    }
    const backupDir = path.resolve(getBackupDir());
    const tempName = `uploaded_restore_${Date.now()}.db`;
    const tempPath = path.resolve(backupDir, tempName);
    if (!tempPath.startsWith(backupDir + path.sep)) {
      res.status(400).json({ error: 'Invalid file path' });
      return;
    }

    fs.writeFileSync(tempPath, req.file.buffer);
    try {
      const testConn = new Database(tempPath, { readonly: true });
      const integrity = (testConn.pragma('integrity_check') as Array<{ integrity_check: string }>)[0]?.integrity_check;
      const tables = testConn
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='books_invoices'")
        .get();
      testConn.close();
      if (integrity !== 'ok' || !tables) {
        fs.unlinkSync(tempPath);
        res.status(400).json({ error: 'Uploaded file is not a valid GST Recon SQLite database' });
        return;
      }

      const db = getDb();
      const dbPath = getDbPath();
      db.close();
      fs.copyFileSync(tempPath, dbPath);
      const freshDb = reopenDb();
      freshDb
        .prepare('INSERT INTO backup_history (file_name, file_path, file_size_bytes, backup_type, integrity_status) VALUES (?, ?, ?, ?, ?)')
        .run(tempName, tempPath, req.file.size, 'uploaded_restore', 'ok');
      logAudit(freshDb, {
        action: 'RESTORE_UPLOADED_BACKUP',
        entityType: 'backup_history',
        recordId: tempName,
        newValue: { fileName: req.file.originalname },
      });
      res.json({ ok: true });
    } catch (err) {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
      res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed' });
    }
  });

  return router;
}
