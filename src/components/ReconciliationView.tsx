import { useEffect, useState } from 'react';
import {
  Search,
  SlidersHorizontal,
  Columns,
  Play,
  Download,
  Check,
  X,
  Link2,
  Unlink,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { RECON_STATUSES, ReconciliationResultJoined } from '../shared/types';
import { formatDisplayDate, formatINR, formatNumberINR } from '../shared/gstRules';
import { ReconStatusLabel } from './ui/StatusBadge';

export function ReconciliationView() {
  const {
    filters,
    settings,
    dataRevision,
    reconStatusFilterPreset,
    setReconStatusPreset,
    bumpRevision,
    addToast,
  } = useAppStore();

  const numFmt = settings?.number_format || 'indian';
  const dateFmt = settings?.date_format || 'DD-MM-YYYY';

  const [rows, setRows] = useState<ReconciliationResultJoined[]>([]);
  const [total, setTotal] = useState(0);
  const [totals, setTotals] = useState({ booksTaxable: 0, booksTax: 0, g2bTaxable: 0, g2bTax: 0 });
  const [vendors, setVendors] = useState<Array<{ vendor_gstin: string; vendor_name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);

  // Filters & search
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState(reconStatusFilterPreset || 'ALL');
  const [itcAvail, setItcAvail] = useState('ALL');
  const [vendorFilter, setVendorFilter] = useState('ALL');
  const [followupFilter, setFollowupFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [minTaxable, setMinTaxable] = useState('');
  const [maxTaxable, setMaxTaxable] = useState('');
  const [minTax, setMinTax] = useState('');
  const [maxTax, setMaxTax] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showColMenu, setShowColMenu] = useState(false);

  // Sorting & pagination
  const [page, setPage] = useState(1);
  const [pageSize] = useState(50);
  const [sortBy, setSortBy] = useState('invoice_date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Selection & Inspection Drawer
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [inspectRow, setInspectRow] = useState<ReconciliationResultJoined | null>(null);
  const [candidates, setCandidates] = useState<any[]>([]);
  const [candidateSearch, setCandidateSearch] = useState('');
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [remarkDraft, setRemarkDraft] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  // Column visibility (optimized for 1440px side-by-side readability; extra columns toggleable)
  const [visibleCols, setVisibleCols] = useState<Record<string, boolean>>({
    rank: false,
    ownGstin: true,
    period: true,
    vendor: true,
    booksInv: true,
    booksValues: true,
    g2bInv: true,
    g2bValues: true,
    variances: true,
    itc: true,
    status: true,
    remarks: false,
  });

  useEffect(() => {
    if (reconStatusFilterPreset) {
      setStatusFilter(reconStatusFilterPreset);
      setPage(1);
    }
  }, [reconStatusFilterPreset]);

  const fetchResults = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        companyId: String(filters.companyId),
        financialYear: filters.financialYear,
        ownGstin: filters.ownGstin,
        branchId: filters.branchId,
        returnPeriod: filters.returnPeriod,
        status: statusFilter,
        search,
        itcAvailability: itcAvail,
        vendor: vendorFilter,
        followupStatus: followupFilter,
        dateFrom,
        dateTo,
        minTaxable,
        maxTaxable,
        minTax,
        maxTax,
        page: String(page),
        pageSize: String(pageSize),
        sortBy,
        sortDir,
      });
      const res = await fetch(`/api/reconcile/results?${qs}`);
      const json = await res.json();
      setRows(json.rows || []);
      setTotal(json.total || 0);
      setTotals(json.totals || { booksTaxable: 0, booksTax: 0, g2bTaxable: 0, g2bTax: 0 });
      setVendors(json.vendors || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchResults();
  }, [
    filters,
    dataRevision,
    statusFilter,
    search,
    itcAvail,
    vendorFilter,
    followupFilter,
    dateFrom,
    dateTo,
    minTaxable,
    maxTaxable,
    minTax,
    maxTax,
    page,
    sortBy,
    sortDir,
  ]);

  const handleClearAllFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setReconStatusPreset('ALL');
    setItcAvail('ALL');
    setVendorFilter('ALL');
    setFollowupFilter('ALL');
    setDateFrom('');
    setDateTo('');
    setMinTaxable('');
    setMaxTaxable('');
    setMinTax('');
    setMaxTax('');
    setPage(1);
  };

  const handleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
    setPage(1);
  };

  const handleRunRecon = async () => {
    setRunning(true);
    try {
      const res = await fetch('/api/reconcile/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: filters.companyId,
          financialYear: filters.financialYear,
          runBy: 'Reconciliation Workspace',
        }),
      });
      if (res.ok) {
        bumpRevision();
        addToast({ type: 'success', title: 'Reconciliation Updated' });
      }
    } finally {
      setRunning(false);
    }
  };

  const openInspector = async (row: ReconciliationResultJoined) => {
    setInspectRow(row);
    setRemarkDraft(row.user_remarks || '');
    setCandidateSearch('');
    await loadCandidates(row.books_invoice_id, '');
  };

  const loadCandidates = async (booksId: number, query: string) => {
    setLoadingCandidates(true);
    try {
      const qs = new URLSearchParams({
        companyId: String(filters.companyId),
        booksInvoiceId: String(booksId),
        search: query,
      });
      const res = await fetch(`/api/reconcile/candidates?${qs}`);
      const json = await res.json();
      setCandidates(json.candidates || []);
    } finally {
      setLoadingCandidates(false);
    }
  };

  const performManualAction = async (
    actionType: 'manual_match' | 'manual_unmatch' | 'approve_probable' | 'reject_probable' | 'update_remarks',
    targetG2bId?: number | null
  ) => {
    if (!inspectRow) return;
    setActionBusy(true);
    try {
      const res = await fetch('/api/reconcile/manual-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          company_id: filters.companyId,
          books_invoice_id: inspectRow.books_invoice_id,
          gstr2b_invoice_id: targetG2bId ?? inspectRow.gstr2b_invoice_id,
          action_type: actionType,
          remarks: remarkDraft,
          performed_by: 'Accounts Manager',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Action failed');
      addToast({
        type: 'success',
        title: actionType === 'update_remarks' ? 'Remarks Saved' : 'Manual Action Applied',
        message: 'Reconciliation records updated and logged in Audit Trail.',
      });
      setInspectRow(null);
      bumpRevision();
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Action Failed',
        message: err instanceof Error ? err.message : 'Unable to apply action',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleExportSelectedOrFiltered = async (format: 'xlsx' | 'csv' | 'pdf') => {
    const res = await fetch('/api/reports/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reportType: 'full_reconciliation',
        format,
        companyId: filters.companyId,
        financialYear: filters.financialYear,
        ownGstin: filters.ownGstin,
        branchId: filters.branchId,
        returnPeriod: filters.returnPeriod,
        selectedIds: selectedIds.length > 0 ? selectedIds : undefined,
      }),
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reconciliation_export_${Date.now()}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === rows.length) setSelectedIds([]);
    else setSelectedIds(rows.map((r) => r.id));
  };

  const toggleRow = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Reconciliation Workspace (Books vs GSTR-2B)
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1">
            <span>{total} records in view</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">Books Tax: {formatINR(totals.booksTax, numFmt)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">2B Tax: {formatINR(totals.g2bTax, numFmt)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleExportSelectedOrFiltered('xlsx')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {selectedIds.length > 0 ? `Export Selected (${selectedIds.length}) XLSX` : 'Export Excel'}
          </button>
          <button
            type="button"
            onClick={() => handleExportSelectedOrFiltered('pdf')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" /> PDF
          </button>
          <button
            type="button"
            onClick={handleRunRecon}
            disabled={running}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            {running ? 'Running…' : 'Run Reconciliation'}
          </button>
        </div>
      </div>

      {/* Search & Status Segmented Filter Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Global search: Vendor Name, Vendor GSTIN, Invoice #, Own GSTIN, Return Period, Status…"
              aria-label="Global search reconciliation records"
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setReconStatusPreset(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by reconciliation status"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="ALL">All 6 Classifications</option>
            {Object.values(RECON_STATUSES).map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              showAdvanced
                ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Advanced Filters
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowColMenu((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Columns className="w-3.5 h-3.5" /> Columns
            </button>
            {showColMenu && (
              <div className="absolute right-0 mt-1 w-52 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-2 z-30 space-y-1">
                {Object.entries({
                  rank: 'Rank #',
                  ownGstin: 'Own GSTIN',
                  period: 'Return Period',
                  vendor: 'Vendor & GSTIN',
                  booksInv: 'Books Invoice & Date',
                  booksValues: 'Books Taxable & Tax',
                  g2bInv: '2B Invoice & Date',
                  g2bValues: '2B Taxable & Tax',
                  variances: 'Taxable & Tax Variance',
                  itc: '2B ITC Availability',
                  status: 'Reconciliation Status',
                  remarks: 'Remarks & Flags',
                }).map(([k, label]) => (
                  <label
                    key={k}
                    className="flex items-center gap-2 px-2 py-1 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 rounded cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={visibleCols[k]}
                      onChange={() => setVisibleCols((prev) => ({ ...prev, [k]: !prev[k] }))}
                    />
                    {label}
                  </label>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleClearAllFilters}
            className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
          >
            Clear All Filters
          </button>
        </div>

        {/* Collapsible Advanced Filter Grid */}
        {showAdvanced && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Vendor</label>
              <select
                value={vendorFilter}
                onChange={(e) => {
                  setVendorFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Vendors</option>
                {vendors.map((v) => (
                  <option key={v.vendor_gstin} value={v.vendor_gstin}>
                    {v.vendor_name} ({v.vendor_gstin})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">2B ITC Availability</label>
              <select
                value={itcAvail}
                onChange={(e) => {
                  setItcAvail(e.target.value);
                  setPage(1);
                }}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All</option>
                <option value="Yes">Yes (Available)</option>
                <option value="No">No (Unavailable)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Follow-up Flag</label>
              <select
                value={followupFilter}
                onChange={(e) => {
                  setFollowupFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All</option>
                <option value="Flagged">Follow-up Required</option>
                <option value="Clear">No Follow-up Needed</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Date From</label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    setDateFrom(e.target.value);
                    setPage(1);
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Date To</label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    setDateTo(e.target.value);
                    setPage(1);
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Min Taxable (₹)</label>
                <input
                  type="number"
                  value={minTaxable}
                  onChange={(e) => setMinTaxable(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Max Taxable (₹)</label>
                <input
                  type="number"
                  value={maxTaxable}
                  onChange={(e) => setMaxTaxable(e.target.value)}
                  placeholder="Any"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Min Tax (₹)</label>
                <input
                  type="number"
                  value={minTax}
                  onChange={(e) => setMinTax(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Max Tax (₹)</label>
                <input
                  type="number"
                  value={maxTax}
                  onChange={(e) => setMaxTax(e.target.value)}
                  placeholder="Any"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* High-Density Side-by-Side Reconciliation Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto max-h-[620px]">
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
              <tr>
                <th className="px-3 py-2.5 text-left w-8">
                  <input
                    type="checkbox"
                    aria-label="Select all visible invoices"
                    checked={rows.length > 0 && selectedIds.length === rows.length}
                    onChange={toggleSelectAll}
                  />
                </th>
                {visibleCols.rank && (
                  <th className="px-2 py-2.5 text-left font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => handleSort('sequential_rank')} className="inline-flex items-center gap-1">
                      Rank <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                )}
                {(visibleCols.period || visibleCols.ownGstin) && (
                  <th className="px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => handleSort('return_period')} className="inline-flex items-center gap-1">
                      Period / GSTIN <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                )}
                {visibleCols.vendor && (
                  <th className="px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => handleSort('vendor_name')} className="inline-flex items-center gap-1">
                      Vendor & GSTIN <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                )}
                {visibleCols.booksInv && (
                  <th className="px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => handleSort('invoice_date')} className="inline-flex items-center gap-1">
                      Books Inv # / Date <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                )}
                {visibleCols.booksValues && (
                  <th className="px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => handleSort('taxable_paise')} className="inline-flex items-center gap-1">
                      Books Amt <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                )}
                {visibleCols.g2bInv && <th className="px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">2B Inv # / Date</th>}
                {visibleCols.g2bValues && <th className="px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">2B Amt</th>}
                {visibleCols.variances && (
                  <th className="px-2.5 py-2.5 text-right font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => handleSort('tax_variance_paise')} className="inline-flex items-center gap-1">
                      Variances <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                )}
                {visibleCols.itc && <th className="px-2 py-2.5 text-left font-semibold whitespace-nowrap">ITC</th>}
                {visibleCols.status && (
                  <th className="px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">
                    <button type="button" onClick={() => handleSort('recon_status')} className="inline-flex items-center gap-1">
                      Status <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                )}
                {visibleCols.remarks && <th className="px-2.5 py-2.5 text-left font-semibold whitespace-nowrap">Remarks</th>}
                <th className="sticky right-0 bg-slate-50 dark:bg-slate-800 px-3 py-2.5 text-right font-semibold whitespace-nowrap shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.08)]">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={14} className="px-4 py-10 text-center text-slate-500">
                    Loading reconciliation records…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={14} className="px-4 py-10 text-center text-slate-500">
                    No reconciliation records match your filters. Try clearing filters or importing invoices.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr
                    key={r.id}
                    className="group hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        aria-label={`Select invoice ${r.books_invoice_no}`}
                        checked={selectedIds.includes(r.id)}
                        onChange={() => toggleRow(r.id)}
                      />
                    </td>
                    {visibleCols.rank && (
                      <td className="px-2 py-2 font-mono tabular-nums text-slate-500">{r.sequential_rank}</td>
                    )}
                    {(visibleCols.period || visibleCols.ownGstin) && (
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        {visibleCols.period && <div className="font-medium text-slate-900 dark:text-slate-100">{r.return_period}</div>}
                        {visibleCols.ownGstin && (
                          <div className="font-mono text-[10px] text-slate-500">{r.own_gstin}</div>
                        )}
                      </td>
                    )}
                    {visibleCols.vendor && (
                      <td className="px-2.5 py-2 max-w-[165px]">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate" title={r.books_vendor_name}>
                          {r.books_vendor_name}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500">{r.books_vendor_gstin}</div>
                      </td>
                    )}
                    {visibleCols.booksInv && (
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
                          {r.books_invoice_no}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">
                          {formatDisplayDate(r.books_invoice_date, dateFmt)}
                        </div>
                      </td>
                    )}
                    {visibleCols.booksValues && (
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-slate-900 dark:text-slate-100">
                          {formatNumberINR(r.books_taxable_paise, numFmt)}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Tax: {formatNumberINR(r.books_total_tax_paise, numFmt)}
                        </div>
                      </td>
                    )}
                    {visibleCols.g2bInv && (
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        {r.g2b_invoice_no ? (
                          <>
                            <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
                              {r.g2b_invoice_no}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500">
                              {formatDisplayDate(r.g2b_invoice_date, dateFmt)}
                            </div>
                          </>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    )}
                    {visibleCols.g2bValues && (
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        {r.g2b_taxable_paise !== null ? (
                          <>
                            <div className="text-slate-900 dark:text-slate-100">
                              {formatNumberINR(r.g2b_taxable_paise, numFmt)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              Tax: {formatNumberINR(r.g2b_total_tax_paise || 0, numFmt)}
                            </div>
                          </>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    )}
                    {visibleCols.variances && (
                      <td className="px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        <div
                          className={
                            Math.abs(r.taxable_variance_paise) > (settings?.tolerance_paise ?? 100)
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : 'text-slate-600 dark:text-slate-400'
                          }
                        >
                          {formatNumberINR(r.taxable_variance_paise, numFmt)}
                        </div>
                        <div
                          className={`text-[10px] ${
                            Math.abs(r.tax_variance_paise) > (settings?.tolerance_paise ?? 100)
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : 'text-slate-500'
                          }`}
                        >
                          Tax: {formatNumberINR(r.tax_variance_paise, numFmt)}
                        </div>
                      </td>
                    )}
                    {visibleCols.itc && (
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        {r.g2b_itc_availability ? (
                          <span
                            className={`font-medium ${
                              r.g2b_itc_availability === 'Yes'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {r.g2b_itc_availability}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    )}
                    {visibleCols.status && (
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <ReconStatusLabel status={r.recon_status} compact />
                      </td>
                    )}
                    {visibleCols.remarks && (
                      <td className="px-2.5 py-2 max-w-[200px]">
                        <div className="truncate text-slate-600 dark:text-slate-400" title={r.gstr2b_remarks}>
                          {r.gstr2b_remarks}
                        </div>
                        {r.user_remarks && (
                          <div className="truncate text-[10px] text-blue-600 dark:text-blue-400">
                            Note: {r.user_remarks}
                          </div>
                        )}
                      </td>
                    )}
                    <td className="sticky right-0 bg-white dark:bg-slate-900 group-hover:bg-slate-50 dark:group-hover:bg-slate-800 px-3 py-2 text-right whitespace-nowrap shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.08)]">
                      <button
                        type="button"
                        onClick={() => openInspector(r)}
                        aria-label={`Resolve or inspect ${r.books_invoice_no}`}
                        className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200"
                      >
                        Resolve
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
          <div>
            Page {page} of {totalPages} · Showing {rows.length} of {total} records
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Inspection & Manual Matching Modal */}
      {inspectRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Invoice Reconciliation Inspection"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Invoice Reconciliation & Manual Resolution
                </h2>
                <div className="mt-1">
                  <ReconStatusLabel status={inspectRow.recon_status} />
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectRow(null)}
                aria-label="Close inspection dialog"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Side-by-Side Comparison */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs">
                <div className="font-semibold text-slate-900 dark:text-slate-100 pb-1 border-b border-slate-100 dark:border-slate-800">
                  Books Purchase Entry (ID #{inspectRow.books_invoice_id})
                </div>
                <DetailRow label="Vendor" value={inspectRow.books_vendor_name} />
                <DetailRow label="Vendor GSTIN" value={inspectRow.books_vendor_gstin} mono />
                <DetailRow label="Invoice No" value={inspectRow.books_invoice_no} mono />
                <DetailRow label="Normalised Inv #" value={inspectRow.books_normalised_invoice_no} mono />
                <DetailRow label="Invoice Date" value={formatDisplayDate(inspectRow.books_invoice_date, dateFmt)} mono />
                <DetailRow label="Taxable Value" value={formatINR(inspectRow.books_taxable_paise, numFmt)} mono />
                <DetailRow
                  label="IGST / CGST / SGST"
                  value={`${formatNumberINR(inspectRow.books_igst_paise, numFmt)} / ${formatNumberINR(inspectRow.books_cgst_paise, numFmt)} / ${formatNumberINR(inspectRow.books_sgst_paise, numFmt)}`}
                  mono
                />
                <DetailRow label="Total Tax" value={formatINR(inspectRow.books_total_tax_paise, numFmt)} mono />
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs">
                <div className="font-semibold text-slate-900 dark:text-slate-100 pb-1 border-b border-slate-100 dark:border-slate-800">
                  Paired GSTR-2B Record {inspectRow.gstr2b_invoice_id ? `(ID #${inspectRow.gstr2b_invoice_id})` : '(None)'}
                </div>
                {inspectRow.gstr2b_invoice_id ? (
                  <>
                    <DetailRow label="Supplier" value={inspectRow.g2b_supplier_name || ''} />
                    <DetailRow label="Supplier GSTIN" value={inspectRow.g2b_supplier_gstin || ''} mono />
                    <DetailRow label="Invoice No" value={inspectRow.g2b_invoice_no || ''} mono />
                    <DetailRow label="Return Period" value={inspectRow.g2b_return_period || ''} />
                    <DetailRow label="Invoice Date" value={formatDisplayDate(inspectRow.g2b_invoice_date, dateFmt)} mono />
                    <DetailRow label="Taxable Value" value={formatINR(inspectRow.g2b_taxable_paise || 0, numFmt)} mono />
                    <DetailRow
                      label="IGST / CGST / SGST"
                      value={`${formatNumberINR(inspectRow.g2b_igst_paise || 0, numFmt)} / ${formatNumberINR(inspectRow.g2b_cgst_paise || 0, numFmt)} / ${formatNumberINR(inspectRow.g2b_sgst_paise || 0, numFmt)}`}
                      mono
                    />
                    <DetailRow label="Total Tax" value={formatINR(inspectRow.g2b_total_tax_paise || 0, numFmt)} mono />
                    <DetailRow label="ITC Availability" value={`${inspectRow.g2b_itc_availability} ${inspectRow.g2b_itc_reason ? `(${inspectRow.g2b_itc_reason})` : ''}`} />
                  </>
                ) : (
                  <div className="py-8 text-center text-slate-500">
                    No GSTR-2B invoice currently paired. Use candidate search below to manually match if applicable.
                  </div>
                )}
              </div>
            </div>

            {/* Remarks + Probable Match / Unmatch Quick Actions */}
            <div className="space-y-3">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                User Remarks / Audit Note
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={remarkDraft}
                  onChange={(e) => setRemarkDraft(e.target.value)}
                  placeholder="Enter reason for manual override, variance note, or audit comment…"
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => performManualAction('update_remarks')}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Save Remarks
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {inspectRow.recon_status === RECON_STATUSES.PROBABLE_MATCH && inspectRow.gstr2b_invoice_id && (
                  <>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => performManualAction('approve_probable', inspectRow.gstr2b_invoice_id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <Check className="w-3.5 h-3.5" /> Approve Probable Match
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => performManualAction('reject_probable', inspectRow.gstr2b_invoice_id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-rose-600 hover:bg-rose-700 text-white"
                    >
                      <X className="w-3.5 h-3.5" /> Reject Probable Match
                    </button>
                  </>
                )}

                {inspectRow.gstr2b_invoice_id && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => performManualAction('manual_unmatch', inspectRow.gstr2b_invoice_id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                  >
                    <Unlink className="w-3.5 h-3.5" /> Manual Unmatch
                  </button>
                )}
              </div>
            </div>

            {/* Candidate GSTR-2B Search for Manual Matching */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Unclaimed GSTR-2B Candidates for Manual Match (Own GSTIN: {inspectRow.own_gstin})
                </h3>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={candidateSearch}
                    onChange={(e) => setCandidateSearch(e.target.value)}
                    placeholder="Search supplier / GSTIN / Inv #…"
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => loadCandidates(inspectRow.books_invoice_id, candidateSearch)}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                  >
                    Search
                  </button>
                </div>
              </div>

              <div className="max-h-48 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800 sticky top-0">
                    <tr>
                      <th className="text-left px-3 py-2">Supplier</th>
                      <th className="text-left px-3 py-2">GSTIN</th>
                      <th className="text-left px-3 py-2">Inv #</th>
                      <th className="text-left px-3 py-2">Date</th>
                      <th className="text-right px-3 py-2">Taxable</th>
                      <th className="text-right px-3 py-2">Total Tax</th>
                      <th className="text-right px-3 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {loadingCandidates ? (
                      <tr>
                        <td colSpan={7} className="px-3 py-4 text-center text-slate-500">
                          Searching candidates…
                        </td>
                      </tr>
                    ) : candidates.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-3 py-4 text-center text-slate-500">
                          No unclaimed GSTR-2B candidates found for this Own GSTIN.
                        </td>
                      </tr>
                    ) : (
                      candidates.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-3 py-2">{c.supplier_name}</td>
                          <td className="px-3 py-2 font-mono">{c.supplier_gstin}</td>
                          <td className="px-3 py-2 font-mono">{c.invoice_no}</td>
                          <td className="px-3 py-2 font-mono">{formatDisplayDate(c.invoice_date, dateFmt)}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {formatNumberINR(c.taxable_paise, numFmt)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {formatNumberINR(c.total_tax_paise, numFmt)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => performManualAction('manual_match', c.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded bg-blue-600 hover:bg-blue-700 text-white"
                            >
                              <Link2 className="w-3 h-3" /> Pair
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DetailRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-slate-500 dark:text-slate-400">{label}</span>
      <span className={`text-slate-900 dark:text-slate-100 text-right ${mono ? 'font-mono tabular-nums' : 'font-medium'}`}>
        {value}
      </span>
    </div>
  );
}
