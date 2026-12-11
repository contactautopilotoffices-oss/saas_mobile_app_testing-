/**
 * Types of web backend/lib/electricity/billOcr.ts (verbatim). The PDF parser itself (pdfjs-dist +
 * @napi-rs/canvas + the vision model) is not ported: the mobile server only re-links stored
 * parses from the Inbox (app/api/electricity/documents PATCH); mailbox ingestion stays on web.
 */

export interface BillMasterFields {
    /** Board's own invoice number, for Accounts matching and dispute references. */
    billNumber?: string | null;
    /** Meter serial as printed — the physical meter, not the consumer/account number. */
    meterNo?: string | null;
    /** Registered name on the connection: decides whether we pay it or recover it. */
    consumerName?: string | null;
    tariffCategory?: string | null;
    sanctionedLoadKw?: number | null;
    contractDemandKva?: number | null;
    recordedDemandKva?: number | null;
    powerFactor?: number | null;
    /** True service window; billing_month is only the bucket it falls in. */
    billingPeriodStart?: string | null;
    billingPeriodEnd?: string | null;
    previousReading?: number | null;
    currentReading?: number | null;
    previousReadingDate?: string | null;
    currentReadingDate?: string | null;
    /** CT/PT ratio: (current − previous) × this = billed units. */
    multiplyingFactor?: number | null;
    energyCharges?: number | null;
    fixedCharges?: number | null;
    electricityDuty?: number | null;
    taxAmount?: number | null;
    fuelSurcharge?: number | null;
    otherCharges?: number | null;
    adjustments?: number | null;
    arrears?: number | null;
    interestCharges?: number | null;
}

export interface ParsedBill extends BillMasterFields {
    provider: string | null;
    consumerNumber: string | null;
    /** 1st of the billing month, YYYY-MM-DD. */
    billingMonth: string | null;
    billDate: string | null;
    dueDate: string | null;
    totalAmount: number | null;
    earlyPaymentDate: string | null;
    earlyPaymentAmount: number | null;
    afterDueAmount: number | null;
    billedUnits: number | null;
    billedUnitsUnit: string | null;
    /**
     * Document-level roll-up, kept for the existing ocr_confidence column and for sorting.
     * It is the MINIMUM across critical fields, not an average — an average lets one
     * unreadable due date hide behind ten crisp ones, which is the failure mode
     * SPEC-ELECTRICITY.md REQ-E-02 exists to prevent.
     */
    confidence: number | null;
    /** Per-field 0–100, keyed by OCR_FIELDS. The answer to "which field is weakest". */
    fieldConfidence: Record<string, number>;
}
