import Database from 'better-sqlite3';
import {
  BooksInvoiceRecord,
  Gstr2bInvoiceRecord,
  ManualOverrideRecord,
  RECON_STATUSES,
} from '../src/shared/types';
import { runReconciliationEngine } from '../src/shared/reconEngine';
import { generateVendorFollowUpMessage } from '../src/shared/gstRules';
import { logAudit } from './db';

export function executeReconciliation(
  db: Database.Database,
  params: {
    companyId: number;
    financialYear: string;
    runBy?: string;
  }
) {
  const { companyId, financialYear, runBy = 'Accounts User' } = params;

  const settingsRow = db
    .prepare('SELECT tolerance_paise FROM application_settings WHERE id = 1')
    .get() as { tolerance_paise: number } | undefined;
  const tolerancePaise = settingsRow?.tolerance_paise ?? 100;

  const booksInvoices = db
    .prepare(
      `SELECT * FROM books_invoices WHERE company_id = ? AND financial_year = ? ORDER BY period_sort ASC, invoice_date ASC, id ASC`
    )
    .all(companyId, financialYear) as BooksInvoiceRecord[];

  const gstr2bInvoices = db
    .prepare(
      `SELECT * FROM gstr2b_invoices WHERE company_id = ? AND financial_year = ? ORDER BY period_sort ASC, invoice_date ASC, id ASC`
    )
    .all(companyId, financialYear) as Gstr2bInvoiceRecord[];

  const overrides = db
    .prepare(
      `SELECT * FROM manual_match_overrides WHERE company_id = ? ORDER BY id ASC`
    )
    .all(companyId) as ManualOverrideRecord[];

  // Preserve existing user remarks on reconciliation_results
  const existingRemarkRows = db
    .prepare(
      `SELECT books_invoice_id, user_remarks FROM reconciliation_results WHERE company_id = ? AND financial_year = ? AND user_remarks != ''`
    )
    .all(companyId, financialYear) as Array<{ books_invoice_id: number; user_remarks: string }>;
  const existingRemarks = new Map<number, string>();
  for (const r of existingRemarkRows) {
    existingRemarks.set(r.books_invoice_id, r.user_remarks);
  }

  const output = runReconciliationEngine({
    booksInvoices,
    gstr2bInvoices,
    overrides,
    tolerancePaise,
    existingRemarks,
  });

  const booksById = new Map<number, BooksInvoiceRecord>(booksInvoices.map((b) => [b.id, b]));

  const tx = db.transaction(() => {
    // Clear previous run results for this company + FY
    db.prepare(`DELETE FROM reconciliation_results WHERE company_id = ? AND financial_year = ?`).run(
      companyId,
      financialYear
    );

    const runInsert = db
      .prepare(
        `INSERT INTO reconciliation_runs (
          company_id, financial_year, tolerance_paise, total_books, total_gstr2b,
          matched_eligible, value_mismatch, itc_not_available, probable_match,
          gstin_mismatch, missing_in_2b, gstr2b_only_count, run_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        companyId,
        financialYear,
        tolerancePaise,
        output.stats.totalBooks,
        output.stats.totalGstr2b,
        output.stats.matchedEligible,
        output.stats.valueMismatch,
        output.stats.itcNotAvailable,
        output.stats.probableMatch,
        output.stats.gstinMismatch,
        output.stats.missingIn2b,
        output.stats.gstr2bOnlyCount,
        runBy
      );

    const runId = Number(runInsert.lastInsertRowid);

    const insertResult = db.prepare(`
      INSERT INTO reconciliation_results (
        run_id, company_id, financial_year, books_invoice_id, gstr2b_invoice_id,
        own_gstin, return_period, period_sort, exact_match_flag, probable_match_flag,
        gstin_mismatch_flag, multiple_candidates_flag, duplicate_invoice_flag,
        candidate_gstr2b_ids, taxable_variance_paise, tax_variance_paise,
        recon_status, gstr2b_remarks, follow_up_flag, sequential_rank,
        match_stage, user_remarks
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const r of output.results) {
      insertResult.run(
        runId,
        r.company_id,
        r.financial_year,
        r.books_invoice_id,
        r.gstr2b_invoice_id,
        r.own_gstin,
        r.return_period,
        r.period_sort,
        r.exact_match_flag ? 1 : 0,
        r.probable_match_flag ? 1 : 0,
        r.gstin_mismatch_flag ? 1 : 0,
        r.multiple_candidates_flag ? 1 : 0,
        r.duplicate_invoice_flag ? 1 : 0,
        JSON.stringify(r.candidate_gstr2b_ids),
        r.taxable_variance_paise,
        r.tax_variance_paise,
        r.recon_status,
        r.gstr2b_remarks,
        r.follow_up_flag ? 1 : 0,
        r.sequential_rank,
        r.match_stage,
        r.user_remarks || ''
      );
    }

    // Sync GSTR-2B Only (ITC Opportunities) while preserving verification_status and status_history
    const g2bOnlyIds = new Set(output.gstr2bOnly.map((o) => o.gstr2b_invoice_id));
    const existingOppRows = db
      .prepare(`SELECT gstr2b_invoice_id FROM itc_opportunities WHERE company_id = ?`)
      .all(companyId) as Array<{ gstr2b_invoice_id: number }>;
    for (const row of existingOppRows) {
      if (!g2bOnlyIds.has(row.gstr2b_invoice_id)) {
        // Check if this gstr2b_invoice belongs to this FY before removing
        const g2bRow = db
          .prepare(`SELECT financial_year FROM gstr2b_invoices WHERE id = ?`)
          .get(row.gstr2b_invoice_id) as { financial_year: string } | undefined;
        if (!g2bRow || g2bRow.financial_year === financialYear) {
          db.prepare(`DELETE FROM itc_opportunities WHERE company_id = ? AND gstr2b_invoice_id = ?`).run(
            companyId,
            row.gstr2b_invoice_id
          );
        }
      }
    }

    const upsertOpp = db.prepare(`
      INSERT INTO itc_opportunities (
        run_id, company_id, gstr2b_invoice_id, own_gstin, return_period, period_sort,
        suggested_action, follow_up_flag, sequential_rank, verification_status, status_history
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending Verification', ?)
      ON CONFLICT(company_id, gstr2b_invoice_id) DO UPDATE SET
        run_id = excluded.run_id,
        own_gstin = excluded.own_gstin,
        return_period = excluded.return_period,
        period_sort = excluded.period_sort,
        suggested_action = excluded.suggested_action,
        follow_up_flag = excluded.follow_up_flag,
        sequential_rank = excluded.sequential_rank,
        updated_at = datetime('now')
    `);

    for (const opp of output.gstr2bOnly) {
      const initialHistory = JSON.stringify([
        {
          status: 'Pending Verification',
          at: new Date().toISOString(),
          by: runBy,
          remarks: 'Identified during reconciliation run',
        },
      ]);
      upsertOpp.run(
        runId,
        opp.company_id,
        opp.gstr2b_invoice_id,
        opp.own_gstin,
        opp.return_period,
        opp.period_sort,
        opp.suggested_action,
        opp.follow_up_flag ? 1 : 0,
        opp.sequential_rank,
        initialHistory
      );
    }

    // Sync Vendor Follow-ups for Missing in GSTR-2B while preserving existing follow-up progress
    const missingBookIds = new Set(
      output.results
        .filter((r) => r.recon_status === RECON_STATUSES.MISSING_IN_2B)
        .map((r) => r.books_invoice_id)
    );

    const existingFollowups = db
      .prepare(`SELECT books_invoice_id FROM vendor_followups WHERE company_id = ?`)
      .all(companyId) as Array<{ books_invoice_id: number }>;

    for (const f of existingFollowups) {
      if (!missingBookIds.has(f.books_invoice_id)) {
        const bRow = db
          .prepare(`SELECT financial_year FROM books_invoices WHERE id = ?`)
          .get(f.books_invoice_id) as { financial_year: string } | undefined;
        if (!bRow || bRow.financial_year === financialYear) {
          db.prepare(`DELETE FROM vendor_followups WHERE company_id = ? AND books_invoice_id = ?`).run(
            companyId,
            f.books_invoice_id
          );
        }
      }
    }

    const upsertFollowup = db.prepare(`
      INSERT INTO vendor_followups (
        company_id, books_invoice_id, own_gstin, return_period, period_sort, suggested_message
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(company_id, books_invoice_id) DO UPDATE SET
        own_gstin = excluded.own_gstin,
        return_period = excluded.return_period,
        period_sort = excluded.period_sort,
        suggested_message = excluded.suggested_message,
        updated_at = datetime('now')
    `);

    for (const bookId of missingBookIds) {
      const b = booksById.get(bookId);
      if (!b) continue;
      const msg = generateVendorFollowUpMessage({
        vendorName: b.vendor_name,
        vendorGstin: b.vendor_gstin,
        invoiceNo: b.invoice_no,
        invoiceDate: b.invoice_date,
        month: b.return_period,
        taxPaise: b.total_tax_paise,
      });
      upsertFollowup.run(companyId, b.id, b.own_gstin, b.return_period, b.period_sort, msg);
    }

    logAudit(db, {
      companyId,
      userName: runBy,
      action: 'RUN_RECONCILIATION',
      entityType: 'reconciliation_runs',
      recordId: runId,
      newValue: output.stats,
    });

    return { runId, stats: output.stats };
  });

  return tx();
}
