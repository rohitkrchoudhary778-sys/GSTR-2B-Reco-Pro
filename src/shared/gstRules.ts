import { DEFAULT_NORMALISATION_RULES, NormalisationRules } from './types';

export const STATE_CODES: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function isValidGstin(gstin: string): boolean {
  if (!gstin) return false;
  const cleaned = gstin.trim().toUpperCase();
  if (!GSTIN_REGEX.test(cleaned)) return false;
  const stateCode = cleaned.slice(0, 2);
  return Boolean(STATE_CODES[stateCode]);
}

export function extractStateFromGstin(gstin: string): { stateCode: string; stateName: string } {
  const cleaned = (gstin || '').trim().toUpperCase();
  const stateCode = cleaned.slice(0, 2);
  return {
    stateCode,
    stateName: STATE_CODES[stateCode] || 'Unknown',
  };
}

/**
 * Converts a monetary amount in Rupees (number or string) to exact integer paise.
 * Avoids floating-point drift by using Math.round on fixed scaled arithmetic.
 */
export function toPaise(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.round((value + Number.EPSILON) * 100);
  }
  const cleaned = String(value)
    .replace(/[₹,\s]/g, '')
    .trim();
  if (!cleaned) return 0;
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const negative = cleaned.startsWith('-');
  const abs = negative ? cleaned.slice(1) : cleaned;
  const [wholePart, fracPart = ''] = abs.split('.');
  const paddedFrac = (fracPart + '000').slice(0, 3);
  const twoDigits = Number(paddedFrac.slice(0, 2));
  const thirdDigit = Number(paddedFrac[2]);
  let paise = Number(wholePart) * 100 + twoDigits + (thirdDigit >= 5 ? 1 : 0);
  if (negative) paise = -paise;
  return paise;
}

export function fromPaise(paise: number): number {
  return paise / 100;
}

/**
 * Rounds paise to nearest rupee (in whole rupees integer) for Key 2 / Key 3 comparisons.
 */
export function roundPaiseToNearestRupee(paise: number): number {
  const sign = paise < 0 ? -1 : 1;
  const abs = Math.abs(paise);
  const remainder = abs % 100;
  const rupees = Math.floor(abs / 100) + (remainder >= 50 ? 1 : 0);
  return sign * rupees;
}

export function formatINR(paise: number, format: 'indian' | 'international' = 'indian'): string {
  const rupees = (paise || 0) / 100;
  const locale = format === 'indian' ? 'en-IN' : 'en-US';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

export function formatNumberINR(paise: number, format: 'indian' | 'international' = 'indian'): string {
  const rupees = (paise || 0) / 100;
  const locale = format === 'indian' ? 'en-IN' : 'en-US';
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

export function normaliseInvoiceNumber(
  raw: string,
  rules: NormalisationRules = DEFAULT_NORMALISATION_RULES
): string {
  let out = String(raw || '');
  if (rules.trim) out = out.trim();
  if (rules.uppercase) out = out.toUpperCase();
  if (rules.removeSlash) out = out.replace(/\//g, '');
  if (rules.removeHyphen) out = out.replace(/-/g, '');
  if (rules.removeDot) out = out.replace(/\./g, '');
  if (rules.removeUnderscore) out = out.replace(/_/g, '');
  if (rules.removeSpaces) out = out.replace(/\s+/g, '');
  return out;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

/**
 * Parses common Indian invoice date formats (ISO YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY,
 * DD-MMM-YYYY, DD-MMM-YY, Excel serial date numbers) into strict ISO YYYY-MM-DD.
 */
export function parseInvoiceDate(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;

  // Date instance
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // Excel serial number (e.g. 46127 -> 2026-04-15)
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    const utcDays = Math.floor(raw - 25569);
    const dt = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(dt.getTime())) {
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }

  const s = String(raw).trim();
  if (!s) return null;

  // Numeric string Excel serial
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    return parseInvoiceDate(Number(s));
  }

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    return validateCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    return validateCalendarDate(year, Number(m[2]), Number(m[1]));
  }

  // DD-MMM-YYYY or DD MMM YY or DD/MMM/YYYY
  m = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/](\d{2,4})$/);
  if (m) {
    const month = MONTH_MAP[m[2].toLowerCase()];
    if (!month) return null;
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    return validateCalendarDate(year, month, Number(m[1]));
  }

  return null;
}

function validateCalendarDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function formatDisplayDate(isoDate: string | null | undefined, dateFormat = 'DD-MM-YYYY'): string {
  if (!isoDate) return '';
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return isoDate;
  const [, yyyy, mm, dd] = m;
  const monthIdx = Number(mm) - 1;
  const mmm = MONTHS_SHORT[monthIdx] || mm;
  if (dateFormat === 'YYYY-MM-DD') return `${yyyy}-${mm}-${dd}`;
  if (dateFormat === 'DD/MM/YYYY') return `${dd}/${mm}/${yyyy}`;
  if (dateFormat === 'DD-MMM-YYYY') return `${dd}-${mmm}-${yyyy}`;
  return `${dd}-${mm}-${yyyy}`;
}

/**
 * Normalises return period strings like "Apr-26", "04-2026", "April 2026", "2026-04", "Apr-2026"
 * into { label: "Apr-2026", sortKey: "2026-04" }.
 */
export function normaliseReturnPeriod(raw: unknown, fallbackDateIso?: string | null): { label: string; sortKey: string } {
  const s = String(raw || '').trim();
  if (s) {
    // MMM-YYYY or MMM-YY or MMM YYYY
    let m = s.match(/^([A-Za-z]{3,9})[-\s/](\d{2,4})$/);
    if (m) {
      const month = MONTH_MAP[m[1].toLowerCase()];
      if (month) {
        let year = Number(m[2]);
        if (year < 100) year += 2000;
        return {
          label: `${MONTHS_SHORT[month - 1]}-${year}`,
          sortKey: `${year}-${String(month).padStart(2, '0')}`,
        };
      }
    }
    // MM-YYYY or MM/YYYY or MMYYYY (GSTR-2B format e.g. 042026)
    m = s.match(/^(\d{2})[-/]?(\d{4})$/);
    if (m) {
      const month = Number(m[1]);
      const year = Number(m[2]);
      if (month >= 1 && month <= 12) {
        return {
          label: `${MONTHS_SHORT[month - 1]}-${year}`,
          sortKey: `${year}-${String(month).padStart(2, '0')}`,
        };
      }
    }
    // YYYY-MM
    m = s.match(/^(\d{4})[-/](\d{1,2})$/);
    if (m) {
      const year = Number(m[1]);
      const month = Number(m[2]);
      if (month >= 1 && month <= 12) {
        return {
          label: `${MONTHS_SHORT[month - 1]}-${year}`,
          sortKey: `${year}-${String(month).padStart(2, '0')}`,
        };
      }
    }
  }

  if (fallbackDateIso && /^\d{4}-\d{2}-\d{2}$/.test(fallbackDateIso)) {
    const year = Number(fallbackDateIso.slice(0, 4));
    const month = Number(fallbackDateIso.slice(5, 7));
    return {
      label: `${MONTHS_SHORT[month - 1]}-${year}`,
      sortKey: `${year}-${String(month).padStart(2, '0')}`,
    };
  }

  return { label: s || 'Unknown', sortKey: '9999-99' };
}

export function buildMatchingKeys(
  gstin: string,
  normalisedInvoiceNo: string,
  invoiceDateIso: string,
  taxablePaise: number
): { key1: string; key2: string; key3: string } {
  const cleanGstin = (gstin || '').trim().toUpperCase();
  const roundedRupees = roundPaiseToNearestRupee(taxablePaise);
  return {
    key1: `${cleanGstin}|${normalisedInvoiceNo}`,
    key2: `${cleanGstin}|${invoiceDateIso}|${roundedRupees}`,
    key3: `${normalisedInvoiceNo}|${roundedRupees}`,
  };
}

export function generateVendorFollowUpMessage(params: {
  vendorName: string;
  vendorGstin: string;
  invoiceNo: string;
  invoiceDate: string;
  month: string;
  taxPaise: number;
}): string {
  const formattedTax = formatNumberINR(params.taxPaise, 'indian');
  const displayDate = formatDisplayDate(params.invoiceDate, 'DD-MM-YYYY');
  return `Request ${params.vendorName} (GSTIN ${params.vendorGstin}) to upload/amend Invoice ${params.invoiceNo} dated ${displayDate} in their GSTR-1 for ${params.month} so that ITC of Rs. ${formattedTax} can be reviewed for claiming, subject to applicable GST conditions.`;
}

