import type { CartItem, DiscountType, TaxProfile, TaxRate } from '@/types/database';

export interface TaxBreakdown {
  subtotal: number;
  discountAmount: number;
  subtotalAfterDiscount: number;
  cgst: number;
  sgst: number;
  vat: number;
  totalTax: number;
  grandTotal: number;
}

/**
 * Dynamic tax preview calculation driven by configured database tax_profiles & tax_rates.
 * Zero hardcoded universal rates — if no tax profile is attached, tax is 0.
 * The backend PostgreSQL RPC (`pos_submit_order` / `pos_create_invoice`) is always the authoritative calculator.
 */
export function calculateDynamicTaxes(
  items: CartItem[],
  discountType: DiscountType = 'none',
  discountValue: number = 0,
  taxProfiles: TaxProfile[] = [],
  taxRates: TaxRate[] = [],
  defaultTaxProfileId?: string | null
): TaxBreakdown {
  const now = Date.now();
  const profileMap = new Map(taxProfiles.filter((p) => p.is_active).map((p) => [p.id, p]));

  const lineSubtotals = items.map((item) => {
    const basePrice = Number(item.variant?.price ?? item.menu_item.price ?? 0);
    const addonsPrice = (item.addons ?? []).reduce((s, a) => s + Number(a.price || 0), 0);
    return (basePrice + addonsPrice) * item.quantity;
  });

  const subtotal = lineSubtotals.reduce((s, v) => s + v, 0);

  let discountAmount = 0;
  if (discountType === 'flat') {
    discountAmount = Math.max(0, Math.min(subtotal, discountValue || 0));
  } else if (discountType === 'percentage') {
    discountAmount = Math.max(0, subtotal * (Math.min(100, Math.max(0, discountValue || 0)) / 100));
  }

  const subtotalAfterDiscount = Math.max(0, subtotal - discountAmount);
  const factor = subtotal > 0 ? subtotalAfterDiscount / subtotal : 0;

  let cgst = 0;
  let sgst = 0;
  let vat = 0;
  let totalTax = 0;

  items.forEach((item, idx) => {
    const profileId = item.menu_item.tax_profile_id || defaultTaxProfileId || null;
    if (!profileId) return;
    const profile = profileMap.get(profileId);
    if (!profile) return;

    const effectiveRates = taxRates.filter((r) => {
      if (r.tax_profile_id !== profile.id) return false;
      const from = new Date(r.effective_from).getTime();
      const until = r.effective_until ? new Date(r.effective_until).getTime() : Infinity;
      return from <= now && now < until;
    });

    if (effectiveRates.length === 0) return;

    const lineNet = lineSubtotals[idx] * factor;
    const totalRate = effectiveRates.reduce((s, r) => s + Number(r.rate), 0);
    const taxableBase = profile.inclusive && totalRate > 0 ? lineNet / (1 + totalRate / 100) : lineNet;

    effectiveRates.forEach((r) => {
      const amt = taxableBase * (Number(r.rate) / 100);
      const upper = r.name.toUpperCase();
      if (upper.includes('CGST')) cgst += amt;
      else if (upper.includes('SGST')) sgst += amt;
      else if (upper.includes('VAT')) vat += amt;
      if (!profile.inclusive) totalTax += amt;
    });
  });

  const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const rSub = round2(subtotal);
  const rDisc = round2(discountAmount);
  const rCgst = round2(cgst);
  const rSgst = round2(sgst);
  const rVat = round2(vat);
  const rTax = round2(totalTax);

  return {
    subtotal: rSub,
    discountAmount: rDisc,
    subtotalAfterDiscount: round2(subtotalAfterDiscount),
    cgst: rCgst,
    sgst: rSgst,
    vat: rVat,
    totalTax: rTax,
    grandTotal: round2(subtotalAfterDiscount + rTax),
  };
}
