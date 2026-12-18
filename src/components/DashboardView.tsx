import { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip as RechartsTooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Legend,
  AreaChart,
  Area,
} from 'recharts';
import {
  Play,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { NavSection, useAppStore } from '../store/useAppStore';
import { formatINR, formatNumberINR } from '../shared/gstRules';
import { ReconStatusLabel } from './ui/StatusBadge';
import { RECON_STATUSES } from '../shared/types';

interface DashboardPayload {
  kpis: {
    totalBooksInvoices: number;
    totalGstr2bInvoices: number;
    matchedEligibleCount: number;
    matchedEligibleTaxPaise: number;
    missingIn2bCount: number;
    missingIn2bTaxRiskPaise: number;
    valueMismatchCount: number;
    itcUnavailableCount: number;
    probableMatchCount: number;
    gstinErrorCount: number;
    gstr2bOnlyCount: number;
    additionalPotentialItcPaise: number;
    verifiedAdditionalItcPaise: number;
    unverifiedAdditionalItcPaise: number;
    cleanMatchRate: number;
  };
  statusBreakup: Array<{
    status: string;
    invoice_count: number;
    taxable_paise: number;
    tax_paise: number;
  }>;
  gstr2bOnlySummary: {
    invoice_count: number;
    taxable_paise: number;
    tax_paise: number;
    verified_itc_paise: number;
    unverified_itc_paise: number;
  };
  gstinBreakup: Array<{
    gstin: string;
    total_booked: number;
    matched_eligible: number;
    missing_in_2b: number;
    tax_at_risk_paise: number;
    value_mismatch: number;
    itc_not_available: number;
    probable_matches: number;
  }>;
  monthBreakup: Array<{
    month: string;
    total_booked: number;
    matched_eligible: number;
    missing_in_2b: number;
    tax_at_risk_paise: number;
    value_mismatch: number;
    itc_not_available: number;
    additional_itc_paise: number;
    g2b_only_count: number;
  }>;
  vendorRiskChart: Array<{
    vendor_name: string;
    vendor_gstin: string;
    pending_count: number;
    tax_at_risk_paise: number;
  }>;
  lastRun: { created_at: string; tolerance_paise: number } | null;
  workflowState: {
    hasBooksImport: boolean;
    hasGstr2bImport: boolean;
    hasReconciliation: boolean;
    hasBackups: boolean;
  };
}

const STATUS_COLORS: Record<string, string> = {
  [RECON_STATUSES.MATCHED_ITC_ELIGIBLE]: '#16A34A',
  [RECON_STATUSES.MATCHED_VALUE_MISMATCH]: '#D97706',
  [RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE]: '#EA580C',
  [RECON_STATUSES.PROBABLE_MATCH]: '#2563EB',
  [RECON_STATUSES.CHECK_DIFFERENT_GSTIN]: '#7C3AED',
  [RECON_STATUSES.MISSING_IN_2B]: '#DC2626',
};

export function DashboardView() {
  const {
    filters,
    settings,
    dataRevision,
    setActiveSection,
    setReconStatusPreset,
    bumpRevision,
    addToast,
    companies,
  } = useAppStore();

  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningRecon, setRunningRecon] = useState(false);
  const [workflowExpanded, setWorkflowExpanded] = useState(true);

  const numFmt = settings?.number_format || 'indian';

  useEffect(() => {
    let active = true;
    setLoading(true);
    const qs = new URLSearchParams({
      companyId: String(filters.companyId),
      financialYear: filters.financialYear,
      ownGstin: filters.ownGstin,
      branchId: filters.branchId,
      returnPeriod: filters.returnPeriod,
    });
    fetch(`/api/dashboard?${qs}`)
      .then((r) => r.json())
      .then((d) => {
        if (active) {
          setData(d);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, dataRevision]);

  const handleRunRecon = async () => {
    setRunningRecon(true);
    try {
      const res = await fetch('/api/reconcile/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: filters.companyId,
          financialYear: filters.financialYear,
          runBy: 'Dashboard Trigger',
        }),
      });
      if (!res.ok) throw new Error('Reconciliation failed');
      const result = await res.json();
      bumpRevision();
      addToast({
        type: 'success',
        title: 'Reconciliation Completed',
        message: `Processed ${result.stats.totalBooks} Books & ${result.stats.totalGstr2b} GSTR-2B invoices.`,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Reconciliation Error',
        message: err instanceof Error ? err.message : 'Unable to run reconciliation',
      });
    } finally {
      setRunningRecon(false);
    }
  };

  const openReconWithStatus = (status: string) => {
    setReconStatusPreset(status);
    setActiveSection('reconciliation');
  };

  if (loading && !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-24 rounded-xl bg-slate-200 dark:bg-slate-800" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl bg-slate-200 dark:bg-slate-800" />
          ))}
        </div>
      </div>
    );
  }

  const kpis = data?.kpis;
  const wf = data?.workflowState;
  const workflowSteps: Array<{ step: number; label: string; done: boolean; target: NavSection }> = [
    { step: 1, label: 'Select Company', done: companies.length > 0, target: 'company-master' },
    { step: 2, label: 'Select FY', done: Boolean(filters.financialYear), target: 'company-master' },
    { step: 3, label: 'Select GSTIN & Period', done: true, target: 'company-master' },
    { step: 4, label: 'Import Books', done: Boolean(wf?.hasBooksImport), target: 'books-import' },
    { step: 5, label: 'Import GSTR-2B', done: Boolean(wf?.hasGstr2bImport), target: 'gstr2b-import' },
    { step: 6, label: 'Review Validation', done: Boolean(wf?.hasBooksImport && wf?.hasGstr2bImport), target: 'books-import' },
    { step: 7, label: 'Run Reconciliation', done: Boolean(wf?.hasReconciliation), target: 'reconciliation' },
    { step: 8, label: 'View Dashboard', done: Boolean(wf?.hasReconciliation), target: 'dashboard' },
    { step: 9, label: 'Review Exceptions', done: (kpis?.probableMatchCount || 0) + (kpis?.gstinErrorCount || 0) === 0, target: 'reconciliation' },
    { step: 10, label: 'Vendor Follow-ups', done: (kpis?.missingIn2bCount || 0) === 0, target: 'vendor-followup' },
    { step: 11, label: 'Verify 2B-Only ITC', done: (kpis?.gstr2bOnlyCount || 0) === 0, target: 'gstr2b-only' },
    { step: 12, label: 'Generate Reports', done: Boolean(wf?.hasReconciliation), target: 'reports' },
    { step: 13, label: 'Database Backup', done: Boolean(wf?.hasBackups), target: 'settings' },
  ];

  const pieData = (data?.statusBreakup || [])
    .filter((s) => s.invoice_count > 0)
    .map((s) => ({
      name: s.status,
      value: s.invoice_count,
      taxRupees: s.tax_paise / 100,
      color: STATUS_COLORS[s.status] || '#64748B',
    }));

  const monthChartData = (data?.monthBreakup || []).map((m) => ({
    month: m.month,
    Matched: m.matched_eligible,
    Mismatch: m.value_mismatch,
    'ITC Unavail': m.itc_not_available,
    'Missing in 2B': m.missing_in_2b,
    taxRisk: Number((m.tax_at_risk_paise / 100).toFixed(2)),
    additionalItc: Number((m.additional_itc_paise / 100).toFixed(2)),
  }));

  const gstinChartData = (data?.gstinBreakup || []).map((g) => ({
    gstin: g.gstin.slice(0, 6) + '…' + g.gstin.slice(-3),
    fullGstin: g.gstin,
    Matched: g.matched_eligible,
    Mismatch: g.value_mismatch,
    'ITC Unavail': g.itc_not_available,
    'Missing in 2B': g.missing_in_2b,
  }));

  const vendorChartData = (data?.vendorRiskChart || []).map((v) => ({
    vendor: v.vendor_name.length > 20 ? v.vendor_name.slice(0, 19) + '…' : v.vendor_name,
    taxAtRisk: Number((v.tax_at_risk_paise / 100).toFixed(2)),
    count: v.pending_count,
  }));

  return (
    <div className="space-y-6">
      {/* Header Banner & Primary CTA */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Reconciliation Command Center
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1">
            <span>FY {filters.financialYear}</span>
            <span aria-hidden="true">·</span>
            <span>Tolerance Rs. {((settings?.tolerance_paise ?? 100) / 100).toFixed(2)}</span>
            <span aria-hidden="true">·</span>
            <span>
              Last Run: {data?.lastRun ? data.lastRun.created_at : 'Not run yet'}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setActiveSection('reports')}
            className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            Export MIS Reports
          </button>
          <button
            type="button"
            onClick={handleRunRecon}
            disabled={runningRecon}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-4 h-4" />
            {runningRecon ? 'Reconciling…' : 'Run Reconciliation'}
          </button>
        </div>
      </div>

      {/* 13-Step Guided Accounting Workflow */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Guided GSTR-2B Reconciliation Workflow (13 Steps)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Click any step below to jump directly to that operational module
            </p>
          </div>
          <button
            type="button"
            onClick={() => setWorkflowExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white px-2.5 py-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {workflowExpanded ? (
              <>
                Hide steps <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                Show steps <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>

        {workflowExpanded && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-7 gap-2 mt-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            {workflowSteps.map((ws) => (
              <button
                key={ws.step}
                type="button"
                onClick={() => setActiveSection(ws.target)}
                className="flex items-start gap-2 text-left p-2 rounded-lg border border-slate-200/80 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
              >
                {ws.done ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                    Step {ws.step}
                  </div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                    {ws.label}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* 12 Headline KPIs */}
      <section aria-label="Headline Reconciliation KPIs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            label="Total Books Invoices"
            value={String(kpis?.totalBooksInvoices ?? 0)}
            subtext="Purchase register entries in scope"
            onClick={() => openReconWithStatus('ALL')}
          />
          <KpiCard
            label="Total GSTR-2B Invoices"
            value={String(kpis?.totalGstr2bInvoices ?? 0)}
            subtext="Supplier B2B records imported"
            onClick={() => setActiveSection('gstr2b-import')}
          />
          <KpiCard
            label="Cleanly Matched (ITC Eligible)"
            value={String(kpis?.matchedEligibleCount ?? 0)}
            subtext={`${formatINR(kpis?.matchedEligibleTaxPaise || 0, numFmt)} eligible 2B tax`}
            tone="emerald"
            onClick={() => openReconWithStatus(RECON_STATUSES.MATCHED_ITC_ELIGIBLE)}
          />
          <KpiCard
            label="Clean-Match Rate"
            value={`${(kpis?.cleanMatchRate ?? 0).toFixed(1)}%`}
            subtext="Cleanly Matched Eligible / Total Books × 100"
            tone="blue"
            onClick={() => openReconWithStatus(RECON_STATUSES.MATCHED_ITC_ELIGIBLE)}
          />

          <KpiCard
            label="Missing in GSTR-2B (Count)"
            value={String(kpis?.missingIn2bCount ?? 0)}
            subtext="Requires vendor GSTR-1 follow-up"
            tone="rose"
            onClick={() => openReconWithStatus(RECON_STATUSES.MISSING_IN_2B)}
          />
          <KpiCard
            label="Missing in GSTR-2B (Tax at Risk)"
            value={formatINR(kpis?.missingIn2bTaxRiskPaise || 0, numFmt)}
            subtext="Unmatched Books ITC exposure"
            tone="rose"
            onClick={() => setActiveSection('vendor-followup')}
          />
          <KpiCard
            label="Value Mismatch Invoices"
            value={String(kpis?.valueMismatchCount ?? 0)}
            subtext="Taxable or tax variance > tolerance"
            tone="amber"
            onClick={() => openReconWithStatus(RECON_STATUSES.MATCHED_VALUE_MISMATCH)}
          />
          <KpiCard
            label="ITC Unavailable in 2B"
            value={String(kpis?.itcUnavailableCount ?? 0)}
            subtext="Matched but flagged No in GSTR-2B"
            tone="amber"
            onClick={() => openReconWithStatus(RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE)}
          />

          <KpiCard
            label="Probable Matches"
            value={String(kpis?.probableMatchCount ?? 0)}
            subtext="Verify invoice number format"
            tone="blue"
            onClick={() => openReconWithStatus(RECON_STATUSES.PROBABLE_MATCH)}
          />
          <KpiCard
            label="Possible Vendor GSTIN Error"
            value={String(kpis?.gstinErrorCount ?? 0)}
            subtext="Same invoice no & value, diff GSTIN"
            tone="violet"
            onClick={() => openReconWithStatus(RECON_STATUSES.CHECK_DIFFERENT_GSTIN)}
          />
          <KpiCard
            label="In GSTR-2B Only (Not Booked)"
            value={String(kpis?.gstr2bOnlyCount ?? 0)}
            subtext="Pending verification in accounts"
            onClick={() => setActiveSection('gstr2b-only')}
          />
          <KpiCard
            label="Additional Potential ITC"
            value={formatINR(kpis?.additionalPotentialItcPaise || 0, numFmt)}
            subtext={`Verified: ${formatINR(kpis?.verifiedAdditionalItcPaise || 0, numFmt)}`}
            tone="emerald"
            onClick={() => setActiveSection('gstr2b-only')}
          />
        </div>
      </section>

      {/* Status-wise Breakup & Separate GSTR-2B-Only Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Books Reconciliation Status Breakup (All 6 Classifications)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click any classification to inspect underlying invoices
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="text-left px-5 py-2.5">Reconciliation Status</th>
                  <th className="text-right px-4 py-2.5">Invoices</th>
                  <th className="text-right px-4 py-2.5">Taxable Value (INR)</th>
                  <th className="text-right px-5 py-2.5">Tax Value (INR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(data?.statusBreakup || []).map((row) => (
                  <tr
                    key={row.status}
                    onClick={() => openReconWithStatus(row.status)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                  >
                    <td className="px-5 py-3">
                      <ReconStatusLabel status={row.status} />
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {row.invoice_count}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {formatNumberINR(row.taxable_paise, numFmt)}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {formatNumberINR(row.tax_paise, numFmt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Separate GSTR-2B Only Summary */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                GSTR-2B Only — Not Booked
              </h2>
              <button
                type="button"
                onClick={() => setActiveSection('gstr2b-only')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Verify Queue <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Kept separate from Books reconciliation. Verify physical/e-invoice copies before claiming ITC.
            </p>

            <div className="mt-5 space-y-3 divide-y divide-slate-100 dark:divide-slate-800">
              <div className="flex items-center justify-between pt-2">
                <span className="text-xs text-slate-600 dark:text-slate-400">Unbooked 2B Invoices</span>
                <span className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {data?.gstr2bOnlySummary.invoice_count || 0}
                </span>
              </div>
              <div className="flex items-center justify-between pt-3">
                <span className="text-xs text-slate-600 dark:text-slate-400">Total 2B-Only Taxable</span>
                <span className="text-sm font-mono tabular-nums text-slate-800 dark:text-slate-200">
                  {formatINR(data?.gstr2bOnlySummary.taxable_paise || 0, numFmt)}
                </span>
              </div>
              <div className="flex items-center justify-between pt-3">
                <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                  Verified Eligible ITC
                </span>
                <span className="text-sm font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatINR(data?.gstr2bOnlySummary.verified_itc_paise || 0, numFmt)}
                </span>
              </div>
              <div className="flex items-center justify-between pt-3">
                <span className="text-xs text-amber-700 dark:text-amber-400 font-medium">
                  Unverified Potential ITC
                </span>
                <span className="text-sm font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                  {formatINR(data?.gstr2bOnlySummary.unverified_itc_paise || 0, numFmt)}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Statutory Control: Appearance in GSTR-2B does not automatically confer legal ITC eligibility under Section 16 CGST Act.
            </p>
          </div>
        </div>
      </div>

      {/* 6 Interactive Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Chart 1: Reconciliation Status Distribution */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
            Reconciliation Status Distribution
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Invoice count breakdown across all active Books classifications
          </p>
          <div className="h-64">
            {pieData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={88}
                    paddingAngle={2}
                  >
                    {pieData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.color} />
                    ))}
                  </Pie>
                  <RechartsTooltip
                    formatter={(val: any, name: any) => [`${val} invoices`, String(name)]}
                    contentStyle={{
                      backgroundColor: '#0F172A',
                      border: 'none',
                      borderRadius: '8px',
                      color: '#F8FAFC',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <EmptyChartState />
            )}
          </div>
        </div>

        {/* Chart 2: Month-wise Reconciliation */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
            Month-wise Reconciliation Status
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Matched vs Mismatch vs ITC Unavailable vs Missing in GSTR-2B
          </p>
          <div className="h-64">
            {monthChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <RechartsTooltip />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="Matched" stackId="a" fill="#16A34A" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="Mismatch" stackId="a" fill="#D97706" />
                  <Bar dataKey="ITC Unavail" stackId="a" fill="#EA580C" />
                  <Bar dataKey="Missing in 2B" stackId="a" fill="#DC2626" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyChartState />
            )}
          </div>
        </div>

        {/* Chart 3: GSTIN-wise Reconciliation */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
            GSTIN-wise Reconciliation Performance
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Invoice status distribution across registered company GSTINs
          </p>
          <div className="h-64">
            {gstinChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={gstinChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="gstin" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                  <RechartsTooltip />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="Matched" fill="#16A34A" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Mismatch" fill="#D97706" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Missing in 2B" fill="#DC2626" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyChartState />
            )}
          </div>
        </div>

        {/* Chart 4 & 5: ITC at Risk vs Additional ITC Opportunity */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
            ITC at Risk vs Additional ITC Opportunity (INR)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Monthly tax exposure on Missing in 2B vs Unbooked GSTR-2B credit
          </p>
          <div className="h-64">
            {monthChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={monthChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94A3B8" strokeOpacity={0.25} vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <RechartsTooltip formatter={(val: any) => [`₹${Number(val).toLocaleString('en-IN')}`]} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area
                    type="monotone"
                    dataKey="taxRisk"
                    name="ITC at Risk (Missing in 2B)"
                    stroke="#DC2626"
                    fill="#DC2626"
                    fillOpacity={0.18}
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="additionalItc"
                    name="Additional 2B-Only Opportunity"
                    stroke="#2563EB"
                    fill="#2563EB"
                    fillOpacity={0.18}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <EmptyChartState />
            )}
          </div>
        </div>
      </div>

      {/* Chart 6: Vendor-wise Pending Follow-up */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Vendor-wise Pending Follow-up Exposure (INR)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Top vendors with unresolved Missing in GSTR-2B tax exposure
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveSection('vendor-followup')}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
          >
            Open Vendor Follow-Up →
          </button>
        </div>
        <div className="h-56">
          {vendorChartData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={vendorChartData} layout="vertical" margin={{ left: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94A3B8" strokeOpacity={0.25} horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="vendor" width={185} tick={{ fontSize: 11 }} />
                <RechartsTooltip formatter={(val: any) => [`₹${Number(val).toLocaleString('en-IN')}`, 'Tax at Risk']} />
                <Bar dataKey="taxAtRisk" name="Tax at Risk (INR)" fill="#DC2626" radius={[0, 4, 4, 0]} barSize={22} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <EmptyChartState message="No pending vendor follow-up items for the selected scope." />
          )}
        </div>
      </div>

      {/* GSTIN-Wise Breakup Table & Month-Wise Breakup Table */}
      <div className="grid grid-cols-1 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              GSTIN-wise Reconciliation Breakup
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="text-left px-5 py-2.5">GSTIN</th>
                  <th className="text-right px-3 py-2.5">Total Booked</th>
                  <th className="text-right px-3 py-2.5">Matched - ITC Eligible</th>
                  <th className="text-right px-3 py-2.5">Missing in 2B</th>
                  <th className="text-right px-3 py-2.5">Tax at Risk (INR)</th>
                  <th className="text-right px-3 py-2.5">Value Mismatch</th>
                  <th className="text-right px-3 py-2.5">ITC Not Avail</th>
                  <th className="text-right px-5 py-2.5">Probable Matches</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(data?.gstinBreakup || []).map((g) => (
                  <tr key={g.gstin} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-2.5 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {g.gstin}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{g.total_booked}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {g.matched_eligible}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-700 dark:text-rose-400">
                      {g.missing_in_2b}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-rose-700 dark:text-rose-400">
                      {formatNumberINR(g.tax_at_risk_paise, numFmt)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {g.value_mismatch}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-orange-700 dark:text-orange-400">
                      {g.itc_not_available}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums text-blue-700 dark:text-blue-400">
                      {g.probable_matches}
                    </td>
                  </tr>
                ))}
                {(data?.gstinBreakup || []).length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-5 py-6 text-center text-xs text-slate-500">
                      No GSTIN reconciliation data for the selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Month-wise Reconciliation Breakup
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="text-left px-5 py-2.5">Month</th>
                  <th className="text-right px-3 py-2.5">Total Booked</th>
                  <th className="text-right px-3 py-2.5">Matched - ITC Eligible</th>
                  <th className="text-right px-3 py-2.5">Missing in 2B</th>
                  <th className="text-right px-3 py-2.5">Tax at Risk (INR)</th>
                  <th className="text-right px-3 py-2.5">Value Mismatch</th>
                  <th className="text-right px-3 py-2.5">ITC Not Avail</th>
                  <th className="text-right px-5 py-2.5">Additional ITC Opp. (INR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {(data?.monthBreakup || []).map((m) => (
                  <tr key={m.month} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="px-5 py-2.5 font-medium text-slate-900 dark:text-slate-100">{m.month}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">{m.total_booked}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {m.matched_eligible}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-700 dark:text-rose-400">
                      {m.missing_in_2b}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-rose-700 dark:text-rose-400">
                      {formatNumberINR(m.tax_at_risk_paise, numFmt)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                      {m.value_mismatch}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-orange-700 dark:text-orange-400">
                      {m.itc_not_available}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums font-medium text-blue-700 dark:text-blue-400">
                      {formatNumberINR(m.additional_itc_paise, numFmt)}
                    </td>
                  </tr>
                ))}
                {(data?.monthBreakup || []).length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-5 py-6 text-center text-xs text-slate-500">
                      No monthly data available for the selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  subtext,
  tone = 'neutral',
  onClick,
}: {
  label: string;
  value: string;
  subtext: string;
  tone?: 'neutral' | 'emerald' | 'rose' | 'amber' | 'blue' | 'violet';
  onClick?: () => void;
}) {
  const toneText = {
    neutral: 'text-slate-900 dark:text-slate-100',
    emerald: 'text-emerald-700 dark:text-emerald-400',
    rose: 'text-rose-700 dark:text-rose-400',
    amber: 'text-amber-700 dark:text-amber-400',
    blue: 'text-blue-700 dark:text-blue-400',
    violet: 'text-violet-700 dark:text-violet-400',
  }[tone];

  return (
    <button
      type="button"
      onClick={onClick}
      className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-blue-400 dark:hover:border-blue-600 transition-colors"
    >
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">{label}</div>
      <div className={`text-xl font-bold font-mono tabular-nums mt-1.5 ${toneText}`}>{value}</div>
      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 truncate">{subtext}</div>
    </button>
  );
}

function EmptyChartState({ message = 'No data available for current filter selection.' }: { message?: string }) {
  return (
    <div className="h-full flex items-center justify-center text-xs text-slate-400 dark:text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
      {message}
    </div>
  );
}
