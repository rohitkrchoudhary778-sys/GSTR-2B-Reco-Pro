import { useState } from 'react';
import { Building2, MapPin, Plus } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { extractStateFromGstin, isValidGstin } from '../shared/gstRules';

export function CompanyMasterView() {
  const {
    companies,
    branches,
    gstins,
    financialYears,
    filters,
    setFilters,
    loadBootstrap,
    addToast,
  } = useAppStore();

  const [newCompany, setNewCompany] = useState({
    company_name: '',
    company_code: '',
    address: '',
    financial_year: '2026-27',
  });

  const [newBranch, setNewBranch] = useState({
    branch_name: '',
    branch_location: '',
    address: '',
  });

  const [newGstin, setNewGstin] = useState({
    gstin: '',
    branch_id: '',
  });

  const [newFy, setNewFy] = useState('2027-28');

  const activeBranches = branches.filter((b) => b.company_id === filters.companyId);
  const activeGstins = gstins.filter((g) => g.company_id === filters.companyId);
  const activeFys = financialYears.filter((f) => f.company_id === filters.companyId);

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/companies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newCompany),
    });
    const json = await res.json();
    if (!res.ok) {
      addToast({ type: 'error', title: 'Error', message: json.error });
      return;
    }
    addToast({ type: 'success', title: 'Company Created', message: newCompany.company_name });
    setNewCompany({ company_name: '', company_code: '', address: '', financial_year: '2026-27' });
    await loadBootstrap();
    setFilters({ companyId: json.id, ownGstin: 'ALL', branchId: 'ALL', returnPeriod: 'ALL' });
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/branches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ company_id: filters.companyId, ...newBranch }),
    });
    const json = await res.json();
    if (!res.ok) {
      addToast({ type: 'error', title: 'Error', message: json.error });
      return;
    }
    addToast({ type: 'success', title: 'Branch Added', message: newBranch.branch_name });
    setNewBranch({ branch_name: '', branch_location: '', address: '' });
    await loadBootstrap();
  };

  const handleCreateGstin = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newGstin.gstin.trim().toUpperCase();
    if (!isValidGstin(clean)) {
      addToast({ type: 'error', title: 'Invalid GSTIN', message: 'Enter a valid 15-character Indian GSTIN.' });
      return;
    }
    const res = await fetch('/api/gstins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        company_id: filters.companyId,
        branch_id: newGstin.branch_id ? Number(newGstin.branch_id) : null,
        gstin: clean,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      addToast({ type: 'error', title: 'Error', message: json.error });
      return;
    }
    addToast({ type: 'success', title: 'GSTIN Registered', message: `${clean} (${json.state_name})` });
    setNewGstin({ gstin: '', branch_id: '' });
    await loadBootstrap();
  };

  const handleAddFy = async (e: React.FormEvent) => {
    e.preventDefault();
    const startYear = Number(newFy.slice(0, 4)) || 2026;
    const res = await fetch('/api/financial-years', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        company_id: filters.companyId,
        fy_label: newFy.trim(),
        start_date: `${startYear}-04-01`,
        end_date: `${startYear + 1}-03-31`,
      }),
    });
    if (res.ok) {
      addToast({ type: 'success', title: 'Financial Year Added', message: newFy });
      await loadBootstrap();
    }
  };

  const toggleGstinActive = async (g: any) => {
    await fetch(`/api/gstins/${g.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ branch_id: g.branch_id, is_active: g.is_active ? 0 : 1 }),
    });
    await loadBootstrap();
  };

  const previewState = newGstin.gstin.length >= 2 ? extractStateFromGstin(newGstin.gstin) : null;

  return (
    <div className="space-y-6">
      <div className="pb-2 border-b border-slate-200 dark:border-slate-800">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Company, Branch & GSTIN Master
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Configure multiple companies, branches, GSTINs, and financial years. No GSTIN or FY is hardcoded.
        </p>
      </div>

      {/* Companies List + Create Company */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-600" />
            <h2 className="text-sm font-semibold">Registered Companies</h2>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {companies.map((c) => (
              <div
                key={c.id}
                className={`p-4 flex items-center justify-between gap-4 ${
                  c.id === filters.companyId ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''
                }`}
              >
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {c.company_name} <span className="font-mono text-xs text-slate-500">({c.company_code})</span>
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">{c.address || 'No address specified'}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setFilters({ companyId: c.id, ownGstin: 'ALL', branchId: 'ALL', returnPeriod: 'ALL' })}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap ${
                    c.id === filters.companyId
                      ? 'bg-blue-600 text-white'
                      : 'border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {c.id === filters.companyId ? 'Active Company' : 'Switch to Company'}
                </button>
              </div>
            ))}
          </div>
        </div>

        <form
          onSubmit={handleCreateCompany}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Add New Company</h2>
          <div>
            <label className="block text-xs font-medium mb-1">Company Name *</label>
            <input
              required
              type="text"
              value={newCompany.company_name}
              onChange={(e) => setNewCompany((s) => ({ ...s, company_name: e.target.value }))}
              placeholder="e.g., Acme Industries Pvt Ltd"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium mb-1">Company Code *</label>
              <input
                required
                type="text"
                value={newCompany.company_code}
                onChange={(e) => setNewCompany((s) => ({ ...s, company_code: e.target.value }))}
                placeholder="ACME"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Initial FY</label>
              <input
                required
                type="text"
                value={newCompany.financial_year}
                onChange={(e) => setNewCompany((s) => ({ ...s, financial_year: e.target.value }))}
                placeholder="2026-27"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Registered Address</label>
            <input
              type="text"
              value={newCompany.address}
              onChange={(e) => setNewCompany((s) => ({ ...s, address: e.target.value }))}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
            />
          </div>
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
          >
            <Plus className="w-3.5 h-3.5" /> Create Company
          </button>
        </form>
      </div>

      {/* Branches & GSTINs for Active Company */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* GSTIN Master */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">GSTIN Master (Active Company)</h2>
          </div>
          <form onSubmit={handleCreateGstin} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              required
              type="text"
              maxLength={15}
              value={newGstin.gstin}
              onChange={(e) => setNewGstin((s) => ({ ...s, gstin: e.target.value.toUpperCase() }))}
              placeholder="15-digit GSTIN"
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono"
            />
            <select
              value={newGstin.branch_id}
              onChange={(e) => setNewGstin((s) => ({ ...s, branch_id: e.target.value }))}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs"
            >
              <option value="">Link Branch (Optional)</option>
              {activeBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.branch_name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
            >
              <Plus className="w-3.5 h-3.5" /> Add GSTIN
            </button>
          </form>
          {previewState && (
            <div className="text-[11px] text-slate-500">
              Detected State: <strong className="text-slate-800 dark:text-slate-200">{previewState.stateName}</strong> (Code {previewState.stateCode})
            </div>
          )}

          <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
            {activeGstins.map((g) => (
              <div key={g.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">{g.gstin}</div>
                  <div className="text-slate-500">
                    {g.state_name} ({g.state_code}) · Branch: {g.branch_name || 'Unassigned'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleGstinActive(g)}
                  className={`px-2.5 py-1 rounded text-xs font-medium ${
                    g.is_active
                      ? 'text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800'
                      : 'text-slate-500 border border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {g.is_active ? 'Active' : 'Inactive'}
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Branches & Financial Years */}
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-blue-600" />
              <h2 className="text-sm font-semibold">Branch Master</h2>
            </div>
            <form onSubmit={handleCreateBranch} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                required
                type="text"
                value={newBranch.branch_name}
                onChange={(e) => setNewBranch((s) => ({ ...s, branch_name: e.target.value }))}
                placeholder="Branch Name"
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={newBranch.branch_location}
                onChange={(e) => setNewBranch((s) => ({ ...s, branch_location: e.target.value }))}
                placeholder="City / State"
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
              >
                <Plus className="w-3.5 h-3.5" /> Add Branch
              </button>
            </form>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
              {activeBranches.map((b) => (
                <div key={b.id} className="py-2 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-medium text-slate-900 dark:text-slate-100">{b.branch_name}</div>
                    <div className="text-slate-500">{b.branch_location || b.address}</div>
                  </div>
                  <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                    {b.is_active ? 'Active' : 'Inactive'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h2 className="text-sm font-semibold">Financial Years</h2>
            <form onSubmit={handleAddFy} className="flex gap-2">
              <input
                required
                type="text"
                value={newFy}
                onChange={(e) => setNewFy(e.target.value)}
                placeholder="e.g., 2027-28"
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono"
              />
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
              >
                Add FY
              </button>
            </form>
            <div className="flex flex-wrap gap-3 text-xs pt-1">
              {activeFys.map((f) => (
                <span key={f.id} className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                  {f.fy_label} ({f.start_date} to {f.end_date})
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
