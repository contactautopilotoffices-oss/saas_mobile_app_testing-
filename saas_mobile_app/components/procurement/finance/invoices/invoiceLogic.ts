/**
 * Pure helpers for Invoice Control, copied verbatim from the web sources so labels and wording match:
 *   - inr / shortDate / label / tones          saas_one/frontend/components/invoices/invoiceUi.tsx
 *   - RULE_LABELS                              saas_one/backend/lib/invoices/types.ts
 *   - reasonFor / STAGE_STEPS / InvoiceStage   saas_one/backend/lib/invoices/plainReasons.ts
 *   - TRIGGER_LABEL / MilestoneTrigger         saas_one/backend/lib/accounts/paymentSchedule.ts
 *   - istDate                                  saas_one/backend/lib/invoices/istDate.ts
 * Nothing here decides permissions: the server returns caps and re-checks every action.
 */

export const inr = (n: number | null | undefined) =>
  n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export const shortDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export const dateTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-IN') : '—');

export const label = (s: string | null | undefined) => (s ?? '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export type Tone = 'green' | 'red' | 'amber' | 'blue' | 'grey';

export const matchTone = (s: string): Tone =>
  s === 'matched' ? 'green' : s === 'mismatched' || s === 'duplicate_suspected' ? 'red' : s === 'needs_review' ? 'amber' : 'grey';
export const reviewTone = (s: string): Tone =>
  s === 'accepted' ? 'green' : s === 'rejected' ? 'red' : s === 'resubmission_required' ? 'amber' : s === 'in_review' ? 'blue' : 'grey';
export const ftTone = (s: string): Tone =>
  ['aligned', 'payment_recorded', 'approved'].includes(s) ? 'green'
    : ['rejected', 'cancelled'].includes(s) ? 'red'
      : ['needs_information', 'pending_approval', 'alignment_in_progress'].includes(s) ? 'amber' : 'grey';
export const docTone = (s: string, overdue?: boolean): Tone =>
  overdue ? 'red' : ['reconciled', 'closed', 'matched'].includes(s) ? 'green' : s === 'disputed' ? 'red' : s === 'waived_by_policy' ? 'blue' : 'amber';

export const RULE_LABELS: Record<string, string> = {
  DOCUMENT_TRUNCATED: 'Whole document read',
  VENDOR_MATCH: 'Vendor matches PO',
  PO_ELIGIBLE: 'PO can take an invoice',
  INVOICE_IDENTITY: 'Invoice number and date',
  DUPLICATE_CHECK: 'Not a duplicate',
  LINE_ITEM_MAPPING: 'Lines map to PO lines',
  QUANTITY_CHECK: 'Quantity within PO',
  UNIT_RATE_CHECK: 'Rate matches PO',
  TAX_CHECK: 'Tax is consistent',
  TOTAL_CHECK: 'Totals add up',
  PO_BALANCE_CHECK: 'Within remaining PO value',
  EXTRA_CHARGES_CHECK: 'Extra charges supported',
  EXTRACTION_CONFIDENCE: 'Fields read with confidence',
};

export type MilestoneTrigger = 'on_po' | 'on_delivery' | 'on_progress' | 'on_completion' | 'on_invoice' | 'gst_on_portal' | 'other';
export const TRIGGER_LABEL: Record<MilestoneTrigger, string> = {
  on_po: 'On PO', on_delivery: 'On delivery', on_progress: 'At % complete', on_completion: 'On completion',
  on_invoice: 'Against invoice', gst_on_portal: 'GST on portal', other: 'Other',
};

/** Today's date (or any instant's date) in IST as YYYY-MM-DD. */
export const istDate = (d: Date | string = new Date()) => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
  } catch {
    const t = new Date(new Date(d).getTime() + 330 * 60000);
    return t.toISOString().slice(0, 10);
  }
};

// --- plainReasons.ts (verbatim logic) ---------------------------------------------------------

export interface ReasonRow {
  rule_code: string; severity?: string; outcome: string; invoice_line_no?: number | null;
  expected_value?: unknown; actual_value?: unknown; difference_amount?: number | string | null; explanation?: string | null; resolved_at?: string | null;
}
export type InvoiceStage = 'received' | 'reading' | 'checking' | 'done' | 'failed';

