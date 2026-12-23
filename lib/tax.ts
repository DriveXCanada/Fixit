// Sales tax by province. Shops enter prices before tax; drivers see them with the
// tax of the shop's province included. Rates as of 2026 (NS HST 14% since April 1,
// 2025); repairs to vehicles are taxable under each province's PST/QST/RST too.
// Change here if a rate changes.
export type Tax = { rate: number; label: string };

export const SALES_TAX: Record<string, Tax> = {
  NS: { rate: 0.14, label: 'HST' },
  NB: { rate: 0.15, label: 'HST' },
  NL: { rate: 0.15, label: 'HST' },
  PE: { rate: 0.15, label: 'HST' },
  ON: { rate: 0.13, label: 'HST' },
  QC: { rate: 0.14975, label: 'GST + QST' },
  MB: { rate: 0.12, label: 'GST + PST' },
  SK: { rate: 0.11, label: 'GST + PST' },
  BC: { rate: 0.12, label: 'GST + PST' },
  AB: { rate: 0.05, label: 'GST' },
  YT: { rate: 0.05, label: 'GST' },
  NT: { rate: 0.05, label: 'GST' },
  NU: { rate: 0.05, label: 'GST' },
};

/** The tax a driver pays on a shop's price, by the shop's province (NS if unknown). */
export function salesTax(province: string | null | undefined): Tax {
  return SALES_TAX[province ?? ''] ?? SALES_TAX.NS;
}

const pct = (r: number) => `${+(r * 100).toFixed(3)}%`;
/** "14% HST", "12% GST + PST" */
export function taxName(province: string | null | undefined): string {
  const t = salesTax(province);
  return `${pct(t.rate)} ${t.label}`;
}

/** A before-tax amount with the province's tax added, to the cent. */
export function withTax(cents: number, province: string | null | undefined): number {
  return Math.round(cents * (1 + salesTax(province).rate));
}

/** "$91.19 incl. HST" or "From $91.19 incl. GST + PST"; null when unpriced. */
export function priceText(cents: number | null | undefined, isFrom: boolean, province: string | null | undefined): string | null {
  if (cents == null) return null;
  const money = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(withTax(cents, province) / 100);
  return `${isFrom ? 'From ' : ''}${money} incl. ${salesTax(province).label}`;
}

/**
 * GST/HST on Squeeze-In's own invoices to a shop. A service to a business is taxed
 * where the business is: the HST rate in HST provinces, 5% GST elsewhere (no PST/QST,
 * which Squeeze-In isn't registered for).
 */
export function invoiceTax(province: string | null | undefined): Tax {
  const t = salesTax(province);
  return t.label === 'HST' ? t : { rate: 0.05, label: 'GST' };
}
export function invoiceTaxName(province: string | null | undefined): string {
  const t = invoiceTax(province);
  return `${pct(t.rate)} ${t.label}`;
}

/** Card surcharges aren't allowed in Quebec. */
export const NO_CARD_FEE_PROVINCES = new Set(['QC']);
