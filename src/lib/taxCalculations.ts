import type { CartItem, DiscountType } from '@/types/database';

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

export function calculateIndianTaxes(
  items: CartItem[],
  discountType: DiscountType = 'none',
  discountValue: number = 0
): TaxBreakdown {
  let totalSubtotal = 0;

  // Calculate total subtotal
  items.forEach((item) => {
    const price = item.variant?.price || item.menu_item.price;
    const itemTotal = price * item.quantity;
    totalSubtotal += itemTotal;
  });

  // Apply discount
  let discountAmount = 0;
  if (discountType === 'flat') {
    discountAmount = discountValue;
  } else if (discountType === 'percentage') {
    discountAmount = (totalSubtotal * discountValue) / 100;
  }

  // Prevent discount from exceeding subtotal and avoid negative values
  if (discountAmount > totalSubtotal) {
    discountAmount = totalSubtotal;
  }

  const subtotalAfterDiscount = Math.max(totalSubtotal - discountAmount, 0);

  // GST for all items: 2.5% CGST + 2.5% SGST = 5% total
  const cgst = subtotalAfterDiscount * 0.025;
  const sgst = subtotalAfterDiscount * 0.025;

  // No VAT - everything uses GST
  const vat = 0;

  const totalTax = cgst + sgst + vat;
  const grandTotal = subtotalAfterDiscount + totalTax;

  return {
    subtotal: totalSubtotal,
    discountAmount,
    subtotalAfterDiscount,
    cgst,
    sgst,
    vat,
    totalTax,
    grandTotal,
  };
}