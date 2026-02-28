export type AppRole = 'owner' | 'staff' | 'kitchen' | 'bar';

export interface Profile {
  id: string;
  full_name: string;
  created_at: string;
}

export interface UserRole {
  id: string;
  user_id: string;
  role: AppRole;
}

export type TableStatus = 'available' | 'occupied' | 'reserved';

export interface RestaurantTable {
  id: string;
  number: number;
  status: TableStatus;
}

export type TaxType = 'food_gst' | 'alcohol_vat' | 'none';
export type PaymentMethod = 'cash' | 'card' | 'upi' | 'split';
export type DiscountType = 'flat' | 'percentage' | 'none';

export interface MenuItem {
  id: string;
  name: string;
  category: string;
  price: number;
  is_available: boolean;
  tax_type: TaxType;
  has_variants: boolean;
  description: string;
  created_at: string;
}

export interface MenuItemVariant {
  id: string;
  menu_item_id: string;
  variant_name: string;
  price: number;
  created_at: string;
}

export type OrderStatus = 'pending' | 'preparing' | 'ready' | 'served' | 'paid';
export type OrderItemStatus = 'pending' | 'preparing' | 'ready' | 'served';

export interface Order {
  id: string;
  table_id: string;
  status: OrderStatus;
  subtotal: number;
  tax: number;
  total: number;
  is_tab: boolean;
  tab_opened_at: string | null;
  discount_type: DiscountType;
  discount_value: number;
  discount_amount: number;
  cgst: number;
  sgst: number;
  vat: number;
  payment_method: PaymentMethod | null;
  settled_at: string | null;
  settled_by: string | null;
  created_at: string;
  created_by: string | null;
}

export interface OrderItem {
  id: string;
  order_id: string;
  menu_item_id: string;
  variant_id: string | null;
  variant_name: string | null;
  unit_price: number;
  quantity: number;
  special_instructions: string;
  status: OrderItemStatus;
  is_void: boolean;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  tax_type: TaxType;
  created_at: string;
}

export interface Transaction {
  id: string;
  order_id: string;
  amount: number;
  payment_method: PaymentMethod;
  transaction_date: string;
  created_by: string | null;
  notes: string | null;
}

export interface DailyReport {
  id: string;
  report_date: string;
  total_revenue: number;
  total_cgst: number;
  total_sgst: number;
  total_vat: number;
  total_discounts: number;
  cash_revenue: number;
  card_revenue: number;
  upi_revenue: number;
  total_orders: number;
  created_at: string;
  generated_by: string | null;
}

export interface VoidLog {
  id: string;
  order_item_id: string;
  voided_by: string;
  authorized_by: string | null;
  reason: string;
  created_at: string;
}

export interface OrderWithItems extends Order {
  order_items: (OrderItem & { menu_item?: MenuItem })[];
  table?: RestaurantTable;
}

export interface CartItem {
  menu_item: MenuItem;
  variant?: MenuItemVariant;
  quantity: number;
  special_instructions: string;
}
