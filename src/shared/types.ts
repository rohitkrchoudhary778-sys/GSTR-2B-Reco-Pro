export const RECON_STATUSES = {
  MATCHED_ITC_ELIGIBLE: 'Matched - ITC Eligible',
  MATCHED_VALUE_MISMATCH: 'Matched - Value Mismatch (Verify with Vendor)',
  MATCHED_ITC_NOT_AVAILABLE: 'Matched - ITC Not Available in 2B (Check Reason)',
  PROBABLE_MATCH: 'Probable Match - Verify Invoice Number Format',
  CHECK_DIFFERENT_GSTIN: 'Check - Same Invoice Value & No. but Different Vendor GSTIN',
  MISSING_IN_2B: 'Missing in GSTR-2B - Follow Up with Vendor',
} as const;

export type ReconStatus = (typeof RECON_STATUSES)[keyof typeof RECON_STATUSES];

export const GSTR2B_ONLY_STATUS = 'In GSTR-2B Only - Not Booked (Claim ITC)' as const;

export const ITC_VERIFICATION_STATUSES = [
  'Pending Verification',
  'Verified',
  'Booked in Accounts',
  'Not Applicable',
  'Duplicate',
  'Disputed',
] as const;

export type ItcVerificationStatus = (typeof ITC_VERIFICATION_STATUSES)[number];

export const FOLLOWUP_STATUSES = [
  'Pending',
  'Email Sent',
  'Vendor Responded',
  'Promised in Next GSTR-1',
  'Resolved',
  'Disputed',
] as const;

export type FollowupStatus = (typeof FOLLOWUP_STATUSES)[number];

export interface NormalisationRules {
  uppercase: boolean;
  trim: boolean;
  removeSlash: boolean;
  removeHyphen: boolean;
  removeDot: boolean;
  removeUnderscore: boolean;
  removeSpaces: boolean;
}

export const DEFAULT_NORMALISATION_RULES: NormalisationRules = {
  uppercase: true,
  trim: true,
  removeSlash: true,
  removeHyphen: true,
  removeDot: true,
  removeUnderscore: true,
  removeSpaces: true,
};

export interface AppSettings {
  id: number;
  tolerance_paise: number;
  normalisation_rules: NormalisationRules;
  default_financial_year: string;
  default_currency: string;
  date_format: string;
  number_format: 'indian' | 'international';
  default_gstin: string;
  theme_preference: 'light' | 'dark';
  auto_backup_enabled: boolean;
  backup_location: string;
  updated_at: string;
}

export interface Company {
  id: number;
  company_name: string;
  company_code: string;
  address: string;
  is_active: number;
  created_at: string;
}

export interface BranchMaster {
  id: number;
  company_id: number;
  branch_name: string;
  branch_location: string;
  address: string;
  is_active: number;
  created_at: string;
}

export interface GstinMaster {
  id: number;
  company_id: number;
  branch_id: number | null;
  branch_name?: string;
  gstin: string;
  state_name: string;
  state_code: string;
  is_active: number;
  created_at: string;
}

export interface FinancialYear {
  id: number;
  company_id: number;
  fy_label: string;
  start_date: string;
  end_date: string;
  is_active: number;
}

export interface BooksInvoiceRecord {
  id: number;
  company_id: number;
  batch_id: number;
  financial_year: string;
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
  source_row_no: number;
  created_at: string;
}

export interface Gstr2bInvoiceRecord {
  id: number;
  company_id: number;
  batch_id: number;
  financial_year: string;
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
  source_row_no: number;
  created_at: string;
}

export interface ManualOverrideRecord {
  id: number;
  company_id: number;
  books_invoice_id: number;
  gstr2b_invoice_id: number | null;
  action_type: 'manual_match' | 'manual_unmatch' | 'approve_probable' | 'reject_probable';
  performed_by: string;
  performed_at: string;
  remarks: string;
}

export interface ReconciliationResultOutput {
  books_invoice_id: number;
  gstr2b_invoice_id: number | null;
  company_id: number;
  financial_year: string;
  own_gstin: string;
  return_period: string;
  period_sort: string;
  exact_match_flag: boolean;
  probable_match_flag: boolean;
  gstin_mismatch_flag: boolean;
  multiple_candidates_flag: boolean;
  duplicate_invoice_flag: boolean;
  candidate_gstr2b_ids: number[];
  taxable_variance_paise: number;
  tax_variance_paise: number;
  recon_status: ReconStatus;
  gstr2b_remarks: string;
  follow_up_flag: boolean;
  sequential_rank: number;
  match_stage: 'primary' | 'secondary' | 'tertiary' | 'manual' | 'unmatched';
  user_remarks: string;
}

export interface ReconciliationResultJoined extends ReconciliationResultOutput {
  id: number;
  run_id: number;
  // Books side
  books_vendor_name: string;
  books_vendor_gstin: string;
  books_invoice_no: string;
  books_invoice_date: string;
  books_taxable_paise: number;
  books_igst_paise: number;
  books_cgst_paise: number;
  books_sgst_paise: number;
  books_cess_paise: number;
  books_total_tax_paise: number;
  books_invoice_value_paise: number;
  books_normalised_invoice_no: string;
  // GSTR-2B side
  g2b_supplier_name: string | null;
  g2b_supplier_gstin: string | null;
  g2b_invoice_no: string | null;
  g2b_invoice_date: string | null;
  g2b_taxable_paise: number | null;
  g2b_igst_paise: number | null;
  g2b_cgst_paise: number | null;
  g2b_sgst_paise: number | null;
  g2b_cess_paise: number | null;
  g2b_total_tax_paise: number | null;
  g2b_invoice_value_paise: number | null;
  g2b_itc_availability: 'Yes' | 'No' | null;
  g2b_itc_reason: string | null;
  g2b_return_period: string | null;
}

export interface ItcOpportunityJoined {
  id: number;
  run_id: number;
  company_id: number;
  gstr2b_invoice_id: number;
  own_gstin: string;
  return_period: string;
  period_sort: string;
  supplier_name: string;
  supplier_gstin: string;
  invoice_no: string;
  invoice_date: string;
  taxable_paise: number;
  total_tax_paise: number;
  invoice_value_paise: number;
  itc_availability: 'Yes' | 'No';
  itc_reason: string;
  suggested_action: string;
  follow_up_flag: number;
  sequential_rank: number;
  verification_status: ItcVerificationStatus;
  user_remarks: string;
  status_history: string;
  updated_at: string;
}

export interface VendorFollowupJoined {
  id: number;
  company_id: number;
  books_invoice_id: number;
  own_gstin: string;
  return_period: string;
  period_sort: string;
  vendor_name: string;
  vendor_gstin: string;
  invoice_no: string;
  invoice_date: string;
  taxable_paise: number;
  total_tax_paise: number;
  invoice_value_paise: number;
  suggested_message: string;
  followup_status: FollowupStatus;
  last_followup_date: string | null;
  next_followup_date: string | null;
  vendor_response: string;
  internal_remarks: string;
  updated_at: string;
}

export interface ScopeFilters {
  companyId: number;
  financialYear: string;
  ownGstin: string;
  branchId: string;
  returnPeriod: string;
}