export const BOOKS_STANDARD_FIELDS = [
  { key: 'own_gstin', label: 'Own GSTIN', required: true },
  { key: 'return_period', label: 'Return Period (Month)', required: true },
  { key: 'vendor_name', label: 'Vendor Name', required: true },
  { key: 'vendor_gstin', label: 'Vendor GSTIN', required: true },
  { key: 'invoice_no', label: 'Invoice Number (Books)', required: true },
  { key: 'invoice_date', label: 'Invoice Date', required: true },
  { key: 'taxable_value', label: 'Taxable Value', required: true },
  { key: 'igst', label: 'IGST', required: false },
  { key: 'cgst', label: 'CGST', required: false },
  { key: 'sgst', label: 'SGST', required: false },
  { key: 'cess', label: 'Cess', required: false },
] as const;

export const GSTR2B_STANDARD_FIELDS = [
  { key: 'own_gstin', label: 'Own GSTIN / Recipient GSTIN', required: true },
  { key: 'return_period', label: 'Return Period (Month)', required: true },
  { key: 'supplier_name', label: 'Supplier Name', required: true },
  { key: 'supplier_gstin', label: 'Supplier GSTIN', required: true },
  { key: 'invoice_no', label: 'Invoice Number (2B)', required: true },
  { key: 'invoice_date', label: 'Invoice Date', required: true },
  { key: 'taxable_value', label: 'Taxable Value', required: true },
  { key: 'igst', label: 'IGST', required: false },
  { key: 'cgst', label: 'CGST', required: false },
  { key: 'sgst', label: 'SGST', required: false },
  { key: 'cess', label: 'Cess', required: false },
  { key: 'itc_availability', label: 'ITC Availability', required: false },
  { key: 'itc_reason', label: 'Reason (ITC Unavailable)', required: false },
] as const;

const COLUMN_SYNONYMS: Record<string, string[]> = {
  own_gstin: ['own gstin', 'recipient gstin', 'company gstin', 'our gstin', 'gstin of recipient', 'buyer gstin'],
  return_period: ['return period', 'month', 'period', 'tax period', 'return month', 'filing period'],
  vendor_name: ['vendor name', 'party name', 'supplier name', 'ledger name', 'particulars', 'name of supplier', 'vendor'],
  supplier_name: ['supplier name', 'trade/legal name', 'legal name', 'vendor name', 'trade name', 'name of supplier'],
  vendor_gstin: ['vendor gstin', 'supplier gstin', 'gstin/uin', 'gstin of supplier', 'party gstin', 'gstin'],
  supplier_gstin: ['supplier gstin', 'gstin of supplier', 'gstin/uin', 'vendor gstin', 'gstin'],
  invoice_no: ['invoice number', 'invoice no', 'inv no', 'bill no', 'voucher no', 'invoice number (as per books)', 'invoice number (as per 2b)', 'doc no'],
  invoice_date: ['invoice date', 'inv date', 'bill date', 'date', 'voucher date', 'doc date'],
  taxable_value: ['taxable value', 'taxable amount', 'assessable value', 'taxable', 'base value'],
  igst: ['igst', 'integrated tax', 'igst amount', 'integrated tax(₹)'],
  cgst: ['cgst', 'central tax', 'cgst amount', 'central tax(₹)'],
  sgst: ['sgst', 'state/ut tax', 'state tax', 'sgst/utgst', 'sgst amount', 'state/ut tax(₹)'],
  cess: ['cess', 'cess amount', 'cess(₹)'],
  itc_availability: ['itc availability', 'itc available', 'eligibility', 'itc status'],
  itc_reason: ['reason', 'itc reason', 'reason if itc unavailable', 'unavailability reason', 'remarks'],
};

export function autoMapColumns(headers: string[], targetType: 'books' | 'gstr2b'): Record<string, string> {
  const fields = targetType === 'books' ? BOOKS_STANDARD_FIELDS : GSTR2B_STANDARD_FIELDS;
  const mapping: Record<string, string> = {};
  const usedHeaders = new Set<string>();

  for (const field of fields) {
    const synonyms = COLUMN_SYNONYMS[field.key] || [field.label.toLowerCase()];
    // Exact match first
    let matched = headers.find((h) => {
      if (usedHeaders.has(h)) return false;
      const norm = h.trim().toLowerCase().replace(/[_-]+/g, ' ');
      return synonyms.includes(norm) || norm === field.key.replace(/_/g, ' ');
    });
    // Partial contains match second
    if (!matched) {
      matched = headers.find((h) => {
        if (usedHeaders.has(h)) return false;
        const norm = h.trim().toLowerCase().replace(/[_-]+/g, ' ');
        return synonyms.some((syn) => norm.includes(syn) || syn.includes(norm));
      });
    }
    if (matched) {
      mapping[field.key] = matched;
      usedHeaders.add(matched);
    }
  }
  return mapping;
}
