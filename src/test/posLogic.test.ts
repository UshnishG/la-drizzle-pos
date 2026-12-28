import { describe, expect, it, beforeEach } from 'vitest';
import { calculateDynamicTaxes } from '@/lib/taxCalculations';
import { parseLegacyMenuJson } from '@/lib/csvUpload';
import { enqueueOfflineAction, getOfflineQueue, removeQueuedAction } from '@/lib/offlineQueue';
import { useCartStore } from '@/stores/cartStore';
import type { MenuItem, TaxProfile, TaxRate } from '@/types/database';

const sampleFood: MenuItem = {
  id: 'm1',
  name: 'Chicken Tikka',
  category: 'Starters',
  price: 150,
  is_available: true,
  tax_type: 'food_gst',
  tax_profile_id: 'tp-gst5',
  station: 'kitchen',
  has_variants: false,
  is_alcohol: false,
  dietary_type: 'non_veg',
  allergens: [],
  prep_time_minutes: 15,
  sort_order: 0,
  description: '',
};

const sampleDrink: MenuItem = {
  id: 'm2',
  name: 'Single Malt',
  category: 'Whisky',
  price: 200,
  is_available: true,
  tax_type: 'none',
  tax_profile_id: null,
  station: 'bar',
  has_variants: true,
  is_alcohol: true,
  dietary_type: 'vegan',
  allergens: [],
  prep_time_minutes: 3,
  sort_order: 0,
  description: '',
};

const gstProfile: TaxProfile = { id: 'tp-gst5', name: 'GST 5%', is_active: true, inclusive: false };
const gstRates: TaxRate[] = [
  { id: 'r1', tax_profile_id: 'tp-gst5', name: 'CGST', rate: 2.5, effective_from: '2020-01-01T00:00:00Z', effective_until: null },
  { id: 'r2', tax_profile_id: 'tp-gst5', name: 'SGST', rate: 2.5, effective_from: '2020-01-01T00:00:00Z', effective_until: null },
];

describe('Dynamic tax calculations', () => {
  it('defaults to zero tax when no tax profiles are attached', () => {
    const res = calculateDynamicTaxes(
      [
        { menu_item: sampleFood, quantity: 2, special_instructions: '' },
        { menu_item: sampleDrink, quantity: 1, special_instructions: '' },
      ],
      'none',
      0,
      [],
      []
    );
    expect(res.subtotal).toBe(500);
    expect(res.totalTax).toBe(0);
    expect(res.grandTotal).toBe(500);
  });

  it('computes configured exclusive CGST/SGST per item tax profile', () => {
    const res = calculateDynamicTaxes(
      [
        { menu_item: sampleFood, quantity: 2, special_instructions: '' }, // 300 @ 5% GST = 15
        { menu_item: sampleDrink, quantity: 1, special_instructions: '' }, // 200 @ 0%
      ],
      'none',
      0,
      [gstProfile],
      gstRates
    );
    expect(res.subtotal).toBe(500);
    expect(res.cgst).toBe(7.5);
    expect(res.sgst).toBe(7.5);
    expect(res.totalTax).toBe(15);
    expect(res.grandTotal).toBe(515);
  });

  it('prorates percentage discount safely before tax', () => {
    const res = calculateDynamicTaxes(
      [{ menu_item: sampleFood, quantity: 2, special_instructions: '' }], // 300
      'percentage',
      10, // -30 => 270
      [gstProfile],
      gstRates
    );
    expect(res.discountAmount).toBe(30);
    expect(res.subtotalAfterDiscount).toBe(270);
    expect(res.totalTax).toBe(13.5);
    expect(res.grandTotal).toBe(283.5);
  });
});

describe('Legacy menu.json safe parser', () => {
  it('divides paise by 100 and preserves station routing', () => {
    const parsed = parseLegacyMenuJson([
      ['Vanilla Shake', 'Milk Shake', 7500, 'kitchen'],
      ['Old Monk', 'Rum', 20000, 'bar'],
    ]);
    expect(parsed[0].price).toBe(75);
    expect(parsed[0].station).toBe('kitchen');
    expect(parsed[1].price).toBe(200);
    expect(parsed[1].station).toBe('bar');
    expect(parsed[1].tax_type).toBe('alcohol_vat');
  });
});

describe('Offline queue safety', () => {
  beforeEach(() => localStorage.clear());

  it('blocks silent offline confirmation of payments and invoices', () => {
    expect(() => enqueueOfflineAction('staff/billing/record-payment', { amount: 500 })).toThrow();
    expect(() => enqueueOfflineAction('staff/billing/create-invoice', {})).toThrow();
  });

  it('enqueues and removes order actions cleanly', () => {
    const entry = enqueueOfflineAction('staff/order/submit', { table_id: 't1' });
    expect(getOfflineQueue()).toHaveLength(1);
    removeQueuedAction(entry.id);
    expect(getOfflineQueue()).toHaveLength(0);
  });
});

describe('Cart store with variants & add-ons', () => {
  beforeEach(() => {
    useCartStore.getState().clearCart(false);
  });

  it('tracks variants separately and computes accurate subtotal', () => {
    const store = useCartStore.getState();
    store.setSelectedTable('table-1');
    store.addItem(sampleDrink, { id: 'v30', menu_item_id: 'm2', variant_name: '30ml', price: 200 });
    store.addItem(sampleDrink, { id: 'v60', menu_item_id: 'm2', variant_name: '60ml', price: 380 });
    expect(useCartStore.getState().items).toHaveLength(2);
    expect(useCartStore.getState().getSubtotal()).toBe(580);
  });
});
