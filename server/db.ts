import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { DEFAULT_NORMALISATION_RULES } from '../src/shared/types';

function getDataDir(): string {
  return process.env.GST_DATA_DIR
    ? path.resolve(process.env.GST_DATA_DIR)
    : path.resolve(process.cwd(), 'data');
}

export function getDbPath(): string {
  return path.join(getDataDir(), 'gst_recon.db');
}

export function getBackupDir(): string {
  return path.join(getDataDir(), 'backups');
}

export function ensureDirectories() {
  const dataDir = getDataDir();
  const backupDir = getBackupDir();
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
}

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;
  ensureDirectories();
  const db = new Database(getDbPath());
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  initializeSchema(db);
  dbInstance = db;
  return db;
}

export function reopenDb(): Database.Database {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore close errors
    }
    dbInstance = null;
  }
  return getDb();
}

export function initializeSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_name TEXT NOT NULL,
      company_code TEXT NOT NULL UNIQUE,
      address TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS branch_master (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_name TEXT NOT NULL,
      branch_location TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS gstin_master (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      branch_id INTEGER REFERENCES branch_master(id) ON DELETE SET NULL,
      gstin TEXT NOT NULL,
      state_name TEXT NOT NULL DEFAULT '',
      state_code TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, gstin)
    );

    CREATE TABLE IF NOT EXISTS financial_years (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      fy_label TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(company_id, fy_label)
    );

    CREATE TABLE IF NOT EXISTS import_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      financial_year TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK(source_type IN ('books', 'gstr2b')),
      file_name TEXT NOT NULL,
      file_hash TEXT NOT NULL DEFAULT '',
      total_rows INTEGER NOT NULL DEFAULT 0,
      valid_rows INTEGER NOT NULL DEFAULT 0,
      invalid_rows INTEGER NOT NULL DEFAULT 0,
      duplicate_rows INTEGER NOT NULL DEFAULT 0,
      imported_rows INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'completed',
      imported_by TEXT NOT NULL DEFAULT 'System User',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS import_column_mappings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      template_name TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK(source_type IN ('books', 'gstr2b')),
      mapping_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, template_name, source_type)
    );

    CREATE TABLE IF NOT EXISTS books_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      batch_id INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
      financial_year TEXT NOT NULL,
      own_gstin TEXT NOT NULL,
      return_period TEXT NOT NULL,
      period_sort TEXT NOT NULL DEFAULT '9999-99',
      vendor_name TEXT NOT NULL,
      vendor_gstin TEXT NOT NULL,
      invoice_no TEXT NOT NULL,
      invoice_date TEXT NOT NULL,
      taxable_paise INTEGER NOT NULL,
      igst_paise INTEGER NOT NULL DEFAULT 0,
      cgst_paise INTEGER NOT NULL DEFAULT 0,
      sgst_paise INTEGER NOT NULL DEFAULT 0,
      cess_paise INTEGER NOT NULL DEFAULT 0,
      total_tax_paise INTEGER NOT NULL DEFAULT 0,
      invoice_value_paise INTEGER NOT NULL DEFAULT 0,
      normalised_invoice_no TEXT NOT NULL,
      key1 TEXT NOT NULL,
      key2 TEXT NOT NULL,
      key3 TEXT NOT NULL,
      source_row_no INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS gstr2b_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      batch_id INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
      financial_year TEXT NOT NULL,
      own_gstin TEXT NOT NULL,
      return_period TEXT NOT NULL,
      period_sort TEXT NOT NULL DEFAULT '9999-99',
      supplier_name TEXT NOT NULL,
      supplier_gstin TEXT NOT NULL,
      invoice_no TEXT NOT NULL,
      invoice_date TEXT NOT NULL,
      taxable_paise INTEGER NOT NULL,
      igst_paise INTEGER NOT NULL DEFAULT 0,
      cgst_paise INTEGER NOT NULL DEFAULT 0,
      sgst_paise INTEGER NOT NULL DEFAULT 0,
      cess_paise INTEGER NOT NULL DEFAULT 0,
      total_tax_paise INTEGER NOT NULL DEFAULT 0,
      invoice_value_paise INTEGER NOT NULL DEFAULT 0,
      itc_availability TEXT NOT NULL DEFAULT 'Yes' CHECK(itc_availability IN ('Yes', 'No')),
      itc_reason TEXT NOT NULL DEFAULT '',
      normalised_invoice_no TEXT NOT NULL,
      key1 TEXT NOT NULL,
      key2 TEXT NOT NULL,
      key3 TEXT NOT NULL,
      source_row_no INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reconciliation_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      financial_year TEXT NOT NULL,
      tolerance_paise INTEGER NOT NULL,
      total_books INTEGER NOT NULL DEFAULT 0,
      total_gstr2b INTEGER NOT NULL DEFAULT 0,
      matched_eligible INTEGER NOT NULL DEFAULT 0,
      value_mismatch INTEGER NOT NULL DEFAULT 0,
      itc_not_available INTEGER NOT NULL DEFAULT 0,
      probable_match INTEGER NOT NULL DEFAULT 0,
      gstin_mismatch INTEGER NOT NULL DEFAULT 0,
      missing_in_2b INTEGER NOT NULL DEFAULT 0,
      gstr2b_only_count INTEGER NOT NULL DEFAULT 0,
      run_by TEXT NOT NULL DEFAULT 'System User',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reconciliation_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id INTEGER NOT NULL REFERENCES reconciliation_runs(id) ON DELETE CASCADE,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      financial_year TEXT NOT NULL,
      books_invoice_id INTEGER NOT NULL REFERENCES books_invoices(id) ON DELETE CASCADE,
      gstr2b_invoice_id INTEGER REFERENCES gstr2b_invoices(id) ON DELETE SET NULL,
      own_gstin TEXT NOT NULL,
      return_period TEXT NOT NULL,
      period_sort TEXT NOT NULL DEFAULT '9999-99',
      exact_match_flag INTEGER NOT NULL DEFAULT 0,
      probable_match_flag INTEGER NOT NULL DEFAULT 0,
      gstin_mismatch_flag INTEGER NOT NULL DEFAULT 0,
      multiple_candidates_flag INTEGER NOT NULL DEFAULT 0,
      duplicate_invoice_flag INTEGER NOT NULL DEFAULT 0,
      candidate_gstr2b_ids TEXT NOT NULL DEFAULT '[]',
      taxable_variance_paise INTEGER NOT NULL DEFAULT 0,
      tax_variance_paise INTEGER NOT NULL DEFAULT 0,
      recon_status TEXT NOT NULL,
      gstr2b_remarks TEXT NOT NULL DEFAULT '',
      follow_up_flag INTEGER NOT NULL DEFAULT 0,
      sequential_rank INTEGER NOT NULL DEFAULT 0,
      match_stage TEXT NOT NULL DEFAULT 'unmatched',
      user_remarks TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS manual_match_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      books_invoice_id INTEGER NOT NULL REFERENCES books_invoices(id) ON DELETE CASCADE,
      gstr2b_invoice_id INTEGER REFERENCES gstr2b_invoices(id) ON DELETE SET NULL,
      action_type TEXT NOT NULL CHECK(action_type IN ('manual_match', 'manual_unmatch', 'approve_probable', 'reject_probable')),
      performed_by TEXT NOT NULL DEFAULT 'Accounts User',
      performed_at TEXT NOT NULL DEFAULT (datetime('now')),
      remarks TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS itc_opportunities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id INTEGER NOT NULL REFERENCES reconciliation_runs(id) ON DELETE CASCADE,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      gstr2b_invoice_id INTEGER NOT NULL REFERENCES gstr2b_invoices(id) ON DELETE CASCADE,
      own_gstin TEXT NOT NULL,
      return_period TEXT NOT NULL,
      period_sort TEXT NOT NULL DEFAULT '9999-99',
      suggested_action TEXT NOT NULL,
      follow_up_flag INTEGER NOT NULL DEFAULT 1,
      sequential_rank INTEGER NOT NULL DEFAULT 0,
      verification_status TEXT NOT NULL DEFAULT 'Pending Verification',
      user_remarks TEXT NOT NULL DEFAULT '',
      status_history TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, gstr2b_invoice_id)
    );

    CREATE TABLE IF NOT EXISTS vendor_followups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      books_invoice_id INTEGER NOT NULL REFERENCES books_invoices(id) ON DELETE CASCADE,
      own_gstin TEXT NOT NULL,
      return_period TEXT NOT NULL,
      period_sort TEXT NOT NULL DEFAULT '9999-99',
      suggested_message TEXT NOT NULL,
      followup_status TEXT NOT NULL DEFAULT 'Pending',
      last_followup_date TEXT,
      next_followup_date TEXT,
      vendor_response TEXT NOT NULL DEFAULT '',
      internal_remarks TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(company_id, books_invoice_id)
    );

    CREATE TABLE IF NOT EXISTS vendor_responses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      followup_id INTEGER NOT NULL REFERENCES vendor_followups(id) ON DELETE CASCADE,
      response_date TEXT NOT NULL DEFAULT (datetime('now')),
      channel TEXT NOT NULL DEFAULT 'Email',
      summary TEXT NOT NULL,
      recorded_by TEXT NOT NULL DEFAULT 'Accounts User'
    );

    CREATE TABLE IF NOT EXISTS application_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      tolerance_paise INTEGER NOT NULL DEFAULT 100,
      normalisation_rules_json TEXT NOT NULL,
      default_financial_year TEXT NOT NULL DEFAULT '2026-27',
      default_currency TEXT NOT NULL DEFAULT 'INR',
      date_format TEXT NOT NULL DEFAULT 'DD-MM-YYYY',
      number_format TEXT NOT NULL DEFAULT 'indian',
      default_gstin TEXT NOT NULL DEFAULT '',
      theme_preference TEXT NOT NULL DEFAULT 'light',
      auto_backup_enabled INTEGER NOT NULL DEFAULT 1,
      backup_location TEXT NOT NULL DEFAULT './data/backups',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER,
      user_name TEXT NOT NULL DEFAULT 'Accounts User',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL DEFAULT '',
      record_id TEXT NOT NULL DEFAULT '',
      old_value TEXT NOT NULL DEFAULT '',
      new_value TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS backup_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_size_bytes INTEGER NOT NULL DEFAULT 0,
      backup_type TEXT NOT NULL DEFAULT 'manual',
      integrity_status TEXT NOT NULL DEFAULT 'ok',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Performance indexes for 100k+ invoice reconciliation and filtering
    CREATE INDEX IF NOT EXISTS idx_books_company_fy ON books_invoices(company_id, financial_year);
    CREATE INDEX IF NOT EXISTS idx_books_own_gstin ON books_invoices(own_gstin);
    CREATE INDEX IF NOT EXISTS idx_books_vendor_gstin ON books_invoices(vendor_gstin);
    CREATE INDEX IF NOT EXISTS idx_books_inv_no ON books_invoices(invoice_no);
    CREATE INDEX IF NOT EXISTS idx_books_norm_inv ON books_invoices(normalised_invoice_no);
    CREATE INDEX IF NOT EXISTS idx_books_date ON books_invoices(invoice_date);
    CREATE INDEX IF NOT EXISTS idx_books_period ON books_invoices(return_period);
    CREATE INDEX IF NOT EXISTS idx_books_key1 ON books_invoices(own_gstin, key1);

    CREATE INDEX IF NOT EXISTS idx_g2b_company_fy ON gstr2b_invoices(company_id, financial_year);
    CREATE INDEX IF NOT EXISTS idx_g2b_own_gstin ON gstr2b_invoices(own_gstin);
    CREATE INDEX IF NOT EXISTS idx_g2b_sup_gstin ON gstr2b_invoices(supplier_gstin);
    CREATE INDEX IF NOT EXISTS idx_g2b_inv_no ON gstr2b_invoices(invoice_no);
    CREATE INDEX IF NOT EXISTS idx_g2b_norm_inv ON gstr2b_invoices(normalised_invoice_no);
    CREATE INDEX IF NOT EXISTS idx_g2b_date ON gstr2b_invoices(invoice_date);
    CREATE INDEX IF NOT EXISTS idx_g2b_period ON gstr2b_invoices(return_period);
    CREATE INDEX IF NOT EXISTS idx_g2b_key1 ON gstr2b_invoices(own_gstin, key1);

    CREATE INDEX IF NOT EXISTS idx_recon_company_fy ON reconciliation_results(company_id, financial_year);
    CREATE INDEX IF NOT EXISTS idx_recon_status ON reconciliation_results(recon_status);
    CREATE INDEX IF NOT EXISTS idx_recon_gstin_period ON reconciliation_results(own_gstin, return_period);
    CREATE INDEX IF NOT EXISTS idx_recon_book_id ON reconciliation_results(books_invoice_id);
    CREATE INDEX IF NOT EXISTS idx_recon_g2b_id ON reconciliation_results(gstr2b_invoice_id);

    CREATE INDEX IF NOT EXISTS idx_itc_opp_company ON itc_opportunities(company_id, verification_status);
    CREATE INDEX IF NOT EXISTS idx_followups_company ON vendor_followups(company_id, followup_status);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
  `);

  // Ensure default settings row exists
  const settingsCount = db.prepare('SELECT COUNT(*) as cnt FROM application_settings').get() as { cnt: number };
  if (settingsCount.cnt === 0) {
    db.prepare(`
      INSERT INTO application_settings (id, tolerance_paise, normalisation_rules_json, default_financial_year, backup_location)
      VALUES (1, 100, ?, '2026-27', ?)
    `).run(JSON.stringify(DEFAULT_NORMALISATION_RULES), getBackupDir());
  }
}

export function logAudit(
  db: Database.Database,
  params: {
    companyId?: number | null;
    userName?: string;
    action: string;
    entityType: string;
    recordId: string | number;
    oldValue?: unknown;
    newValue?: unknown;
  }
): void {
  db.prepare(`
    INSERT INTO audit_logs (company_id, user_name, action, entity_type, record_id, old_value, new_value)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.companyId ?? null,
    params.userName || 'Accounts User',
    params.action,
    params.entityType,
    String(params.recordId),
    params.oldValue !== undefined ? (typeof params.oldValue === 'string' ? params.oldValue : JSON.stringify(params.oldValue)) : '',
    params.newValue !== undefined ? (typeof params.newValue === 'string' ? params.newValue : JSON.stringify(params.newValue)) : ''
  );
}
