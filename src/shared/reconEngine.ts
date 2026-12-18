import {
  BooksInvoiceRecord,
  Gstr2bInvoiceRecord,
  ManualOverrideRecord,
  RECON_STATUSES,
  ReconStatus,
  ReconciliationResultOutput,
} from './types';
import { buildMatchingKeys } from './gstRules';

export interface ReconcileInput {
  booksInvoices: BooksInvoiceRecord[];
  gstr2bInvoices: Gstr2bInvoiceRecord[];
  overrides: ManualOverrideRecord[];
  tolerancePaise: number;
  /** Optional existing remarks keyed by books_invoice_id */
  existingRemarks?: Map<number, string>;
}

export interface Gstr2bOnlyOutput {
  gstr2b_invoice_id: number;
  company_id: number;
  own_gstin: string;
  return_period: string;
  period_sort: string;
  suggested_action: string;
  follow_up_flag: boolean;
  sequential_rank: number;
}

export interface ReconcileOutput {
  results: ReconciliationResultOutput[];
  gstr2bOnly: Gstr2bOnlyOutput[];
  stats: {
    totalBooks: number;
    totalGstr2b: number;
    matchedEligible: number;
    valueMismatch: number;
    itcNotAvailable: number;
    probableMatch: number;
    gstinMismatch: number;
    missingIn2b: number;
    gstr2bOnlyCount: number;
  };
}

export const GSTR2B_ONLY_SUGGESTED_ACTION =
  'Verify the invoice against the physical/e-invoice copy. If the invoice is valid and has not been booked, pass the purchase entry, subject to applicable GST eligibility conditions and statutory time limits.';

function evaluateConfirmedMatchStatus(
  books: BooksInvoiceRecord,
  g2b: Gstr2bInvoiceRecord,
  tolerancePaise: number
): {
  status: ReconStatus;
  taxableVariancePaise: number;
  taxVariancePaise: number;
  gstr2bRemarks: string;
  followUpFlag: boolean;
} {
  const taxableVariancePaise = books.taxable_paise - g2b.taxable_paise;
  const taxVariancePaise = books.total_tax_paise - g2b.total_tax_paise;
  const withinTolerance =
    Math.abs(taxableVariancePaise) <= tolerancePaise &&
    Math.abs(taxVariancePaise) <= tolerancePaise;

  if (!withinTolerance) {
    const parts: string[] = [];
    if (Math.abs(taxableVariancePaise) > tolerancePaise) {
      parts.push(`Taxable diff: ${(taxableVariancePaise / 100).toFixed(2)}`);
    }
    if (Math.abs(taxVariancePaise) > tolerancePaise) {
      parts.push(`Tax diff: ${(taxVariancePaise / 100).toFixed(2)}`);
    }
    return {
      status: RECON_STATUSES.MATCHED_VALUE_MISMATCH,
      taxableVariancePaise,
      taxVariancePaise,
      gstr2bRemarks: `Value variance exceeds tolerance (${parts.join(', ')})`,
      followUpFlag: true,
    };
  }

  if (g2b.itc_availability === 'No') {
    return {
      status: RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE,
      taxableVariancePaise,
      taxVariancePaise,
      gstr2bRemarks: g2b.itc_reason
        ? `ITC Unavailable in 2B: ${g2b.itc_reason}`
        : 'ITC marked Not Available in GSTR-2B',
      followUpFlag: true,
    };
  }

  return {
    status: RECON_STATUSES.MATCHED_ITC_ELIGIBLE,
    taxableVariancePaise,
    taxVariancePaise,
    gstr2bRemarks: 'Cleanly matched within tolerance; ITC Available in 2B',
    followUpFlag: false,
  };
}

/**
 * High-performance O(N) hash-indexed GSTR-2B vs Books reconciliation engine.
 * Guarantees 1-to-1 invoice pairing, integer paise arithmetic, and full override support.
 */
