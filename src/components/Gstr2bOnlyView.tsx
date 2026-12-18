import { useEffect, useState } from 'react';
import { Search, History, Download, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import {
  GSTR2B_ONLY_STATUS,
  ITC_VERIFICATION_STATUSES,
  ItcOpportunityJoined,
} from '../shared/types';
import { formatDisplayDate, formatINR, formatNumberINR } from '../shared/gstRules';

export function Gstr2bOnlyView() {
  const { filters, settings, dataRevision, bumpRevision, addToast } = useAppStore();
  const numFmt = settings?.number_format || 'indian';
  const dateFmt = settings?.date_format || 'DD-MM-YYYY';

  const [rows, setRows] = useState<ItcOpportunityJoined[]>([]);
  const [summary, setSummary] = useState({
    totalCount: 0,
    verifiedEligiblePaise: 0,
    unverifiedPotentialPaise: 0,
    bookedInAccountsPaise: 0,
    unavailableIn2bPaise: 0,
  });
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [historyRow, setHistoryRow] = useState<ItcOpportunityJoined | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        companyId: String(filters.companyId),
        financialYear: filters.financialYear,
        ownGstin: filters.ownGstin,
        branchId: filters.branchId,
        returnPeriod: filters.returnPeriod,
        verificationStatus: statusFilter,
        search,
      });
      const res = await fetch(`/api/itc-opportunities?${qs}`);
      const json = await res.json();
      setRows(json.rows || []);
      setSummary(
        json.summary || {
          totalCount: 0,
          verifiedEligiblePaise: 0,
          unverifiedPotentialPaise: 0,
          bookedInAccountsPaise: 0,
          unavailableIn2bPaise: 0,
        }
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [filters, dataRevision, statusFilter, search]);

  const updateRow = async (id: number, verification_status: string, user_remarks?: string) => {
    const res = await fetch(`/api/itc-opportunities/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        verification_status,
        user_remarks,
        updated_by: 'Accounts Team',
      }),
    });
    if (res.ok) {
      addToast({ type: 'success', title: 'Verification Status Updated', message: `Marked as ${verification_status}` });
      loadData();
      bumpRevision();
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    const res = await fetch('/api/reports/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reportType: 'gstr2b_only',
        format,
        companyId: filters.companyId,
        financialYear: filters.financialYear,
        ownGstin: filters.ownGstin,
        branchId: filters.branchId,
        returnPeriod: filters.returnPeriod,
      }),
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gstr2b_only_not_booked_${Date.now()}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {GSTR2B_ONLY_STATUS}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Invoices present in GSTR-2B but absent in Books. Verify physical/e-invoice copies and Section 16 eligibility before accounting.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleExport('xlsx')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" /> Export Excel
          </button>
          <button
            type="button"
            onClick={() => handleExport('pdf')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" /> Export PDF
          </button>
        </div>
      </div>

      {/* Strict Separation of Verified vs Unverified Potential ITC */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Unbooked 2B Invoices</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-slate-900 dark:text-slate-100">
            {summary.totalCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Total GSTR-2B only records</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">Verified Eligible ITC</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">
            {formatINR(summary.verifiedEligiblePaise, numFmt)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Confirmed against physical/e-invoice</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs font-medium text-amber-700 dark:text-amber-400">Unverified Potential ITC</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-amber-700 dark:text-amber-400">
            {formatINR(summary.unverifiedPotentialPaise, numFmt)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Pending physical verification (do not auto-claim)</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Booked / Ineligible in 2B</div>
          <div className="text-xl font-bold font-mono tabular-nums mt-1 text-slate-900 dark:text-slate-100">
            {formatINR(summary.bookedInAccountsPaise, numFmt)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            2B Unavailable: {formatINR(summary.unavailableIn2bPaise, numFmt)}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search supplier name, GSTIN, or invoice number…"
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
        >
          <option value="ALL">All Verification Statuses</option>
          {ITC_VERIFICATION_STATUSES.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="px-3 py-2.5 text-left">Sr.</th>
                <th className="px-3 py-2.5 text-left">Own GSTIN</th>
                <th className="px-3 py-2.5 text-left">Month</th>
                <th className="px-3 py-2.5 text-left">Supplier & GSTIN</th>
                <th className="px-3 py-2.5 text-left">Invoice # / Date</th>
                <th className="px-3 py-2.5 text-right">Taxable</th>
                <th className="px-3 py-2.5 text-right">Tax Value</th>
                <th className="px-3 py-2.5 text-right">Invoice Value</th>
                <th className="px-3 py-2.5 text-left">2B ITC</th>
                <th className="px-3 py-2.5 text-left">Suggested Action</th>
                <th className="px-3 py-2.5 text-left">Verification Status</th>
                <th className="px-3 py-2.5 text-right">History</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-4 py-8 text-center text-slate-500">
                    Loading GSTR-2B only records…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-4 py-8 text-center text-slate-500">
                    No unbooked GSTR-2B invoices found for the selected scope.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 align-top">
                    <td className="px-3 py-2.5 font-mono tabular-nums">{r.sequential_rank}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap">{r.own_gstin}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{r.return_period}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{r.supplier_name}</div>
                      <div className="font-mono text-[11px] text-slate-500">{r.supplier_gstin}</div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-mono font-medium">{r.invoice_no}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {formatDisplayDate(r.invoice_date, dateFmt)}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatNumberINR(r.taxable_paise, numFmt)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-blue-700 dark:text-blue-400">
                      {formatNumberINR(r.total_tax_paise, numFmt)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                      {formatNumberINR(r.invoice_value_paise, numFmt)}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={
                          r.itc_availability === 'Yes'
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-rose-700 dark:text-rose-400 font-medium'
                        }
                      >
                        {r.itc_availability}
                      </span>
                      {r.itc_reason && <div className="text-[11px] text-slate-500 max-w-[140px]">{r.itc_reason}</div>}
                    </td>
                    <td className="px-3 py-2.5 max-w-[240px] text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      {r.suggested_action}
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        value={r.verification_status}
                        onChange={(e) => updateRow(r.id, e.target.value, r.user_remarks)}
                        aria-label={`Verification status for ${r.invoice_no}`}
                        className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-xs"
                      >
                        {ITC_VERIFICATION_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setHistoryRow(r)}
                        aria-label={`View status history for ${r.invoice_no}`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <History className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Status History Modal */}
      {historyRow && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Verification Status History — {historyRow.invoice_no}
                </h3>
                <p className="text-xs text-slate-500">{historyRow.supplier_name}</p>
              </div>
              <button type="button" onClick={() => setHistoryRow(null)} aria-label="Close history modal">
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="space-y-2 max-h-72 overflow-auto">
              {(JSON.parse(historyRow.status_history || '[]') as any[]).map((h, i) => (
                <div key={i} className="rounded-lg border border-slate-100 dark:border-slate-800 p-3 text-xs">
                  <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-slate-100">
                    <span>{h.status}</span>
                    <span className="font-mono text-[11px] text-slate-400">{String(h.at).slice(0, 19)}</span>
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    By: {h.by} {h.remarks ? `· ${h.remarks}` : ''}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
