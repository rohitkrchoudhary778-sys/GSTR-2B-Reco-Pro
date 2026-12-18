import { useState } from 'react';
import { FileSpreadsheet, FileText, Download } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

const REPORT_CATALOG = [
  { id: 'complete_books', title: '01. Complete Books Data', desc: 'Full purchase register imported in Books with IGST, CGST, SGST, Cess & total invoice values.' },
  { id: 'complete_gstr2b', title: '02. Complete GSTR-2B Data', desc: 'All supplier B2B records imported from GSTR-2B including ITC Availability and reasons.' },
  { id: 'full_reconciliation', title: '03. Full Reconciliation Report', desc: 'Side-by-side Books vs GSTR-2B reconciliation ledger with variances and status.' },
  { id: 'matched_eligible', title: '04. Matched ITC Eligible Invoices', desc: 'Cleanly matched invoices within configured tolerance and ITC Availability = Yes.' },
  { id: 'value_mismatch', title: '05. Value Mismatch Report', desc: 'Matched invoices where Taxable Value or Total Tax variance exceeds tolerance.' },
  { id: 'itc_not_available', title: '06. ITC Not Available Report', desc: 'Matched invoices where GSTR-2B marks ITC Availability = No (with statutory reason).' },
  { id: 'probable_match', title: '07. Probable Match Report', desc: 'Secondary matches on GSTIN + Date + Taxable Value needing invoice format check.' },
  { id: 'gstin_mismatch', title: '08. GSTIN Mismatch Report', desc: 'Tertiary matches sharing Invoice No & Taxable Value under a different vendor GSTIN.' },
  { id: 'missing_in_2b', title: '09. Missing in GSTR-2B Report', desc: 'Books purchase invoices absent from GSTR-2B requiring supplier follow-up.' },
  { id: 'gstr2b_only', title: '10. GSTR-2B Only Report', desc: 'Invoices reported in GSTR-2B but not booked in accounting purchase register.' },
  { id: 'vendor_followup', title: '11. Vendor Follow-up Report', desc: 'Detailed pending communication tracker with vendor responses and follow-up dates.' },
  { id: 'vendor_exposure', title: '12. Vendor-wise ITC Exposure', desc: 'Aggregated vendor-wise count of missing invoices and total GST exposure at risk.' },
  { id: 'gstin_summary', title: '13. GSTIN-wise Summary', desc: 'Own GSTIN-wise summary of booked, matched, missing, tax at risk, and mismatches.' },
  { id: 'month_summary', title: '14. Month-wise Summary', desc: 'Return period-wise reconciliation summary including additional ITC opportunities.' },
  { id: 'management_summary', title: '15. Management Reconciliation Summary', desc: 'Executive overview across all 6 Books statuses plus GSTR-2B-only opportunity.' },
] as const;

export function ReportsView() {
  const { filters, addToast } = useAppStore();
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const downloadReport = async (reportType: string, format: 'xlsx' | 'csv' | 'pdf') => {
    const key = `${reportType}_${format}`;
    setBusyKey(key);
    try {
      const res = await fetch('/api/reports/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reportType,
          format,
          companyId: filters.companyId,
          financialYear: filters.financialYear,
          ownGstin: filters.ownGstin,
          branchId: filters.branchId,
          returnPeriod: filters.returnPeriod,
        }),
      });
      if (!res.ok) throw new Error('Report export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${reportType}_${filters.financialYear}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      addToast({ type: 'success', title: 'Report Downloaded', message: `${reportType}.${format}` });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Export Error',
        message: err instanceof Error ? err.message : 'Unable to generate report',
      });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="pb-2 border-b border-slate-200 dark:border-slate-800">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Statutory Reports & Exports Center (15 Reports)
        </h1>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1">
          <span>Active Scope: FY {filters.financialYear}</span>
          <span aria-hidden="true">·</span>
          <span>GSTIN: {filters.ownGstin === 'ALL' ? 'All GSTINs' : filters.ownGstin}</span>
          <span aria-hidden="true">·</span>
          <span>Period: {filters.returnPeriod === 'ALL' ? 'All Months' : filters.returnPeriod}</span>
          <span aria-hidden="true">·</span>
          <span>Includes Company header, INR totals & PDF page numbers</span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {REPORT_CATALOG.map((rep) => (
          <div
            key={rep.id}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-4"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{rep.title}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">{rep.desc}</p>
            </div>
            <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={busyKey === `${rep.id}_xlsx`}
                onClick={() => downloadReport(rep.id, 'xlsx')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-emerald-700 dark:text-emerald-400"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
              </button>
              <button
                type="button"
                disabled={busyKey === `${rep.id}_csv`}
                onClick={() => downloadReport(rep.id, 'csv')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <button
                type="button"
                disabled={busyKey === `${rep.id}_pdf`}
                onClick={() => downloadReport(rep.id, 'pdf')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-rose-700 dark:text-rose-400"
              >
                <FileText className="w-3.5 h-3.5" /> PDF
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
