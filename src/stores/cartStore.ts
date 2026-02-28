import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CartItem, MenuItem } from '@/types/database';

interface CartState {
  items: CartItem[];
  selectedTableId: string | null;
  setSelectedTable: (tableId: string | null) => void;
  addItem: (menuItem: MenuItem) => void;
  removeItem: (menuItemId: string) => void;
  updateQuantity: (menuItemId: string, quantity: number) => void;
  updateInstructions: (menuItemId: string, instructions: string) => void;
  clearCart: () => void;
  getSubtotal: () => number;
  getTax: () => number;
  getTotal: () => number;
}

const TAX_RATE = 0.08;

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      selectedTableId: null,
      setSelectedTable: (tableId) => set({ selectedTableId: tableId }),
      addItem: (menuItem) =>
        set((state) => {
          const existing = state.items.find((i) => i.menu_item.id === menuItem.id);
          if (existing) {
            return {
              items: state.items.map((i) =>
                i.menu_item.id === menuItem.id ? { ...i, quantity: i.quantity + 1 } : i
              ),
            };
          }
          return { items: [...state.items, { menu_item: menuItem, quantity: 1, special_instructions: '' }] };
        }),
      removeItem: (menuItemId) =>
        set((state) => ({ items: state.items.filter((i) => i.menu_item.id !== menuItemId) })),
      updateQuantity: (menuItemId, quantity) =>
        set((state) => ({
          items: quantity <= 0
            ? state.items.filter((i) => i.menu_item.id !== menuItemId)
            : state.items.map((i) => (i.menu_item.id === menuItemId ? { ...i, quantity } : i)),
        })),
      updateInstructions: (menuItemId, instructions) =>
        set((state) => ({
          items: state.items.map((i) =>
            i.menu_item.id === menuItemId ? { ...i, special_instructions: instructions } : i
          ),
        })),
      clearCart: () => set({ items: [], selectedTableId: null }),
      getSubtotal: () => get().items.reduce((sum, i) => sum + i.menu_item.price * i.quantity, 0),
      getTax: () => get().getSubtotal() * TAX_RATE,
      getTotal: () => get().getSubtotal() + get().getTax(),
    }),
    { name: 'la-drizzle-cart' }
  )
);
