import {
  CheckCircle2,
  AlertTriangle,
  Ban,
  HelpCircle,
  GitCompare,
  XCircle,
} from 'lucide-react';
import { RECON_STATUSES } from '../../shared/types';

export function ReconStatusLabel({ status, compact = false }: { status: string; compact?: boolean }) {
  switch (status) {
    case RECON_STATUSES.MATCHED_ITC_ELIGIBLE:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span className={compact ? 'truncate max-w-[180px]' : ''}>{status}</span>
        </span>
      );
    case RECON_STATUSES.MATCHED_VALUE_MISMATCH:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span className={compact ? 'truncate max-w-[180px]' : ''}>{status}</span>
        </span>
      );
    case RECON_STATUSES.MATCHED_ITC_NOT_AVAILABLE:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-orange-700 dark:text-orange-400">
          <Ban className="w-3.5 h-3.5 shrink-0" />
          <span className={compact ? 'truncate max-w-[180px]' : ''}>{status}</span>
        </span>
      );
    case RECON_STATUSES.PROBABLE_MATCH:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400">
          <HelpCircle className="w-3.5 h-3.5 shrink-0" />
          <span className={compact ? 'truncate max-w-[180px]' : ''}>{status}</span>
        </span>
      );
    case RECON_STATUSES.CHECK_DIFFERENT_GSTIN:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-700 dark:text-violet-400">
          <GitCompare className="w-3.5 h-3.5 shrink-0" />
          <span className={compact ? 'truncate max-w-[180px]' : ''}>{status}</span>
        </span>
      );
    case RECON_STATUSES.MISSING_IN_2B:
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400">
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          <span className={compact ? 'truncate max-w-[180px]' : ''}>{status}</span>
        </span>
      );
  }
}
