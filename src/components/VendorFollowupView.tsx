import { useEffect, useState } from 'react';
import {
  Copy,
  Mail,
  Download,
  CheckCircle2,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { FOLLOWUP_STATUSES, VendorFollowupJoined } from '../shared/types';
import { formatDisplayDate, formatINR, formatNumberINR } from '../shared/gstRules';

interface VendorSummaryItem {
  vendor_gstin: string;
  vendor_name: string;
  totalInvoices: number;
  pendingInvoices: number;
  resolvedInvoices: number;
  totalTaxExposurePaise: number;
  pendingTaxExposurePaise: number;
}

export function VendorFollowupView() {
  const { filters, settings, dataRevision, bumpRevision, addToast } = useAppStore();
  const numFmt = settings?.number_format || 'indian';
  const dateFmt = settings?.date_format || 'DD-MM-YYYY';

  const [rows, setRows] = useState<VendorFollowupJoined[]>([]);
  const [vendorSummary, setVendorSummary] = useState<VendorSummaryItem[]>([]);
  const [viewMode, setViewMode] = useState<'grouped' | 'invoices'>('grouped');
  const [selectedVendorGstin, setSelectedVendorGstin] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [editingRow, setEditingRow] = useState<VendorFollowupJoined | null>(null);
  const [editForm, setEditForm] = useState({
    followup_status: 'Pending',
    last_followup_date: '',
    next_followup_date: '',
    vendor_response: '',
    internal_remarks: '',
  });
  const [emailDraftRow, setEmailDraftRow] = useState<VendorFollowupJoined | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        companyId: String(filters.companyId),
        financialYear: filters.financialYear,
        ownGstin: filters.ownGstin,
        branchId: filters.branchId,
        returnPeriod: filters.returnPeriod,
        followupStatus: statusFilter,
        vendorGstin: selectedVendorGstin,
        search,
      });
      const res = await fetch(`/api/vendor-followups?${qs}`);
      const json = await res.json();
      setRows(json.rows || []);
      setVendorSummary(json.vendorSummary || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [filters, dataRevision, statusFilter, selectedVendorGstin, search]);

  const copyMessage = async (msg: string) => {
    try {
      await navigator.clipboard.writeText(msg);
      addToast({ type: 'success', title: 'Copied Vendor Communication' });
    } catch {
      addToast({ type: 'info', title: 'Copy Prompt', message: 'Use the email draft modal to select and copy text.' });
    }
  };

  const openEdit = (r: VendorFollowupJoined) => {
    setEditingRow(r);
    setEditForm({
      followup_status: r.followup_status,
      last_followup_date: r.last_followup_date || new Date().toISOString().slice(0, 10),
      next_followup_date: r.next_followup_date || '',
      vendor_response: r.vendor_response || '',
      internal_remarks: r.internal_remarks || '',
    });
  };

  const saveEdit = async () => {
    if (!editingRow) return;
    const res = await fetch(`/api/vendor-followups/${editingRow.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...editForm,
        updated_by: 'Accounts Team',
      }),
    });
    if (res.ok) {
      addToast({ type: 'success', title: 'Follow-up Updated' });
      setEditingRow(null);
      loadData();
      bumpRevision();
    }
  };

  const quickToggleResolve = async (r: VendorFollowupJoined) => {
    const nextStatus = r.followup_status === 'Resolved' ? 'Pending' : 'Resolved';
    const res = await fetch(`/api/vendor-followups/${r.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        followup_status: nextStatus,
        last_followup_date: r.last_followup_date || new Date().toISOString().slice(0, 10),
        updated_by: 'Accounts Team',
      }),
    });
    if (res.ok) {
      addToast({
        type: 'success',
        title: nextStatus === 'Resolved' ? 'Case Marked Resolved' : 'Case Reopened',
      });
      loadData();
      bumpRevision();
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    const res = await fetch('/api/reports/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reportType: viewMode === 'grouped' ? 'vendor_exposure' : 'vendor_followup',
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
    a.download = `vendor_followup_${Date.now()}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totalPendingExposure = vendorSummary.reduce((a, v) => a + v.pendingTaxExposurePaise, 0);
  const totalPendingCount = vendorSummary.reduce((a, v) => a + v.pendingInvoices, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Vendor Follow-Up (Missing in GSTR-2B)
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1">
            <span>{totalPendingCount} pending invoices</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-rose-700 dark:text-rose-400 font-semibold">
              Pending ITC Exposure: {formatINR(totalPendingExposure, numFmt)}
            </span>
          </div>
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

      {/* View Mode & Filters */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start">
          <button
            type="button"
            onClick={() => setViewMode('grouped')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              viewMode === 'grouped'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Vendor-wise Exposure ({vendorSummary.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('invoices')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              viewMode === 'invoices'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Invoice Follow-up Queue ({rows.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 md:justify-end">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search vendor, GSTIN, invoice…"
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
          >
            <option value="ALL">All Follow-up Statuses</option>
            {FOLLOWUP_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          {selectedVendorGstin !== 'ALL' && (
            <button
              type="button"
              onClick={() => setSelectedVendorGstin('ALL')}
              className="px-2.5 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
            >
              Show All Vendors
            </button>
          )}
        </div>
      </div>

      {/* Vendor-wise Summary Table */}
      {viewMode === 'grouped' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="px-4 py-2.5 text-left">Vendor Name</th>
                <th className="px-4 py-2.5 text-left">Vendor GSTIN</th>
                <th className="px-4 py-2.5 text-right">Total Missing</th>
                <th className="px-4 py-2.5 text-right">Pending Count</th>
                <th className="px-4 py-2.5 text-right">Resolved Count</th>
                <th className="px-4 py-2.5 text-right">Pending ITC Exposure (INR)</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {vendorSummary.map((v) => (
                <tr key={v.vendor_gstin} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100">{v.vendor_name}</td>
                  <td className="px-4 py-3 font-mono">{v.vendor_gstin}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{v.totalInvoices}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-rose-700 dark:text-rose-400 font-semibold">
                    {v.pendingInvoices}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    {v.resolvedInvoices}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-rose-700 dark:text-rose-400">
                    {formatNumberINR(v.pendingTaxExposurePaise, numFmt)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedVendorGstin(v.vendor_gstin);
                        setViewMode('invoices');
                      }}
                      className="px-3 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Inspect Invoices
                    </button>
                  </td>
                </tr>
              ))}
              {vendorSummary.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No Missing in GSTR-2B invoices requiring vendor follow-up.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Invoice-level Follow-up Queue */}
      {viewMode === 'invoices' && (
        <div className="space-y-3">
          {loading && rows.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500">
              Loading follow-up queue…
            </div>
          ) : rows.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500">
              No pending vendor follow-ups match the current filters.
            </div>
          ) : (
            rows.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <span>{r.vendor_name}</span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="font-mono text-xs text-slate-600 dark:text-slate-400">{r.vendor_gstin}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1">
                      <span>Own GSTIN: <strong className="font-mono text-slate-700 dark:text-slate-300">{r.own_gstin}</strong></span>
                      <span aria-hidden="true">·</span>
                      <span>Period: {r.return_period}</span>
                      <span aria-hidden="true">·</span>
                      <span>Invoice: <strong className="font-mono text-slate-800 dark:text-slate-200">{r.invoice_no}</strong> ({formatDisplayDate(r.invoice_date, dateFmt)})</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-rose-700 dark:text-rose-400 font-semibold">
                        Tax at Risk: {formatINR(r.total_tax_paise, numFmt)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span
                      className={`text-xs font-semibold ${
                        r.followup_status === 'Resolved'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      Status: {r.followup_status}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyMessage(r.suggested_message)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy Message
                    </button>
                    <button
                      type="button"
                      onClick={() => setEmailDraftRow(r)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Mail className="w-3.5 h-3.5" /> Email Draft
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(r)}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                    >
                      Update Response
                    </button>
                    <button
                      type="button"
                      onClick={() => quickToggleResolve(r)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg ${
                        r.followup_status === 'Resolved'
                          ? 'border border-amber-300 text-amber-700 dark:text-amber-400'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      }`}
                    >
                      {r.followup_status === 'Resolved' ? (
                        <>
                          <RotateCcw className="w-3.5 h-3.5" /> Reopen
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" /> Mark Resolved
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {r.suggested_message}
                </div>

                {(r.last_followup_date || r.vendor_response || r.internal_remarks) && (
                  <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                    {r.last_followup_date && <span>Last Follow-up: {r.last_followup_date}</span>}
                    {r.next_followup_date && <span>Next Follow-up: {r.next_followup_date}</span>}
                    {r.vendor_response && <span className="text-slate-800 dark:text-slate-200">Response: {r.vendor_response}</span>}
                    {r.internal_remarks && <span>Note: {r.internal_remarks}</span>}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Update Follow-up Modal */}
      {editingRow && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold">
                Update Follow-Up — {editingRow.invoice_no} ({editingRow.vendor_name})
              </h3>
              <button type="button" onClick={() => setEditingRow(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Follow-up Status</label>
                <select
                  value={editForm.followup_status}
                  onChange={(e) => setEditForm((f) => ({ ...f, followup_status: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2"
                >
                  {FOLLOWUP_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Last Follow-up Date</label>
                  <input
                    type="date"
                    value={editForm.last_followup_date}
                    onChange={(e) => setEditForm((f) => ({ ...f, last_followup_date: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Next Follow-up Date</label>
                  <input
                    type="date"
                    value={editForm.next_followup_date}
                    onChange={(e) => setEditForm((f) => ({ ...f, next_followup_date: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">Vendor Response</label>
                <textarea
                  rows={2}
                  value={editForm.vendor_response}
                  onChange={(e) => setEditForm((f) => ({ ...f, vendor_response: e.target.value }))}
                  placeholder="e.g., Confirmed upload in next GSTR-1 cycle"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Internal Remarks</label>
                <input
                  type="text"
                  value={editForm.internal_remarks}
                  onChange={(e) => setEditForm((f) => ({ ...f, internal_remarks: e.target.value }))}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={saveEdit}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                Save Follow-up
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Email Draft Modal */}
      {emailDraftRow && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold">Vendor GSTR-1 Amendment Email Draft</h3>
              <button type="button" onClick={() => setEmailDraftRow(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="font-semibold">
                Subject: GSTR-1 Reporting Request — Invoice {emailDraftRow.invoice_no} ({emailDraftRow.return_period})
              </div>
              <textarea
                readOnly
                rows={7}
                value={`Dear Accounts Team (${emailDraftRow.vendor_name}),\n\nDuring our GSTR-2B vs Purchase Register reconciliation for Own GSTIN ${emailDraftRow.own_gstin}, the following invoice is not reflecting in GSTR-2B:\n\n${emailDraftRow.suggested_message}\n\nInvoice Details:\n- Invoice Number: ${emailDraftRow.invoice_no}\n- Invoice Date: ${formatDisplayDate(emailDraftRow.invoice_date, dateFmt)}\n- Taxable Value: ${formatINR(emailDraftRow.taxable_paise, numFmt)}\n- Tax Amount: ${formatINR(emailDraftRow.total_tax_paise, numFmt)}\n\nKindly share the GSTR-1 filing confirmation or amend the record at the earliest.\n\nRegards,\nAccounts & GST Compliance Team`}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3 font-mono text-xs leading-relaxed"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => copyMessage(emailDraftRow.suggested_message)}
                className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                Copy Message
              </button>
              <button
                type="button"
                onClick={() => setEmailDraftRow(null)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