const rinr = (n: unknown) => {
  const v = Number(n);
  return Number.isFinite(v) ? `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : '—';
};
const quoted = (s: string | null | undefined) => (s ?? '').match(/"([^"]+)"/)?.[1] ?? null;
const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const isGstin = (s: unknown) => typeof s === 'string' && /^[0-9A-Z]{15}$/.test(s);
const statusWords = (s: unknown) => String(s ?? '').replace(/_/g, ' ');

const FIELD_WORDS: Record<string, string> = {
  invoice_number: 'the invoice number', invoice_date: 'the date', taxable_amount: 'the taxable amount', invoice_total: 'the total', vendor: 'the vendor',
};

/** One stored check result as a plain sentence with its figures. */
export function reasonFor(r: ReasonRow): string {
  const exp = r.expected_value, act = r.actual_value;
  const name = quoted(r.explanation);
  const at = r.invoice_line_no ? `Line ${r.invoice_line_no}` : 'A line';
  switch (r.rule_code) {
    case 'PO_ELIGIBLE':
      return String(act ?? '').toLowerCase().includes('pending')
        ? 'This PO has not been approved yet, so no invoice can be accepted against it. It needs the founder\'s approval first.'
        : `This PO is "${statusWords(act) || 'not open'}", so it cannot take an invoice.`;
    case 'PO_BALANCE_CHECK': {
      const used = Number(r.explanation?.match(/([\d.]+)\s+already invoiced/)?.[1]);
      if (Number(exp) <= 0) {
        return `Nothing is left on this PO: earlier invoices${Number.isFinite(used) ? ` (${rinr(used)})` : ''} already use up its value. This invoice adds ${rinr(act)}. If an earlier invoice was a mistake, reject it first.`;
      }
      return `The invoice total ${rinr(act)} is ${rinr(r.difference_amount)} more than what is left on the PO (${rinr(exp)}).`;
    }
    case 'TOTAL_CHECK':
      return r.outcome === 'unknown'
        ? 'The taxable amount, tax or total could not be read, so the total could not be checked.'
        : `The invoice total does not add up: it should be ${rinr(exp)}, but the invoice says ${rinr(act)}.`;
    case 'UNIT_RATE_CHECK':
      return r.outcome === 'unknown'
        ? (r.explanation ?? 'A rate could not be compared with the PO.')
        : `${at}${name ? ` (${short(name, 40)})` : ''}: the invoice charges ${rinr(act)} per unit, but the PO rate is ${rinr(exp)}.`;
    case 'QUANTITY_CHECK':
      return r.outcome === 'unknown'
        ? (r.explanation ?? 'A quantity could not be checked.')
        : `${name ? `"${short(name, 40)}"` : at}: ${act} billed in total against ${exp} ordered on the PO.`;
    case 'VENDOR_MATCH':
      if (r.outcome === 'unknown') return 'Could not confirm which vendor issued this invoice.';
      return isGstin(act) && isGstin(exp)
        ? `The GSTIN on the invoice (${act}) is not this vendor's GSTIN on record (${exp}). Either it is the wrong vendor, or the number was misread.`
        : `The vendor on the invoice ("${act}") does not look like the PO vendor ("${exp}").`;
    case 'DUPLICATE_CHECK':
      return r.outcome === 'unknown'
        ? 'Could not check whether this invoice was already received, because it has no invoice number.'
        : (r.explanation?.includes('file') ? 'This exact file was already submitted.' : 'An invoice with the same number from this vendor was already received.');
    case 'INVOICE_IDENTITY':
      return r.outcome === 'unknown'
        ? (r.explanation ?? 'The invoice number or date could not be found.').replace(/^Missing:\s*/i, 'Could not find: ').replace(/\.$/, '') + ' on the document.'
        : (r.explanation ?? 'The invoice details look wrong.');
    case 'EXTRACTION_CONFIDENCE': {
      if (!Array.isArray(act)) return 'The invoice could not be read, so none of it could be trusted.';
      const fields = act.map((x) => String(x).replace(/\s*\(.*\)$/, '')).map((f) => FIELD_WORDS[f] ?? f.replace(/_/g, ' '));
      return `Could not read ${fields.join(', ')} clearly. A sharper copy of the invoice may help.`;
    }
    case 'EXTRA_CHARGES_CHECK':
      return 'The invoice includes extra charges or a discount that the PO does not mention.';
    case 'DOCUMENT_TRUNCATED':
      return 'Only part of this document was read (it has more pages than the reader takes), so the invoice cannot be fully trusted. Check the PDF by eye, then resolve this with a reason.';
    case 'TAX_CHECK':
      return r.outcome === 'unknown' ? 'The tax details could not be fully read, so tax was not checked.' : (r.explanation ?? 'The tax on the invoice does not add up.');
    default:
      return r.explanation ?? `${statusWords(r.rule_code)} did not pass.`;
  }
}

export const STAGE_STEPS: { key: InvoiceStage; label: string }[] = [
  { key: 'received', label: 'Received' },
  { key: 'reading', label: 'Reading the invoice' },
  { key: 'checking', label: 'Checking against the PO' },
  { key: 'done', label: 'Done' },
];
