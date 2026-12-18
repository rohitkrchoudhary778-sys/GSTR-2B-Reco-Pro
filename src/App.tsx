import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Upload,
  FileSpreadsheet,
  GitCompareArrows,
  BadgeIndianRupee,
  MailCheck,
  FileBarChart2,
  Building2,
  Settings,
  Sun,
  Moon,
  Menu,
  X,
} from 'lucide-react';
import { NavSection, useAppStore } from './store/useAppStore';
import { DashboardView } from './components/DashboardView';
import { ImportView } from './components/ImportView';
import { ReconciliationView } from './components/ReconciliationView';
import { Gstr2bOnlyView } from './components/Gstr2bOnlyView';
import { VendorFollowupView } from './components/VendorFollowupView';
import { ReportsView } from './components/ReportsView';
import { CompanyMasterView } from './components/CompanyMasterView';
import { SettingsBackupAuditView } from './components/SettingsBackupAuditView';
import { ToastContainer } from './components/ui/ToastContainer';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'books-import', label: 'Books Import', icon: Upload },
  { id: 'gstr2b-import', label: 'GSTR-2B Import', icon: FileSpreadsheet },
  { id: 'reconciliation', label: 'Reconciliation', icon: GitCompareArrows },
  { id: 'gstr2b-only', label: 'GSTR-2B Only', icon: BadgeIndianRupee },
  { id: 'vendor-followup', label: 'Vendor Follow-Up', icon: MailCheck },
  { id: 'reports', label: 'Reports & Exports', icon: FileBarChart2 },
  { id: 'company-master', label: 'Company & GSTIN', icon: Building2 },
  { id: 'settings', label: 'Settings & Backup', icon: Settings },
];

export default function App() {
  const {
    activeSection,
    setActiveSection,
    companies,
    branches,
    gstins,
    financialYears,
    filters,
    setFilters,
    theme,
    setTheme,
    loadBootstrap,
    loadingBootstrap,
  } = useAppStore();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    loadBootstrap();
  }, []);

  const companyBranches = branches.filter((b) => b.company_id === filters.companyId);
  const companyGstins = gstins.filter((g) => g.company_id === filters.companyId);
  const companyFys = financialYears.filter((f) => f.company_id === filters.companyId);
  const activeCompany = companies.find((c) => c.id === filters.companyId);

  const toggleTheme = async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme_preference: next }),
    });
  };

  const renderSection = () => {
    switch (activeSection) {
      case 'dashboard':
        return <DashboardView />;
      case 'books-import':
        return <ImportView sourceType="books" />;
      case 'gstr2b-import':
        return <ImportView sourceType="gstr2b" />;
      case 'reconciliation':
        return <ReconciliationView />;
      case 'gstr2b-only':
        return <Gstr2bOnlyView />;
      case 'vendor-followup':
        return <VendorFollowupView />;
      case 'reports':
        return <ReportsView />;
      case 'company-master':
        return <CompanyMasterView />;
      case 'settings':
        return <SettingsBackupAuditView />;
      default:
        return <DashboardView />;
    }
  };

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === activeSection)?.label || 'Dashboard';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
        <div className="h-16 px-5 flex items-center border-b border-slate-200 dark:border-slate-800">
          <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            GST Recon Pro
          </span>
        </div>

        <nav aria-label="Primary Sidebar Navigation" className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveSection(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
          <div className="font-medium text-slate-700 dark:text-slate-300 truncate">
            {activeCompany?.company_name || 'Select Company'}
          </div>
          <div className="mt-0.5">Local SQLite Storage</div>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/50" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col z-10">
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="text-base font-bold">GST Recon Pro</span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveSection(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean 3-Zone Top Header */}
        <header className="h-16 px-4 lg:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="font-medium text-slate-500 dark:text-slate-400 truncate">
                {activeCompany?.company_code || 'GST'}
              </span>
              <span aria-hidden="true" className="text-slate-400">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                {currentNavLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Workspace Global Scope Filter Toolbar */}
        <div className="px-4 lg:px-6 py-3 bg-white dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div>
              <label htmlFor="scope-company" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Company
              </label>
              <select
                id="scope-company"
                value={filters.companyId}
                onChange={(e) =>
                  setFilters({
                    companyId: Number(e.target.value),
                    ownGstin: 'ALL',
                    branchId: 'ALL',
                    returnPeriod: 'ALL',
                  })
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.company_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="scope-fy" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Financial Year
              </label>
              <select
                id="scope-fy"
                value={filters.financialYear}
                onChange={(e) => setFilters({ financialYear: e.target.value })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono"
              >
                {companyFys.map((f) => (
                  <option key={f.id} value={f.fy_label}>
                    {f.fy_label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="scope-branch" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Branch
              </label>
              <select
                id="scope-branch"
                value={filters.branchId}
                onChange={(e) => setFilters({ branchId: e.target.value, ownGstin: 'ALL' })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Branches</option>
                {companyBranches.map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    {b.branch_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="scope-gstin" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Own GSTIN
              </label>
              <select
                id="scope-gstin"
                value={filters.ownGstin}
                onChange={(e) => setFilters({ ownGstin: e.target.value })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs font-mono"
              >
                <option value="ALL">All GSTINs ({companyGstins.length})</option>
                {companyGstins.map((g) => (
                  <option key={g.id} value={g.gstin}>
                    {g.gstin} ({g.state_code})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="scope-period" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Return Period
              </label>
              <select
                id="scope-period"
                value={filters.returnPeriod}
                onChange={(e) => setFilters({ returnPeriod: e.target.value })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Periods</option>
                {['Apr-2026', 'May-2026', 'Jun-2026', 'Jul-2026', 'Aug-2026', 'Sep-2026', 'Oct-2026', 'Nov-2026', 'Dec-2026', 'Jan-2027', 'Feb-2027', 'Mar-2027'].map(
                  (p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  )
                )}
              </select>
            </div>
          </div>
        </div>

        {/* Main Viewport */}
        <main className="flex-1 p-4 lg:p-6 overflow-x-hidden">
          {loadingBootstrap ? (
            <div className="py-12 text-center text-sm text-slate-500">Initializing local SQLite workspace…</div>
          ) : (
            renderSection()
          )}
        </main>
      </div>

      <ToastContainer />
    </div>
  );
}
