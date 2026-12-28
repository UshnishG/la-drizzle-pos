import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { CartItem, MenuAddon, MenuItem, MenuItemVariant, OrderType } from '@/types/database';

export const getCartItemId = (menuItem: MenuItem, variant?: MenuItemVariant, addons?: MenuAddon[]) => {
  const addonPart = (addons ?? []).map((a) => a.id).sort().join(',');
  return `${menuItem.id}::${variant?.id || variant?.variant_name || 'base'}::${addonPart}`;
};

export const getCartItemKey = (item: CartItem) => getCartItemId(item.menu_item, item.variant, item.addons);

interface CartState {
  items: CartItem[];
  selectedTableId: string | null;
  orderType: OrderType;
  orderNotes: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  isTab: boolean;
  setSelectedTable: (tableId: string | null) => void;
  setOrderType: (t: OrderType) => void;
  setOrderNotes: (notes: string) => void;
  setCustomerInfo: (info: { name?: string; phone?: string; address?: string }) => void;
  setIsTab: (val: boolean) => void;
  addItem: (menuItem: MenuItem, variant?: MenuItemVariant, addons?: MenuAddon[], instructions?: string) => void;
  removeItem: (cartItemId: string) => void;
  updateQuantity: (cartItemId: string, quantity: number) => void;
  updateInstructions: (cartItemId: string, instructions: string) => void;
  clearCart: (keepTable?: boolean) => void;
  getSubtotal: () => number;
  getItemCount: () => number;
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      items: [],
      selectedTableId: null,
      orderType: 'dine_in',
      orderNotes: '',
      customerName: '',
      customerPhone: '',
      deliveryAddress: '',
      isTab: false,
      setSelectedTable: (tableId) =>
        set((state) => ({
          selectedTableId: tableId,
          orderType: tableId ? 'dine_in' : state.orderType,
          items: tableId === state.selectedTableId ? state.items : [],
        })),
      setOrderType: (orderType) =>
        set((state) => ({
          orderType,
          selectedTableId: orderType === 'dine_in' ? state.selectedTableId : null,
        })),
      setOrderNotes: (orderNotes) => set({ orderNotes }),
      setCustomerInfo: (info) =>
        set((state) => ({
          customerName: info.name ?? state.customerName,
          customerPhone: info.phone ?? state.customerPhone,
          deliveryAddress: info.address ?? state.deliveryAddress,
        })),
      setIsTab: (isTab) => set({ isTab }),
      addItem: (menuItem, variant, addons = [], instructions = '') =>
        set((state) => {
          const cartItemId = getCartItemId(menuItem, variant, addons);
          const existing = state.items.find((i) => getCartItemKey(i) === cartItemId);
          if (existing) {
            return {
              items: state.items.map((i) =>
                getCartItemKey(i) === cartItemId
                  ? { ...i, quantity: i.quantity + 1, special_instructions: instructions || i.special_instructions }
                  : i
              ),
            };
          }
          return {
            items: [
              ...state.items,
              { menu_item: menuItem, variant, addons, quantity: 1, special_instructions: instructions },
            ],
          };
        }),
      removeItem: (cartItemId) =>
        set((state) => ({ items: state.items.filter((i) => getCartItemKey(i) !== cartItemId) })),
      updateQuantity: (cartItemId, quantity) =>
        set((state) => ({
          items:
            quantity <= 0
              ? state.items.filter((i) => getCartItemKey(i) !== cartItemId)
              : state.items.map((i) => (getCartItemKey(i) === cartItemId ? { ...i, quantity } : i)),
        })),
      updateInstructions: (cartItemId, instructions) =>
        set((state) => ({
          items: state.items.map((i) =>
            getCartItemKey(i) === cartItemId ? { ...i, special_instructions: instructions } : i
          ),
        })),
      clearCart: (keepTable = true) =>
        set((state) => ({
          items: [],
          orderNotes: '',
          customerName: '',
          customerPhone: '',
          deliveryAddress: '',
          isTab: false,
          selectedTableId: keepTable ? state.selectedTableId : null,
        })),
      getSubtotal: () =>
        get().items.reduce((sum, i) => {
          const unit = Number(i.variant?.price ?? i.menu_item.price ?? 0);
          const addons = (i.addons ?? []).reduce((a, x) => a + Number(x.price || 0), 0);
          return sum + (unit + addons) * i.quantity;
        }, 0),
      getItemCount: () => get().items.reduce((sum, i) => sum + i.quantity, 0),
    }),
    { name: 'la-drizzle-cart-v2' }
  )
);
