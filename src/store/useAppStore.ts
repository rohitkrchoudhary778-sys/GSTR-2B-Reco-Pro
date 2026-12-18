import { create } from 'zustand';
import {
  AppSettings,
  BranchMaster,
  Company,
  FinancialYear,
  GstinMaster,
  ScopeFilters,
} from '../shared/types';

export type NavSection =
  | 'dashboard'
  | 'books-import'
  | 'gstr2b-import'
  | 'reconciliation'
  | 'gstr2b-only'
  | 'vendor-followup'
  | 'reports'
  | 'company-master'
  | 'settings';

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  message?: string;
}

interface AppState {
  activeSection: NavSection;
  companies: Company[];
  branches: BranchMaster[];
  gstins: GstinMaster[];
  financialYears: FinancialYear[];
  settings: AppSettings | null;
  filters: ScopeFilters;
  reconStatusFilterPreset: string;
  loadingBootstrap: boolean;
  dataRevision: number;
  toasts: ToastItem[];
  theme: 'light' | 'dark';

  setActiveSection: (section: NavSection) => void;
  setReconStatusPreset: (status: string) => void;
  setFilters: (partial: Partial<ScopeFilters>) => void;
  resetPeriodAndGstinFilters: () => void;
  bumpRevision: () => void;
  setTheme: (theme: 'light' | 'dark') => void;
  addToast: (toast: Omit<ToastItem, 'id'>) => void;
  removeToast: (id: string) => void;
  loadBootstrap: () => Promise<void>;
}

export const useAppStore = create<AppState>((set, get) => ({
  activeSection: 'dashboard',
  companies: [],
  branches: [],
  gstins: [],
  financialYears: [],
  settings: null,
  filters: {
    companyId: 1,
    financialYear: '2026-27',
    ownGstin: 'ALL',
    branchId: 'ALL',
    returnPeriod: 'ALL',
  },
  reconStatusFilterPreset: 'ALL',
  loadingBootstrap: true,
  dataRevision: 0,
  toasts: [],
  theme: 'light',

  setActiveSection: (section) => set({ activeSection: section }),
  setReconStatusPreset: (status) => set({ reconStatusFilterPreset: status }),
  setFilters: (partial) =>
    set((state) => ({
      filters: { ...state.filters, ...partial },
    })),
  resetPeriodAndGstinFilters: () =>
    set((state) => ({
      filters: {
        ...state.filters,
        ownGstin: 'ALL',
        branchId: 'ALL',
        returnPeriod: 'ALL',
      },
    })),
  bumpRevision: () => set((state) => ({ dataRevision: state.dataRevision + 1 })),
  setTheme: (theme) => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    set({ theme });
  },
  addToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({ toasts: [...state.toasts, { ...toast, id }] }));
    setTimeout(() => {
      get().removeToast(id);
    }, 4500);
  },
  removeToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

  loadBootstrap: async () => {
    set({ loadingBootstrap: true });
    try {
      const res = await fetch('/api/bootstrap');
      if (!res.ok) throw new Error('Failed to load workspace data');
      const data = await res.json();
      const companies: Company[] = data.companies || [];
      const financialYears: FinancialYear[] = data.financialYears || [];
      const settings: AppSettings = data.settings;

      const curCompanyId = get().filters.companyId;
      const validCompany = companies.find((c) => c.id === curCompanyId) || companies[0];
      const companyId = validCompany ? validCompany.id : 1;

      const companyFys = financialYears.filter((f) => f.company_id === companyId);
      const defaultFy =
        companyFys.find((f) => f.fy_label === settings?.default_financial_year)?.fy_label ||
        companyFys[0]?.fy_label ||
        '2026-27';

      const theme = settings?.theme_preference === 'dark' ? 'dark' : 'light';
      if (theme === 'dark') document.documentElement.classList.add('dark');
      else document.documentElement.classList.remove('dark');

      set((state) => ({
        companies,
        branches: data.branches || [],
        gstins: data.gstins || [],
        financialYears,
        settings,
        theme,
        filters: {
          ...state.filters,
          companyId,
          financialYear: defaultFy,
        },
        loadingBootstrap: false,
      }));
    } catch (err) {
      set({ loadingBootstrap: false });
      get().addToast({
        type: 'error',
        title: 'Initialization Error',
        message: err instanceof Error ? err.message : 'Unable to reach local database',
      });
    }
  },
}));
