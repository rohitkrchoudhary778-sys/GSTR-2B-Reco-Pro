# GST Recon Pro — User Manual & Accounting Operations Guide

## 1. Overview
GST Recon Pro is a 100% offline-first GSTR-2B vs Purchase Register (Books) reconciliation application backed by a local SQLite database. No GST or accounting data leaves your workstation.

## 2. Standard 13-Step Monthly Workflow
1. **Create / Select Company**: Open *Company & GSTIN* to register companies, branches, GSTINs, and Financial Years.
2. **Select Financial Year**: Use the top global scope bar to pick the active FY (e.g., `2026-27`).
3. **Select GSTIN & Return Period**: Filter all dashboards, tables, and reports by Branch, Own GSTIN, or Return Month.
4. **Import Books Purchase Register**: Open *Books Import*, upload `.xlsx`, `.xls`, or `.csv` exported from Tally/Zoho/ERP. Download a sample template if needed.
5. **Import GSTR-2B Data**: Open *GSTR-2B Import*, upload B2B GSTR-2B sheets. Both `ITC Availability = Yes` and `No` (with reason) are preserved.
6. **Review Import Validation**: Check row counts (Total, Valid, Invalid, Duplicate, Needs Attention), save column mapping templates, or download the Import Error Report `.xlsx`.
7. **Run Reconciliation**: Click **Run Reconciliation** from the Dashboard or Reconciliation Workspace.
8. **View Reconciliation Dashboard**: Review the 12 Headline KPIs, Clean-Match Rate, 6-Status Breakup, GSTIN-wise & Month-wise MIS tables, and 6 interactive charts.
9. **Review Exceptions**: Filter by *Probable Match*, *Check - Different GSTIN*, or *Value Mismatch* in *Reconciliation*. Click **Resolve / Inspect** to approve/reject probable matches, manually pair/unpair invoices, or add audit remarks.
10. **Process Vendor Follow-ups**: Open *Vendor Follow-Up* to view vendor-wise ITC exposure, copy auto-generated GSTR-1 upload requests, draft emails, track vendor responses, and mark cases Resolved/Reopened.
11. **Verify GSTR-2B-Only Invoices**: Open *GSTR-2B Only* to separate *Verified Eligible ITC* from *Unverified Potential ITC* after checking physical/e-invoices and Section 16 compliance.
12. **Generate Management Reports**: Open *Reports & Exports* to export any of the 15 statutory & MIS reports in Excel (`.xlsx`), CSV, or PDF.
13. **Take Database Backup**: Open *Settings & Backup → Backup & Restore* to create a verified local SQLite backup or restore a previous snapshot.

## 3. Matching Rules Summary
- **Stage 1 (Primary)**: `Vendor GSTIN + Normalised Invoice Number`
- **Stage 2 (Secondary)**: `Vendor GSTIN + Invoice Date + Taxable Value (rounded to nearest rupee)` → `Probable Match - Verify Invoice Number Format`
- **Stage 3 (Tertiary)**: `Normalised Invoice Number + Taxable Value (rounded)` (ignoring GSTIN) → `Check - Same Invoice Value & No. but Different Vendor GSTIN`
- **Unmatched**: `Missing in GSTR-2B - Follow Up with Vendor`
- **Tolerance**: Configurable in *Settings* (default `Rs. 1.00`). Updating tolerance automatically recalculates reconciliation classifications.
