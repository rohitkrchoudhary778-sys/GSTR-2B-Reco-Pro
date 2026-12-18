import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

// Isolate integration DB to a temp directory
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gst-recon-test-'));
process.env.GST_DATA_DIR = tmpDir;

import { getDb, getDbPath, getBackupDir, reopenDb } from './db';
import { seedInitialDataIfEmpty } from './seed';
import { executeReconciliation } from './reconService';
import { RECON_STATUSES } from '../src/shared/types';

test('Scenarios 29, 30, 32: SQLite seed, reconciliation rerun, tolerance recalculation, and backup/restore integrity', async () => {
  const db = getDb();
  seedInitialDataIfEmpty(db);

  // Verify initial seeded reconciliation produced all 6 classifications + GSTR-2B-only
  const runs = db.prepare('SELECT * FROM reconciliation_runs').all() as any[];
  assert.equal(runs.length, 1);
  assert.equal(runs[0].total_books, 20);
  assert.equal(runs[0].total_gstr2b, 20);
  assert.equal(runs[0].matched_eligible, 9);
  assert.equal(runs[0].value_mismatch, 3);
  assert.equal(runs[0].itc_not_available, 2);
  assert.equal(runs[0].probable_match, 2);
  assert.equal(runs[0].gstin_mismatch, 1);
  assert.equal(runs[0].missing_in_2b, 3);
  assert.equal(runs[0].gstr2b_only_count, 3);

  // Scenario 29: Tighten tolerance from Rs 1.00 (100p) to Rs 0.25 (25p) -> SAS-2026-0891 had 0.40 diff so it flips to Value Mismatch
  db.prepare('UPDATE application_settings SET tolerance_paise = 25 WHERE id = 1').run();
  const rerun = executeReconciliation(db, { companyId: 1, financialYear: '2026-27', runBy: 'Test Tolerance' });
  assert.equal(rerun.stats.matchedEligible, 8);
  assert.equal(rerun.stats.valueMismatch, 4);

  // Restore tolerance back to Rs 1.00
  db.prepare('UPDATE application_settings SET tolerance_paise = 100 WHERE id = 1').run();
  const rerun2 = executeReconciliation(db, { companyId: 1, financialYear: '2026-27', runBy: 'Restore Tolerance' });
  assert.equal(rerun2.stats.matchedEligible, 9);

  // Scenario 32: Create SQLite backup, mutate live DB, verify restore brings back exact state
  const backupFile = path.join(getBackupDir(), 'test_backup.db');
  await db.backup(backupFile);
  assert.equal(fs.existsSync(backupFile), true);

  // Mutate live DB (delete all vendor_followups)
  db.prepare('DELETE FROM vendor_followups').run();
  const afterDelete = db.prepare('SELECT COUNT(*) as cnt FROM vendor_followups').get() as { cnt: number };
  assert.equal(afterDelete.cnt, 0);

  // Restore from backup
  const dbPath = getDbPath();
  db.close();
  fs.copyFileSync(backupFile, dbPath);
  const restoredDb = reopenDb();
  const integrity = (restoredDb.pragma('integrity_check') as Array<{ integrity_check: string }>)[0]?.integrity_check;
  assert.equal(integrity, 'ok');

  const afterRestore = restoredDb.prepare('SELECT COUNT(*) as cnt FROM vendor_followups').get() as { cnt: number };
  assert.equal(afterRestore.cnt, 3);

  const missingCheck = restoredDb
    .prepare('SELECT COUNT(*) as cnt FROM reconciliation_results WHERE recon_status = ?')
    .get(RECON_STATUSES.MISSING_IN_2B) as { cnt: number };
  assert.equal(missingCheck.cnt, 3);

  restoredDb.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
