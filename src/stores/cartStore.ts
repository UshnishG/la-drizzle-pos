import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CartItem, MenuItem, MenuItemVariant } from '@/types/database';
import { calculateIndianTaxes } from '@/lib/taxCalculations';

export const getCartItemId = (menuItem: MenuItem, variant?: MenuItemVariant) => {
  return `${menuItem.id}-${variant?.variant_name || 'base'}`;
};

export const getCartItemKey = (item: CartItem) => {
  return getCartItemId(item.menu_item, item.variant);
};

interface CartState {
  items: CartItem[];
  selectedTableId: string | null;
  setSelectedTable: (tableId: string | null) => void;
  addItem: (menuItem: MenuItem, variant?: MenuItemVariant) => void;
  removeItem: (cartItemId: string) => void;
  updateQuantity: (cartItemId: string, quantity: number) => void;
  updateInstructions: (cartItemId: string, instructions: string) => void;
  clearCart: () => void;
  getSubtotal: () => number;
  getTax: () => number;
  getTotal: () => number;
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      selectedTableId: null,
      setSelectedTable: (tableId) =>
        set((state) => ({
          selectedTableId: tableId,
          // When switching to a different table, start a fresh cart
          items: tableId === state.selectedTableId ? state.items : [],
        })),
      addItem: (menuItem, variant) =>
        set((state) => {
          const cartItemId = getCartItemId(menuItem, variant);
          const existing = state.items.find((i) => getCartItemKey(i) === cartItemId);
          if (existing) {
            return {
              items: state.items.map((i) =>
                getCartItemKey(i) === cartItemId ? { ...i, quantity: i.quantity + 1 } : i
              ),
            };
          }
          return { items: [...state.items, { menu_item: menuItem, variant, quantity: 1, special_instructions: '' }] };
        }),
      removeItem: (cartItemId) =>
        set((state) => ({ items: state.items.filter((i) => getCartItemKey(i) !== cartItemId) })),
      updateQuantity: (cartItemId, quantity) =>
        set((state) => ({
          items: quantity <= 0
            ? state.items.filter((i) => getCartItemKey(i) !== cartItemId)
            : state.items.map((i) => (getCartItemKey(i) === cartItemId ? { ...i, quantity } : i)),
        })),
      updateInstructions: (cartItemId, instructions) =>
        set((state) => ({
          items: state.items.map((i) =>
            getCartItemKey(i) === cartItemId ? { ...i, special_instructions: instructions } : i
          ),
        })),
      // Clear items but keep the selected table so staff can continue
      // adding more items for the same table seamlessly.
      clearCart: () => set((state) => ({ items: [], selectedTableId: state.selectedTableId })),
      getSubtotal: () =>
        get().items.reduce((sum, i) => sum + (i.variant?.price ?? i.menu_item.price) * i.quantity, 0),
      getTax: () => {
        const taxes = calculateIndianTaxes(get().items, 'none', 0);
        return taxes.totalTax;
      },
      getTotal: () => {
        const taxes = calculateIndianTaxes(get().items, 'none', 0);
        return taxes.grandTotal;
      },
    }),
    { name: 'la-drizzle-cart' }
  )
);
