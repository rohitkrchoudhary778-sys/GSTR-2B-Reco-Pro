import { useEffect, useState } from 'react';
import {
  Upload,
  FileSpreadsheet,
  Download,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Save,
} from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { BOOKS_STANDARD_FIELDS, GSTR2B_STANDARD_FIELDS, formatNumberINR } from '../shared/gstRules';
import { ConfirmDialog } from './ui/ConfirmDialog';

interface ImportViewProps {
  sourceType: 'books' | 'gstr2b';
}

interface PreviewResponse {
  fileName: string;
  fileHash: string;
  sheetName: string;
  headers: string[];
  mapping: Record<string, string>;
  previousBatch: { id: number; file_name: string; created_at: string } | null;
  preview: {
    totalRows: number;
    validCount: number;
    invalidCount: number;
    duplicateCount: number;
    attentionCount: number;
    validRows: any[];
    invalidRows: Array<{ rowNumber: number; raw: Record<string, unknown>; errors: string[] }>;
    duplicateRows: Array<{ rowNumber: number; key1: string; invoice_no: string; gstin: string; source: string }>;
  };
}

export function ImportView({ sourceType }: ImportViewProps) {
  const { filters, gstins, settings, bumpRevision, addToast, setActiveSection } = useAppStore();
  const numFmt = settings?.number_format || 'indian';
  const companyGstins = gstins.filter((g) => g.company_id === filters.companyId);

  const [file, setFile] = useState<File | null>(null);
  const [fallbackOwnGstin, setFallbackOwnGstin] = useState(
    filters.ownGstin !== 'ALL' ? filters.ownGstin : companyGstins[0]?.gstin || ''
  );
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [previewData, setPreviewData] = useState<PreviewResponse | null>(null);
  const [templates, setTemplates] = useState<Array<{ id: number; template_name: string; mapping_json: string }>>([]);
  const [templateName, setTemplateName] = useState('');
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [runReconAfter, setRunReconAfter] = useState(true);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [batches, setBatches] = useState<any[]>([]);
  const [deleteBatchId, setDeleteBatchId] = useState<number | null>(null);

  const fields = sourceType === 'books' ? BOOKS_STANDARD_FIELDS : GSTR2B_STANDARD_FIELDS;
  const title = sourceType === 'books' ? 'Books Data Import (Purchase Register)' : 'GSTR-2B Data Import (B2B Invoices)';

  const loadBatchesAndTemplates = async () => {
    const [bRes, tRes] = await Promise.all([
      fetch(`/api/import/batches?companyId=${filters.companyId}`),
      fetch(`/api/import/templates?companyId=${filters.companyId}&sourceType=${sourceType}`),
    ]);
    if (bRes.ok) {
      const allBatches = await bRes.json();
      setBatches(allBatches.filter((b: any) => b.source_type === sourceType));
    }
    if (tRes.ok) {
      setTemplates(await tRes.json());
    }
  };

  useEffect(() => {
    loadBatchesAndTemplates();
    setFile(null);
    setPreviewData(null);
  }, [filters.companyId, sourceType]);

  const runPreview = async (targetFile: File, customMapping?: Record<string, string>) => {
    setLoadingPreview(true);
    try {
      const fd = new FormData();
      fd.append('file', targetFile);
      fd.append('companyId', String(filters.companyId));
      fd.append('financialYear', filters.financialYear);
      fd.append('fallbackOwnGstin', fallbackOwnGstin);
      if (customMapping) {
        fd.append('mappingJson', JSON.stringify(customMapping));
      }
      const res = await fetch(`/api/import/${sourceType}/preview`, {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Preview failed');
      setPreviewData(json);
      setMapping(json.mapping);
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Import Parse Failed',
        message: err instanceof Error ? err.message : 'Unable to parse spreadsheet',
      });
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleFileSelected = (selected: File | null) => {
    if (!selected) return;
    setFile(selected);
    runPreview(selected);
  };

  const handleSaveTemplate = async () => {
    if (!templateName.trim()) {
      addToast({ type: 'error', title: 'Enter Template Name', message: 'Please enter a name before saving.' });
      return;
    }
    const res = await fetch('/api/import/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        company_id: filters.companyId,
        template_name: templateName.trim(),
        source_type: sourceType,
        mapping,
      }),
    });
    if (res.ok) {
      addToast({ type: 'success', title: 'Mapping Template Saved', message: `Saved "${templateName.trim()}"` });
      setTemplateName('');
      loadBatchesAndTemplates();
    }
  };

  const handleApplyTemplate = (mappingJson: string) => {
    try {
      const parsed = JSON.parse(mappingJson);
      setMapping(parsed);
      if (file) runPreview(file, parsed);
    } catch {
      // ignore
    }
  };

  const handleDownloadErrors = async () => {
    if (!previewData?.preview.invalidRows.length) return;
    const res = await fetch('/api/import/error-report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invalidRows: previewData.preview.invalidRows }),
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sourceType}_import_errors.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCommit = async () => {
    if (!file || !previewData) return;
    setCommitting(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('companyId', String(filters.companyId));
      fd.append('financialYear', filters.financialYear);
      fd.append('fallbackOwnGstin', fallbackOwnGstin);
      fd.append('mappingJson', JSON.stringify(mapping));
      fd.append('skipDuplicates', String(skipDuplicates));
      fd.append('runReconAfter', String(runReconAfter));

      const res = await fetch(`/api/import/${sourceType}/commit`, {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Import commit failed');

      addToast({
        type: 'success',
        title: `Imported ${json.importedRows} ${sourceType === 'books' ? 'Books' : 'GSTR-2B'} Invoices`,
        message: runReconAfter ? 'Reconciliation completed automatically.' : 'Saved to local SQLite database.',
      });
      setFile(null);
      setPreviewData(null);
      await loadBatchesAndTemplates();
      bumpRevision();
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Import Failed',
        message: err instanceof Error ? err.message : 'Unable to save records',
      });
    } finally {
      setCommitting(false);
    }
  };

  const confirmDeleteBatch = async () => {
    if (!deleteBatchId) return;
    const res = await fetch(`/api/import/batches/${deleteBatchId}`, { method: 'DELETE' });
    setDeleteBatchId(null);
    if (res.ok) {
      addToast({ type: 'info', title: 'Import Batch Deleted', message: 'Reconciliation has been recalculated.' });
      await loadBatchesAndTemplates();
      bumpRevision();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">{title}</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Supports XLSX, XLS, and CSV from Tally, Zoho Books, ERP exports, or GST Portal GSTR-2B downloads.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <a
            href={`/api/import/sample/${sourceType}`}
            download
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Download Sample Template
          </a>
          <button
            type="button"
            onClick={() => setActiveSection('reconciliation')}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 whitespace-nowrap"
          >
            Go to Reconciliation
          </button>
        </div>
      </div>

      {/* Upload & Fallback GSTIN */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <label
            htmlFor={`upload-${sourceType}`}
            className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-8 text-center cursor-pointer hover:border-blue-500 dark:hover:border-blue-500 transition-colors"
          >
            <Upload className="w-8 h-8 text-blue-600 dark:text-blue-400 mb-3" />
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {file ? file.name : `Choose ${sourceType === 'books' ? 'Purchase Register' : 'GSTR-2B'} File (.xlsx, .xls, .csv)`}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Processed 100% locally. No data leaves your machine.
            </span>
            <input
              id={`upload-${sourceType}`}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="sr-only"
              onChange={(e) => handleFileSelected(e.target.files?.[0] || null)}
            />
          </label>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Default Own GSTIN (if column absent in file)
            </label>
            <select
              value={fallbackOwnGstin}
              onChange={(e) => setFallbackOwnGstin(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
            >
              <option value="">-- Require from File --</option>
              {companyGstins.map((g) => (
                <option key={g.id} value={g.gstin}>
                  {g.gstin} ({g.state_name})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Load Saved Mapping Template
            </label>
            <select
              defaultValue=""
              onChange={(e) => e.target.value && handleApplyTemplate(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            >
              <option value="">-- Select Template --</option>
              {templates.map((t) => (
                <option key={t.id} value={t.mapping_json}>
                  {t.template_name}
                </option>
              ))}
            </select>
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400 pt-1">
            FY Scope: <span className="font-semibold text-slate-800 dark:text-slate-200">{filters.financialYear}</span>
          </div>
        </div>
      </div>

      {loadingPreview && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-sm text-slate-600 dark:text-slate-300">
          Parsing and validating spreadsheet rows…
        </div>
      )}

      {/* Column Mapping + Validation Preview */}
      {previewData && (
        <div className="space-y-6">
          {previewData.previousBatch && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 flex items-center gap-3 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>
                Duplicate File Warning: This exact file checksum was previously imported as "{previewData.previousBatch.file_name}" on {previewData.previousBatch.created_at}. Review duplicate rows below before committing.
              </span>
            </div>
          )}

          {/* Column Mapper */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Column Mapping ({previewData.sheetName})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Verify automatic field mapping or adjust columns and re-validate
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  placeholder="Template name (e.g. Tally Export)"
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={handleSaveTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" /> Save Template
                </button>
                <button
                  type="button"
                  onClick={() => file && runPreview(file, mapping)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 whitespace-nowrap"
                >
                  Re-validate Mapping
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {fields.map((f) => (
                <div key={f.key}>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                    {f.label} {f.required && <span className="text-rose-600">*</span>}
                  </label>
                  <select
                    value={mapping[f.key] || ''}
                    onChange={(e) => setMapping((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  >
                    <option value="">-- Not Mapped --</option>
                    {previewData.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>

          {/* Validation Counts & Commit Controls */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <StatBox label="Total Rows Detected" value={previewData.preview.totalRows} />
              <StatBox label="Valid Records" value={previewData.preview.validCount} tone="emerald" />
              <StatBox label="Invalid Records" value={previewData.preview.invalidCount} tone="rose" />
              <StatBox label="Duplicate Records" value={previewData.preview.duplicateCount} tone="amber" />
              <StatBox label="Requires Attention" value={previewData.preview.attentionCount} tone="blue" />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-5 text-xs">
                <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => setSkipDuplicates(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Skip duplicate GSTIN + Invoice No records
                </label>
                <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={runReconAfter}
                    onChange={(e) => setRunReconAfter(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Run Reconciliation immediately after save
                </label>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {previewData.preview.invalidCount > 0 && (
                  <button
                    type="button"
                    onClick={handleDownloadErrors}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" /> Download Error Report ({previewData.preview.invalidCount})
                  </button>
                )}
                <button
                  type="button"
                  disabled={committing || previewData.preview.validCount === 0}
                  onClick={handleCommit}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white whitespace-nowrap"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {committing ? 'Importing…' : `Commit ${previewData.preview.validCount} Valid Rows to SQLite`}
                </button>
              </div>
            </div>

            {/* Invalid Rows Table */}
            {previewData.preview.invalidRows.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-rose-700 dark:text-rose-400 mb-2">
                  Validation Errors (Never Silently Discarded)
                </h3>
                <div className="max-h-56 overflow-auto rounded-lg border border-rose-200 dark:border-rose-900">
                  <table className="w-full text-xs">
                    <thead className="bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 sticky top-0">
                      <tr>
                        <th className="text-left px-3 py-2">Row #</th>
                        <th className="text-left px-3 py-2">Errors</th>
                        <th className="text-left px-3 py-2">Raw Snapshot</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rose-100 dark:divide-rose-900/50">
                      {previewData.preview.invalidRows.map((err) => (
                        <tr key={err.rowNumber}>
                          <td className="px-3 py-2 font-mono">{err.rowNumber}</td>
                          <td className="px-3 py-2 text-rose-700 dark:text-rose-400">{err.errors.join(' · ')}</td>
                          <td className="px-3 py-2 font-mono text-[11px] text-slate-600 dark:text-slate-400 truncate max-w-md">
                            {JSON.stringify(err.raw)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Valid Rows Sample Preview */}
            {previewData.preview.validRows.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                  Validated Preview (Showing up to 200 rows with auto-computed Normalised Invoice No & Matching Keys)
                </h3>
                <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 sticky top-0">
                      <tr>
                        <th className="text-left px-3 py-2">Row</th>
                        <th className="text-left px-3 py-2">Own GSTIN</th>
                        <th className="text-left px-3 py-2">Period</th>
                        <th className="text-left px-3 py-2">Party Name</th>
                        <th className="text-left px-3 py-2">Party GSTIN</th>
                        <th className="text-left px-3 py-2">Raw Inv #</th>
                        <th className="text-left px-3 py-2">Normalised Inv #</th>
                        <th className="text-left px-3 py-2">Date</th>
                        <th className="text-right px-3 py-2">Taxable</th>
                        <th className="text-right px-3 py-2">Total Tax</th>
                        <th className="text-left px-3 py-2">Flags</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {previewData.preview.validRows.slice(0, 50).map((r) => (
                        <tr key={r.rowNumber} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-3 py-1.5 font-mono">{r.rowNumber}</td>
                          <td className="px-3 py-1.5 font-mono">{r.own_gstin}</td>
                          <td className="px-3 py-1.5">{r.return_period}</td>
                          <td className="px-3 py-1.5 truncate max-w-[160px]">{r.vendor_name || r.supplier_name}</td>
                          <td className="px-3 py-1.5 font-mono">{r.vendor_gstin || r.supplier_gstin}</td>
                          <td className="px-3 py-1.5 font-mono">{r.invoice_no}</td>
                          <td className="px-3 py-1.5 font-mono text-blue-700 dark:text-blue-400">{r.normalised_invoice_no}</td>
                          <td className="px-3 py-1.5 font-mono">{r.invoice_date}</td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                            {formatNumberINR(r.taxable_paise, numFmt)}
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono tabular-nums">
                            {formatNumberINR(r.total_tax_paise, numFmt)}
                          </td>
                          <td className="px-3 py-1.5 text-[11px] text-amber-700 dark:text-amber-400">
                            {r.warnings?.join(', ') || 'Clean'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Import Batch History */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <FileSpreadsheet className="w-4 h-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Import Batch History ({sourceType === 'books' ? 'Books' : 'GSTR-2B'})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300">
                <th className="text-left px-4 py-2.5">Batch ID</th>
                <th className="text-left px-4 py-2.5">File Name</th>
                <th className="text-left px-4 py-2.5">FY</th>
                <th className="text-right px-3 py-2.5">Total Rows</th>
                <th className="text-right px-3 py-2.5">Imported</th>
                <th className="text-right px-3 py-2.5">Invalid</th>
                <th className="text-right px-3 py-2.5">Duplicates</th>
                <th className="text-left px-4 py-2.5">Imported At</th>
                <th className="text-right px-4 py-2.5">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {batches.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2.5 font-mono">#{b.id}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">{b.file_name}</td>
                  <td className="px-4 py-2.5">{b.financial_year}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">{b.total_rows}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    {b.imported_rows}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-rose-700 dark:text-rose-400">
                    {b.invalid_rows}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                    {b.duplicate_rows}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-slate-500">{b.created_at}</td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => setDeleteBatchId(b.id)}
                      aria-label={`Delete batch ${b.file_name}`}
                      className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                  </td>
                </tr>
              ))}
              {batches.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-6 text-center text-slate-500">
                    No import batches recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        open={deleteBatchId !== null}
        title="Delete Import Batch?"
        description="Deleting this batch will permanently remove all invoices imported in this batch and recalculate reconciliation results."
        confirmLabel="Delete Batch"
        danger
        onConfirm={confirmDeleteBatch}
        onCancel={() => setDeleteBatchId(null)}
      />
    </div>
  );
}

function StatBox({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: number;
  tone?: 'neutral' | 'emerald' | 'rose' | 'amber' | 'blue';
}) {
  const cls = {
    neutral: 'text-slate-900 dark:text-slate-100',
    emerald: 'text-emerald-700 dark:text-emerald-400',
    rose: 'text-rose-700 dark:text-rose-400',
    amber: 'text-amber-700 dark:text-amber-400',
    blue: 'text-blue-700 dark:text-blue-400',
  }[tone];
  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
      <div className="text-[11px] text-slate-500 dark:text-slate-400">{label}</div>
      <div className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${cls}`}>{value}</div>
    </div>
  );
}
