import { useEffect, useState } from 'react';
import {
  Save,
  Database,
  Download,
  Upload,
  ShieldCheck,
  RotateCcw,
  CheckCircle2,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { DEFAULT_NORMALISATION_RULES, NormalisationRules } from '../shared/types';
import { normaliseInvoiceNumber } from '../shared/gstRules';
import { ConfirmDialog } from './ui/ConfirmDialog';

export function SettingsBackupAuditView() {
  const {
    settings,
    gstins,
    financialYears,
    filters,
    loadBootstrap,
    bumpRevision,
    setTheme,
    addToast,
  } = useAppStore();

  const [tab, setTab] = useState<'settings' | 'backup' | 'audit'>('settings');

  // Settings form state
  const [toleranceRupees, setToleranceRupees] = useState(
    ((settings?.tolerance_paise ?? 100) / 100).toFixed(2)
  );
  const [normRules, setNormRules] = useState<NormalisationRules>(
    settings?.normalisation_rules || DEFAULT_NORMALISATION_RULES
  );
  const [defaultFy, setDefaultFy] = useState(settings?.default_financial_year || '2026-27');
  const [dateFormat, setDateFormat] = useState(settings?.date_format || 'DD-MM-YYYY');
  const [numberFormat, setNumberFormat] = useState<'indian' | 'international'>(
    settings?.number_format || 'indian'
  );
  const [defaultGstin, setDefaultGstin] = useState(settings?.default_gstin || '');
  const [themePref, setThemePref] = useState<'light' | 'dark'>(
    settings?.theme_preference || 'light'
  );
  const [autoBackup, setAutoBackup] = useState(Boolean(settings?.auto_backup_enabled));
  const [savingSettings, setSavingSettings] = useState(false);
  const [sampleInv, setSampleInv] = useState(' BFL/26-27.01_42 ');

  // Backup state
  const [backups, setBackups] = useState<any[]>([]);
  const [integrityMsg, setIntegrityMsg] = useState<string | null>(null);
  const [restoreTargetId, setRestoreTargetId] = useState<number | null>(null);
  const [uploadRestoreFile, setUploadRestoreFile] = useState<File | null>(null);

  // Audit state
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditActionFilter, setAuditActionFilter] = useState('ALL');

  const loadBackups = async () => {
    const res = await fetch('/api/backup/list');
    if (res.ok) setBackups(await res.json());
  };

  const loadAudit = async () => {
    const qs = new URLSearchParams({
      companyId: String(filters.companyId),
      action: auditActionFilter,
    });
    const res = await fetch(`/api/audit-logs?${qs}`);
    if (res.ok) setAuditLogs(await res.json());
  };

  useEffect(() => {
    if (settings) {
      setToleranceRupees((settings.tolerance_paise / 100).toFixed(2));
      setNormRules(settings.normalisation_rules || DEFAULT_NORMALISATION_RULES);
      setDefaultFy(settings.default_financial_year);
      setDateFormat(settings.date_format);
      setNumberFormat(settings.number_format);
      setDefaultGstin(settings.default_gstin);
      setThemePref(settings.theme_preference);
      setAutoBackup(settings.auto_backup_enabled);
    }
  }, [settings]);

  useEffect(() => {
    if (tab === 'backup') loadBackups();
    if (tab === 'audit') loadAudit();
  }, [tab, auditActionFilter, filters.companyId]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const tolerancePaise = Math.max(0, Math.round(Number(toleranceRupees) * 100));
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tolerance_paise: tolerancePaise,
          normalisation_rules: normRules,
          default_financial_year: defaultFy,
          date_format: dateFormat,
          number_format: numberFormat,
          default_gstin: defaultGstin,
          theme_preference: themePref,
          auto_backup_enabled: autoBackup,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error('Failed to save settings');
      setTheme(themePref);
      await loadBootstrap();
      bumpRevision();
      addToast({
        type: 'success',
        title: 'Settings Saved',
        message:
          json.recalculatedRuns > 0
            ? `Reconciliation recalculated across ${json.recalculatedRuns} dataset(s).`
            : 'Preferences updated.',
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Save Failed',
        message: err instanceof Error ? err.message : 'Error saving settings',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateBackup = async () => {
    const res = await fetch('/api/backup/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backupType: 'manual' }),
    });
    const json = await res.json();
    if (res.ok) {
      addToast({
        type: 'success',
        title: 'SQLite Backup Created',
        message: `${json.file_name} · Integrity: ${json.integrity_status}`,
      });
      loadBackups();
      bumpRevision();
    }
  };

  const handleVerifyIntegrity = async () => {
    const res = await fetch('/api/backup/verify');
    const json = await res.json();
    setIntegrityMsg(json.ok ? 'Database integrity verified: OK' : `Integrity issue: ${json.result}`);
  };

  const confirmRestore = async () => {
    if (restoreTargetId !== null) {
      const res = await fetch('/api/backup/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ backupId: restoreTargetId, confirmOverwrite: true }),
      });
      setRestoreTargetId(null);
      if (res.ok) {
        addToast({ type: 'success', title: 'Database Restored', message: 'Reloaded restored SQLite snapshot.' });
        await loadBootstrap();
        bumpRevision();
        loadBackups();
      }
    } else if (uploadRestoreFile) {
      const fd = new FormData();
      fd.append('file', uploadRestoreFile);
      fd.append('confirmOverwrite', 'true');
      const res = await fetch('/api/backup/upload-restore', { method: 'POST', body: fd });
      setUploadRestoreFile(null);
      if (res.ok) {
        addToast({ type: 'success', title: 'Uploaded Backup Restored' });
        await loadBootstrap();
        bumpRevision();
        loadBackups();
      } else {
        const err = await res.json();
        addToast({ type: 'error', title: 'Restore Failed', message: err.error });
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Settings, Backup & Audit Trail
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Configure tolerance, invoice normalisation rules, local SQLite backups, and review every recorded action.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start">
          {(['settings', 'backup', 'audit'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                tab === t
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t === 'backup' ? 'Backup & Restore' : t === 'audit' ? 'Audit Trail' : 'Settings'}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: SETTINGS */}
      {tab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <h2 className="text-sm font-semibold">Reconciliation Parameters</h2>
            <div>
              <label htmlFor="tolerance-input" className="block text-xs font-medium mb-1">
                Matching Tolerance (INR Rs.)
              </label>
              <input
                id="tolerance-input"
                type="number"
                step="0.01"
                min="0"
                value={toleranceRupees}
                onChange={(e) => setToleranceRupees(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Default Rs. 1.00. Changing tolerance automatically recalculates reconciliation results while preserving raw invoice data.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Default Financial Year</label>
                <select
                  value={defaultFy}
                  onChange={(e) => setDefaultFy(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono"
                >
                  {financialYears.map((f) => (
                    <option key={f.id} value={f.fy_label}>
                      {f.fy_label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Default GSTIN</label>
                <select
                  value={defaultGstin}
                  onChange={(e) => setDefaultGstin(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono"
                >
                  <option value="">All GSTINs</option>
                  {gstins.map((g) => (
                    <option key={g.id} value={g.gstin}>
                      {g.gstin}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Date Format</label>
                <select
                  value={dateFormat}
                  onChange={(e) => setDateFormat(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
                >
                  <option value="DD-MM-YYYY">DD-MM-YYYY</option>
                  <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                  <option value="DD-MMM-YYYY">DD-MMM-YYYY</option>
                  <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Number Formatting</label>
                <select
                  value={numberFormat}
                  onChange={(e) => setNumberFormat(e.target.value as 'indian' | 'international')}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
                >
                  <option value="indian">Indian (1,23,456.00)</option>
                  <option value="international">International (123,456.00)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="block text-xs font-medium mb-1">Theme Preference</label>
                <select
                  value={themePref}
                  onChange={(e) => setThemePref(e.target.value as 'light' | 'dark')}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
                >
                  <option value="light">Light Theme</option>
                  <option value="dark">Dark Theme</option>
                </select>
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={autoBackup}
                    onChange={(e) => setAutoBackup(e.target.checked)}
                  />
                  Enable Automatic Local Backup
                </label>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-3">
              <h2 className="text-sm font-semibold">Invoice Number Normalisation Rules</h2>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {[
                  { key: 'uppercase', label: 'Convert to UPPERCASE' },
                  { key: 'trim', label: 'Trim leading/trailing spaces' },
                  { key: 'removeSlash', label: 'Remove slash (/)' },
                  { key: 'removeHyphen', label: 'Remove hyphen (-)' },
                  { key: 'removeDot', label: 'Remove full stop (.)' },
                  { key: 'removeUnderscore', label: 'Remove underscore (_)' },
                  { key: 'removeSpaces', label: 'Remove internal spaces' },
                ].map((item) => (
                  <label key={item.key} className="inline-flex items-center gap-2 py-1">
                    <input
                      type="checkbox"
                      checked={Boolean(normRules[item.key as keyof NormalisationRules])}
                      onChange={(e) =>
                        setNormRules((prev) => ({ ...prev, [item.key]: e.target.checked }))
                      }
                    />
                    {item.label}
                  </label>
                ))}
              </div>

              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 p-3 space-y-2 text-xs">
                <label className="block font-medium text-slate-600 dark:text-slate-400">
                  Live Normalisation Tester
                </label>
                <div className="flex items-center gap-3">
                  <input
                    type="text"
                    value={sampleInv}
                    onChange={(e) => setSampleInv(e.target.value)}
                    className="flex-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 font-mono"
                  />
                  <span className="text-slate-400">→</span>
                  <span className="font-mono font-bold text-blue-600 dark:text-blue-400">
                    {normaliseInvoiceNumber(sampleInv, normRules)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                <Save className="w-4 h-4" />
                {savingSettings ? 'Saving & Recalculating…' : 'Save Settings & Apply'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* TAB 2: BACKUP & RESTORE */}
      {tab === 'backup' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Database className="w-4 h-4 text-blue-600" /> Local SQLite Database Management
              </h2>
              <p className="text-xs text-slate-500">
                Backup Location: <span className="font-mono">{settings?.backup_location}</span>
              </p>
              {integrityMsg && (
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 pt-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> {integrityMsg}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleVerifyIntegrity}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ShieldCheck className="w-3.5 h-3.5" /> Verify DB Integrity
              </button>
              <a
                href="/api/backup/download/current"
                download
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" /> Export Live DB
              </a>
              <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                <Upload className="w-3.5 h-3.5" /> Restore from .db File
                <input
                  type="file"
                  accept=".db,.sqlite"
                  className="sr-only"
                  onChange={(e) => setUploadRestoreFile(e.target.files?.[0] || null)}
                />
              </label>
              <button
                type="button"
                onClick={handleCreateBackup}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
              >
                <Database className="w-3.5 h-3.5" /> Create Backup Now
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold">Backup History</h3>
            </div>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="px-4 py-2.5 text-left">File Name</th>
                  <th className="px-4 py-2.5 text-left">Type</th>
                  <th className="px-4 py-2.5 text-right">Size</th>
                  <th className="px-4 py-2.5 text-left">Integrity</th>
                  <th className="px-4 py-2.5 text-left">Created At</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {backups.map((b) => (
                  <tr key={b.id}>
                    <td className="px-4 py-2.5 font-mono font-medium">{b.file_name}</td>
                    <td className="px-4 py-2.5 capitalize">{b.backup_type}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {(b.file_size_bytes / 1024).toFixed(1)} KB
                    </td>
                    <td className="px-4 py-2.5 text-emerald-700 dark:text-emerald-400 font-medium">
                      {b.integrity_status}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-500">{b.created_at}</td>
                    <td className="px-4 py-2.5 text-right space-x-3">
                      <a
                        href={`/api/backup/download/${b.id}`}
                        download
                        className="text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Download
                      </a>
                      <button
                        type="button"
                        onClick={() => setRestoreTargetId(b.id)}
                        className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 hover:underline"
                      >
                        <RotateCcw className="w-3 h-3" /> Restore
                      </button>
                    </td>
                  </tr>
                ))}
                {backups.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                      No backups created yet. Click "Create Backup Now" to snapshot your local SQLite database.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: AUDIT TRAIL */}
      {tab === 'audit' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Local Audit Trail (Chronological)</h2>
            <select
              value={auditActionFilter}
              onChange={(e) => setAuditActionFilter(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs"
            >
              <option value="ALL">All Actions</option>
              <option value="RUN_RECONCILIATION">Run Reconciliation</option>
              <option value="IMPORT_BOOKS">Import Books</option>
              <option value="IMPORT_GSTR2B">Import GSTR-2B</option>
              <option value="MANUAL_MANUAL_MATCH">Manual Match</option>
              <option value="MANUAL_MANUAL_UNMATCH">Manual Unmatch</option>
              <option value="UPDATE_SETTINGS">Update Settings</option>
              <option value="CREATE_BACKUP">Create Backup</option>
              <option value="RESTORE_BACKUP">Restore Backup</option>
            </select>
          </div>
          <div className="overflow-x-auto max-h-[540px]">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 sticky top-0">
                <tr>
                  <th className="px-4 py-2.5 text-left">Timestamp</th>
                  <th className="px-4 py-2.5 text-left">User</th>
                  <th className="px-4 py-2.5 text-left">Action</th>
                  <th className="px-4 py-2.5 text-left">Entity / Record ID</th>
                  <th className="px-4 py-2.5 text-left">Old Value</th>
                  <th className="px-4 py-2.5 text-left">New Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-2 font-mono text-slate-500 whitespace-nowrap">{l.created_at}</td>
                    <td className="px-4 py-2 whitespace-nowrap">{l.user_name}</td>
                    <td className="px-4 py-2 font-mono font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {l.action}
                    </td>
                    <td className="px-4 py-2 font-mono whitespace-nowrap">
                      {l.entity_type} #{l.record_id}
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-500 max-w-xs truncate">{l.old_value}</td>
                    <td className="px-4 py-2 font-mono text-[11px] text-slate-700 dark:text-slate-300 max-w-xs truncate">
                      {l.new_value}
                    </td>
                  </tr>
                ))}
                {auditLogs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      No audit events logged yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={restoreTargetId !== null || uploadRestoreFile !== null}
        title="Confirm Database Restore"
        description="Restoring a backup will overwrite your current local SQLite database. Please confirm you have backed up any recent unsaved changes before proceeding."
        confirmLabel="Confirm & Overwrite Database"
        danger
        onConfirm={confirmRestore}
        onCancel={() => {
          setRestoreTargetId(null);
          setUploadRestoreFile(null);
        }}
      />
    </div>
  );
}