export function runReconciliationEngine(input: ReconcileInput): ReconcileOutput {
  const { booksInvoices, gstr2bInvoices, overrides, tolerancePaise, existingRemarks } = input;

  // Build fast lookup indexes for GSTR-2B scoped by own_gstin
  const g2bById = new Map<number, Gstr2bInvoiceRecord>();
  const g2bByKey1 = new Map<string, Gstr2bInvoiceRecord[]>();
  const g2bByKey2 = new Map<string, Gstr2bInvoiceRecord[]>();
  const g2bByKey3 = new Map<string, Gstr2bInvoiceRecord[]>();

  // Track duplicate counts on both sides
  const booksKey1Counts = new Map<string, number>();
  const g2bKey1Counts = new Map<string, number>();

  for (const b of booksInvoices) {
    const k1Scope = `${b.own_gstin}|${b.key1}`;
    booksKey1Counts.set(k1Scope, (booksKey1Counts.get(k1Scope) || 0) + 1);
  }

  for (const g of gstr2bInvoices) {
    g2bById.set(g.id, g);
    const keys = buildMatchingKeys(
      g.supplier_gstin,
      g.normalised_invoice_no,
      g.invoice_date,
      g.taxable_paise
    );
    const k1Scope = `${g.own_gstin}|${g.key1 || keys.key1}`;
    const k2Scope = `${g.own_gstin}|${g.key2 || keys.key2}`;
    const k3Scope = `${g.own_gstin}|${g.key3 || keys.key3}`;

    g2bKey1Counts.set(k1Scope, (g2bKey1Counts.get(k1Scope) || 0) + 1);

    if (!g2bByKey1.has(k1Scope)) g2bByKey1.set(k1Scope, []);
    g2bByKey1.get(k1Scope)!.push(g);

    if (!g2bByKey2.has(k2Scope)) g2bByKey2.set(k2Scope, []);
    g2bByKey2.get(k2Scope)!.push(g);

    if (!g2bByKey3.has(k3Scope)) g2bByKey3.set(k3Scope, []);
    g2bByKey3.get(k3Scope)!.push(g);
  }

  // Index overrides by books_invoice_id (latest override wins)
  const latestOverrideByBook = new Map<number, ManualOverrideRecord>();
  const rejectedProbablePairs = new Set<string>();
  for (const ov of overrides) {
    if (ov.action_type === 'reject_probable' && ov.gstr2b_invoice_id) {
      rejectedProbablePairs.add(`${ov.books_invoice_id}|${ov.gstr2b_invoice_id}`);
    } else {
      latestOverrideByBook.set(ov.books_invoice_id, ov);
    }
  }

  const claimedBooksIds = new Set<number>();
  const claimedG2bIds = new Set<number>();
  const resultsByBookId = new Map<number, ReconciliationResultOutput>();

  const makeEmptyResult = (
    b: BooksInvoiceRecord,
    status: ReconStatus,
    stage: ReconciliationResultOutput['match_stage'],
    remarks: string,
    extra?: Partial<ReconciliationResultOutput>
  ): ReconciliationResultOutput => ({
    books_invoice_id: b.id,
    gstr2b_invoice_id: null,
    company_id: b.company_id,
    financial_year: b.financial_year,
    own_gstin: b.own_gstin,
    return_period: b.return_period,
    period_sort: b.period_sort,
    exact_match_flag: false,
    probable_match_flag: false,
    gstin_mismatch_flag: false,
    multiple_candidates_flag: false,
    duplicate_invoice_flag: (booksKey1Counts.get(`${b.own_gstin}|${b.key1}`) || 0) > 1,
    candidate_gstr2b_ids: [],
    taxable_variance_paise: b.taxable_paise,
    tax_variance_paise: b.total_tax_paise,
    recon_status: status,
    gstr2b_remarks: remarks,
    follow_up_flag: status !== RECON_STATUSES.MATCHED_ITC_ELIGIBLE,
    sequential_rank: 0,
    match_stage: stage,
    user_remarks: existingRemarks?.get(b.id) || '',
    ...extra,
  });

  // PASS 0: Process explicit manual overrides (manual_match, approve_probable, manual_unmatch)
  for (const b of booksInvoices) {
    const ov = latestOverrideByBook.get(b.id);
    if (!ov) continue;

    if (ov.action_type === 'manual_unmatch') {
      claimedBooksIds.add(b.id);
      resultsByBookId.set(
        b.id,
        makeEmptyResult(
          b,
          RECON_STATUSES.MISSING_IN_2B,
          'manual',
          ov.remarks ? `Manually unmatched (${ov.remarks})` : 'Manually unmatched by user',
          { user_remarks: ov.remarks || existingRemarks?.get(b.id) || '' }
        )
      );
      continue;
    }

    if (
      (ov.action_type === 'manual_match' || ov.action_type === 'approve_probable') &&
      ov.gstr2b_invoice_id &&
      !claimedG2bIds.has(ov.gstr2b_invoice_id)
    ) {
      const g2b = g2bById.get(ov.gstr2b_invoice_id);
      if (g2b) {
        claimedBooksIds.add(b.id);
        claimedG2bIds.add(g2b.id);
        const evalRes = evaluateConfirmedMatchStatus(b, g2b, tolerancePaise);
        resultsByBookId.set(
          b.id,
          makeEmptyResult(b, evalRes.status, 'manual', `${evalRes.gstr2bRemarks} (${ov.action_type === 'approve_probable' ? 'Approved probable match' : 'Manually matched'})`, {
            gstr2b_invoice_id: g2b.id,
            exact_match_flag: true,
            probable_match_flag: false,
            gstin_mismatch_flag: b.vendor_gstin !== g2b.supplier_gstin,
            taxable_variance_paise: evalRes.taxableVariancePaise,
            tax_variance_paise: evalRes.taxVariancePaise,
            follow_up_flag: evalRes.followUpFlag,
            user_remarks: ov.remarks || existingRemarks?.get(b.id) || '',
          })
        );
      }
    }
  }

  // PASS 1 (STAGE 1): Primary Match -> Vendor GSTIN + Normalised Invoice Number
  for (const b of booksInvoices) {
    if (claimedBooksIds.has(b.id)) continue;
    const keys = buildMatchingKeys(b.vendor_gstin, b.normalised_invoice_no, b.invoice_date, b.taxable_paise);
    const k1Scope = `${b.own_gstin}|${b.key1 || keys.key1}`;
    const allCandidates = g2bByKey1.get(k1Scope) || [];
    const availableCandidates = allCandidates.filter((g) => !claimedG2bIds.has(g.id));

    if (availableCandidates.length === 1) {
      // Check if duplicate Books invoices share this key1
      const dupBooks = (booksKey1Counts.get(k1Scope) || 0) > 1;
      const g2b = availableCandidates[0];
      claimedBooksIds.add(b.id);
      claimedG2bIds.add(g2b.id);
      const evalRes = evaluateConfirmedMatchStatus(b, g2b, tolerancePaise);
      resultsByBookId.set(
        b.id,
        makeEmptyResult(b, evalRes.status, 'primary', dupBooks ? `${evalRes.gstr2bRemarks} · Duplicate invoice key in Books` : evalRes.gstr2bRemarks, {
          gstr2b_invoice_id: g2b.id,
          exact_match_flag: true,
          duplicate_invoice_flag: dupBooks || (g2bKey1Counts.get(k1Scope) || 0) > 1,
          taxable_variance_paise: evalRes.taxableVariancePaise,
          tax_variance_paise: evalRes.taxVariancePaise,
          follow_up_flag: evalRes.followUpFlag,
        })
      );
    } else if (availableCandidates.length > 1) {
      // Multiple GSTR-2B candidates exist for same Vendor GSTIN + Normalised Invoice No -> Flag for manual resolution
      claimedBooksIds.add(b.id);
      resultsByBookId.set(
        b.id,
        makeEmptyResult(
          b,
          RECON_STATUSES.PROBABLE_MATCH,
          'primary',
          `Multiple GSTR-2B records (${availableCandidates.length}) match Vendor GSTIN + Invoice No. Manual selection required.`,
          {
            multiple_candidates_flag: true,
            duplicate_invoice_flag: true,
            probable_match_flag: true,
            candidate_gstr2b_ids: availableCandidates.map((c) => c.id),
          }
        )
      );
    }
  }

  // PASS 2 (STAGE 2): Secondary Match -> Vendor GSTIN + Invoice Date + Taxable Value (rounded to nearest rupee)
  for (const b of booksInvoices) {
    if (claimedBooksIds.has(b.id)) continue;
    const keys = buildMatchingKeys(b.vendor_gstin, b.normalised_invoice_no, b.invoice_date, b.taxable_paise);
    const k2Scope = `${b.own_gstin}|${b.key2 || keys.key2}`;
    const availableCandidates = (g2bByKey2.get(k2Scope) || []).filter(
      (g) => !claimedG2bIds.has(g.id) && !rejectedProbablePairs.has(`${b.id}|${g.id}`)
    );

    if (availableCandidates.length === 1) {
      const g2b = availableCandidates[0];
      claimedBooksIds.add(b.id);
      claimedG2bIds.add(g2b.id);
      const taxableVariancePaise = b.taxable_paise - g2b.taxable_paise;
      const taxVariancePaise = b.total_tax_paise - g2b.total_tax_paise;
      resultsByBookId.set(
        b.id,
        makeEmptyResult(
          b,
          RECON_STATUSES.PROBABLE_MATCH,
          'secondary',
          `Matched on Vendor GSTIN + Date + Taxable Value; invoice number differs (Books: ${b.invoice_no} vs 2B: ${g2b.invoice_no}). Verify & approve.`,
          {
            gstr2b_invoice_id: g2b.id,
            probable_match_flag: true,
            taxable_variance_paise: taxableVariancePaise,
            tax_variance_paise: taxVariancePaise,
          }
        )
      );
    } else if (availableCandidates.length > 1) {
      claimedBooksIds.add(b.id);
      resultsByBookId.set(
        b.id,
        makeEmptyResult(
          b,
          RECON_STATUSES.PROBABLE_MATCH,
          'secondary',
          `Multiple probable GSTR-2B matches (${availableCandidates.length}) found on GSTIN + Date + Taxable Value. Manual resolution required.`,
          {
            probable_match_flag: true,
            multiple_candidates_flag: true,
            candidate_gstr2b_ids: availableCandidates.map((c) => c.id),
          }
        )
      );
    }
  }

  // PASS 3 (STAGE 3): Tertiary Match -> Normalised Invoice Number + Taxable Value (rounded), ignoring Vendor GSTIN
  for (const b of booksInvoices) {
    if (claimedBooksIds.has(b.id)) continue;
    const keys = buildMatchingKeys(b.vendor_gstin, b.normalised_invoice_no, b.invoice_date, b.taxable_paise);
    const k3Scope = `${b.own_gstin}|${b.key3 || keys.key3}`;
    const availableCandidates = (g2bByKey3.get(k3Scope) || []).filter(
      (g) => !claimedG2bIds.has(g.id) && g.supplier_gstin !== b.vendor_gstin
    );

    if (availableCandidates.length >= 1) {
      const g2b = availableCandidates[0];
      claimedBooksIds.add(b.id);
      if (availableCandidates.length === 1) {
        claimedG2bIds.add(g2b.id);
      }
      const taxableVariancePaise = b.taxable_paise - g2b.taxable_paise;
      const taxVariancePaise = b.total_tax_paise - g2b.total_tax_paise;
      resultsByBookId.set(
        b.id,
        makeEmptyResult(
          b,
          RECON_STATUSES.CHECK_DIFFERENT_GSTIN,
          'tertiary',
          availableCandidates.length > 1
            ? `Multiple GSTR-2B records (${availableCandidates.length}) match Invoice No & Taxable Value under different GSTINs.`
            : `Invoice No & Taxable Value match GSTR-2B supplier GSTIN ${g2b.supplier_gstin} (${g2b.supplier_name}). Verify vendor GSTIN.`,
          {
            gstr2b_invoice_id: availableCandidates.length === 1 ? g2b.id : null,
            gstin_mismatch_flag: true,
            multiple_candidates_flag: availableCandidates.length > 1,
            candidate_gstr2b_ids: availableCandidates.map((c) => c.id),
            taxable_variance_paise: taxableVariancePaise,
            tax_variance_paise: taxVariancePaise,
          }
        )
      );
    }
  }

  // PASS 4: Remaining Unmatched Books Invoices -> Missing in GSTR-2B - Follow Up with Vendor
  for (const b of booksInvoices) {
    if (claimedBooksIds.has(b.id)) continue;
    const k1Scope = `${b.own_gstin}|${b.key1}`;
    const allG2bSameKey1 = g2bByKey1.get(k1Scope) || [];
    const remark =
      allG2bSameKey1.length > 0 && allG2bSameKey1.every((g) => claimedG2bIds.has(g.id))
        ? 'Duplicate Books invoice — matching GSTR-2B record is already paired with another Books entry'
        : 'Invoice not reported by supplier in GSTR-2B for the selected GSTIN';

    resultsByBookId.set(
      b.id,
      makeEmptyResult(b, RECON_STATUSES.MISSING_IN_2B, 'unmatched', remark, {
        duplicate_invoice_flag: (booksKey1Counts.get(k1Scope) || 0) > 1,
      })
    );
  }

  // Sort results consistently and assign sequential ranks per GSTIN + status
  const results: ReconciliationResultOutput[] = booksInvoices.map((b) => resultsByBookId.get(b.id)!);
  const rankCounters = new Map<string, number>();
  for (const r of results) {
    const rankKey = `${r.own_gstin}|${r.recon_status}`;
    const nextRank = (rankCounters.get(rankKey) || 0) + 1;
    rankCounters.set(rankKey, nextRank);
    r.sequential_rank = nextRank;
  }

  // PASS 5: Identify GSTR-2B Only (Not Booked)
  const gstr2bOnly: Gstr2bOnlyOutput[] = [];
  let g2bRank = 0;
  for (const g of gstr2bInvoices) {
    if (!claimedG2bIds.has(g.id)) {
      g2bRank += 1;
      gstr2bOnly.push({
        gstr2b_invoice_id: g.id,
        company_id: g.company_id,
        own_gstin: g.own_gstin,
        return_period: g.return_period,
        period_sort: g.period_sort,
        suggested_action: GSTR2B_ONLY_SUGGESTED_ACTION,
        follow_up_flag: true,
        sequential_rank: g2bRank,
      });
    }
  }

  const stats = {
    totalBooks: results.length,
    totalGstr2b: gstr2bInvoices.length,
    matchedEligible: results.filter((r) => r.recon_status === RECON_STATUSES.MATCHED_ITC_ELIGIBLE).length,
    valueMismatch: results.filter((r) => r.recon_status === RECON_STATUSES.MATCHED_VALUE_MISMATCH).length,
    itcNotAvailable: results.filter((r) => r.recon_status === RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE).length,
    probableMatch: results.filter((r) => r.recon_status === RECON_STATUSES.PROBABLE_MATCH).length,
    gstinMismatch: results.filter((r) => r.recon_status === RECON_STATUSES.CHECK_DIFFERENT_GSTIN).length,
    missingIn2b: results.filter((r) => r.recon_status === RECON_STATUSES.MISSING_IN_2B).length,
    gstr2bOnlyCount: gstr2bOnly.length,
  };

  return { results, gstr2bOnly, stats };
}
