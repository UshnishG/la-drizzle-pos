// Complete domain types for La Drizzle POS (aligned with supabase/migrations/20261228000100 & 20261228000200).
// Only Admin ('owner') is a Supabase Auth account role; Staff use paired devices + codes,
// and Kitchen/Bar are separately paired preparation terminals.

export type AppRole = 'owner';
export type TerminalStation = 'staff' | 'kitchen' | 'bar';
export type MenuStation = 'kitchen' | 'bar';
export type DietaryType = 'veg' | 'non_veg' | 'egg' | 'vegan';
export type TaxType = 'food_gst' | 'alcohol_vat' | 'none';
export type PaymentMethod = 'cash' | 'card' | 'upi' | 'credit' | 'other';
export type DiscountType = 'none' | 'flat' | 'percentage';
export type OrderType = 'dine_in' | 'takeaway' | 'delivery';
export type OrderStatus = 'pending' | 'preparing' | 'ready' | 'served' | 'paid' | 'cancelled' | 'held';
export type OrderItemStatus = 'pending' | 'preparing' | 'ready' | 'served';
export type TableStatus = 'available' | 'occupied' | 'reserved';
export type TicketStatus = 'pending' | 'preparing' | 'ready' | 'served' | 'cancelled';
export type InvoiceStatus = 'draft' | 'issued' | 'part_paid' | 'paid' | 'void' | 'refunded';

export interface RestaurantSettings {
  id: boolean;
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  fssai_number: string | null;
  licence_number: string | null;
  logo_url: string | null;
  upi_vpa: string | null;
  currency: string;
  timezone: string;
  invoice_prefix: string;
  receipt_footer: string | null;
  receipt_width: '58mm' | '80mm' | 'A4';
  default_tax_profile_id: string | null;
  auto_deduct_inventory: boolean;
  guest_qr_enabled: boolean;
  settings: Record<string, unknown>;
  updated_at: string;
}

export interface StaffMember {
  id: string;
  staff_code: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  assigned_section: string | null;
  status: 'active' | 'inactive' | 'pending';
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface StaffRegistrationRequest {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  status: 'pending' | 'approved' | 'rejected';
  staff_id: string | null;
  reviewed_by: string | null;
  notes: string | null;
  requested_at: string;
  reviewed_at: string | null;
}

export interface PosDevice {
  id: string;
  name: string;
  station: TerminalStation;
  is_active: boolean;
  registered_by: string | null;
  created_at: string;
  last_seen_at: string | null;
}

export interface PosSession {
  id: string;
  device_id: string;
  staff_id: string | null;
  station: TerminalStation;
  staff_code_snapshot: string | null;
  started_at: string;
  expires_at: string;
  ended_at: string | null;
  staff_members?: { full_name: string } | null;
  pos_devices?: { name: string } | null;
}

export interface TableSection {
  id: string;
  name: string;
  display_order: number;
  is_active: boolean;
}

export interface RestaurantTable {
  id: string;
  number: number;
  label: string | null;
  section_id: string | null;
  capacity: number;
  status: TableStatus;
  is_active: boolean;
  qr_token: string;
  assigned_staff_id: string | null;
  pos_x?: number | null;
  pos_y?: number | null;
  shape?: 'square' | 'round' | 'rect';
  width_px?: number;
  height_px?: number;
  table_sections?: { name: string } | null;
}

export interface TableVisit {
  id: string;
  table_id: string;
  staff_id: string | null;
  customer_id: string | null;
  guest_count: number | null;
  notes: string | null;
  opened_at: string;
  closed_at: string | null;
}

export interface Reservation {
  id: string;
  table_id: string;
  customer_id: string | null;
  guest_name: string;
  guest_phone: string | null;
  party_size: number;
  reserved_for: string;
  status: 'pending' | 'confirmed' | 'seated' | 'completed' | 'cancelled' | 'no_show';
  notes: string | null;
  created_at: string;
  tables?: { number: number; label: string | null } | null;
}

export interface TaxProfile {
  id: string;
  name: string;
  is_active: boolean;
  inclusive: boolean;
}

export interface TaxRate {
  id: string;
  tax_profile_id: string;
  name: string;
  rate: number;
  effective_from: string;
  effective_until: string | null;
}

export interface MenuCategory {
  id: string;
  name: string;
  display_order: number;
  is_active: boolean;
}

export interface MenuItemVariant {
  id: string;
  menu_item_id: string;
  variant_name: string;
  price: number;
  volume_ml?: number | null;
  is_available?: boolean;
  created_at?: string;
}

export interface MenuAddon {
  id: string;
  menu_item_id: string;
  name: string;
  price: number;
  is_available: boolean;
}

export interface MenuItem {
  id: string;
  name: string;
  category: string;
  category_id?: string | null;
  price: number;
  is_available: boolean;
  tax_type: TaxType;
  tax_profile_id?: string | null;
  station: MenuStation;
  has_variants: boolean;
  is_alcohol: boolean;
  is_vegetarian?: boolean | null;
  dietary_type: DietaryType;
  allergens: string[];
  prep_time_minutes: number;
  sort_order: number;
  image_url?: string | null;
  description: string;
  archived_at?: string | null;
  created_at?: string;
  menu_item_variants?: MenuItemVariant[];
  menu_addons?: MenuAddon[];
  // Guest API shorthand
  variants?: MenuItemVariant[];
  addons?: MenuAddon[];
}

export interface Promotion {
  id: string;
  name: string;
  coupon_code: string | null;
  discount_type: 'flat' | 'percentage';
  value: number;
  min_order_amount: number;
  max_discount_amount: number | null;
  starts_at: string | null;
  ends_at: string | null;
  is_active: boolean;
}

export interface OrderItemAddon {
  id: string;
  order_item_id: string;
  addon_id: string | null;
  name_snapshot: string;
  unit_price: number;
  quantity: number;
}

export interface OrderItem {
  id: string;
  order_id: string;
  menu_item_id: string;
  variant_id: string | null;
  variant_name: string | null;
  unit_price: number;
  item_name_snapshot: string | null;
  station: MenuStation | null;
  quantity: number;
  special_instructions: string;
  status: OrderItemStatus;
  is_void: boolean;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  tax_type: TaxType | null;
  tax_snapshot?: Record<string, unknown>;
  created_at: string;
  order_item_addons?: OrderItemAddon[];
  menu_item?: MenuItem;
}

export interface PreparationTicketItem {
  id: string;
  ticket_id: string;
  order_id: string;
  order_item_id: string;
  item_name: string;
  variant_name: string | null;
  quantity: number;
  instructions: string | null;
  status: TicketStatus;
}

export interface PreparationTicket {
  id: string;
  ticket_number: number;
  order_id: string;
  station: MenuStation;
  ticket_type: 'KOT' | 'BOT';
  staff_id: string | null;
  table_number_snapshot: number | null;
  status: TicketStatus;
  is_refire?: boolean;
  refire_reason?: string | null;
  created_at: string;
  ready_at: string | null;
  served_at: string | null;
  preparation_ticket_items?: PreparationTicketItem[];
  orders?: {
    order_number?: number;
    order_type?: OrderType;
    source?: string;
    notes?: string | null;
    staff_code_snapshot?: string | null;
    tables?: { number: number; label: string | null } | null;
  } | null;
}

export interface OrderReadyNotification {
  id: string;
  ticket_id: string;
  recipient_staff_id: string | null;
  created_at: string;
  read_at: string | null;
  preparation_tickets?: PreparationTicket | null;
}

export interface Order {
  id: string;
  order_number?: number;
  table_id: string | null;
  visit_id?: string | null;
  staff_id?: string | null;
  staff_code_snapshot?: string | null;
  order_type: OrderType;
  source?: string;
  status: OrderStatus;
  subtotal: number;
  tax: number;
  total: number;
  is_tab: boolean;
  discount_type: DiscountType;
  discount_value: number;
  discount_amount: number;
  cgst: number;
  sgst: number;
  vat: number;
  round_off?: number;
  payment_method: string | null;
  notes?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  delivery_address?: string | null;
  settled_at: string | null;
  created_at: string;
}

export interface OrderWithItems extends Order {
  order_items: OrderItem[];
  table?: RestaurantTable | null;
  tables?: { number: number; label: string | null } | null;
  preparation_tickets?: PreparationTicket[];
}

export interface TableRequest {
  id: string;
  table_id: string;
  visit_id: string | null;
  request_type: 'call_waiter' | 'request_bill' | 'order';
  payload: {
    items?: Array<{
      menu_item_id: string;
      name: string;
      variant_id?: string | null;
      quantity: number;
      special_instructions?: string;
    }>;
    age_confirmed?: boolean;
    note?: string;
  };
  status: 'pending' | 'accepted' | 'rejected' | 'completed';
  order_id: string | null;
  handled_by: string | null;
  created_at: string;
  handled_at: string | null;
  tables?: { number: number; label: string | null } | null;
}

export interface InvoiceLine {
  id: string;
  invoice_id: string;
  order_item_id: string;
  item_name: string;
  variant_name: string | null;
  quantity: number;
  unit_price: number;
  discount_amount: number;
  tax_breakdown: Record<string, unknown>;
  line_total: number;
}

export interface Payment {
  id: string;
  invoice_id: string;
  staff_id: string | null;
  admin_id: string | null;
  method: PaymentMethod;
  amount: number;
  tip_amount?: number;
  status: 'pending' | 'confirmed' | 'failed' | 'void';
  source?: 'manual' | 'gateway';
  provider_status?: string | null;
  external_reference: string | null;
  received_at: string;
  notes?: string | null;
  refunds?: Refund[];
}

export interface Refund {
  id: string;
  payment_id: string;
  amount: number;
  reason: string;
  approved_by: string;
  status: 'pending' | 'confirmed' | 'failed';
  reference: string | null;
  created_at: string;
}

export interface Invoice {
  id: string;
  invoice_number: number;
  display_number: string | null;
  visit_id: string | null;
  customer_id: string | null;
  staff_id: string | null;
  customer_snapshot: { name?: string; phone?: string; email?: string };
  merchant_snapshot: Record<string, string | null | undefined>;
  status: InvoiceStatus;
  subtotal: number;
  discount: number;
  discount_type: DiscountType;
  discount_value: number;
  tax: number;
  round_off: number;
  tip_amount: number;
  total: number;
  currency: string;
  issued_at: string | null;
  paid_at: string | null;
  created_at: string;
  notes?: string | null;
  void_reason?: string | null;
  invoice_lines?: InvoiceLine[];
  payments?: Payment[];
}

export interface InventoryItem {
  id: string;
  sku: string | null;
  name: string;
  base_unit: 'ml' | 'g' | 'each';
  is_alcohol: boolean;
  reorder_level: number;
  is_active: boolean;
  on_hand?: number;
  low_stock?: boolean;
}

export interface LiquorBottle {
  id: string;
  inventory_item_id: string;
  lot_id: string | null;
  bottle_volume_ml: number;
  status: 'sealed' | 'open' | 'empty' | 'discarded';
  opened_at: string | null;
  closed_at: string | null;
  inventory_items?: { name: string; sku: string | null } | null;
  liquor_pours?: Array<{ id: string; volume_ml: number; created_at: string }>;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  tax_id: string | null;
}

export interface CashShift {
  id: string;
  device_id: string | null;
  opened_by: string | null;
  closed_by: string | null;
  opening_cash: number;
  declared_closing_cash: number | null;
  expected_closing_cash: number | null;
  opened_at: string;
  closed_at: string | null;
}

export interface Expense {
  id: string;
  category: string;
  description: string;
  amount: number;
  expense_date: string;
  method: string | null;
  receipt_url: string | null;
  created_at: string;
}

export interface Customer {
  id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  marketing_consent: boolean;
  birthday: string | null;
  created_at: string;
}

export interface CartItem {
  menu_item: MenuItem;
  variant?: MenuItemVariant;
  addons?: MenuAddon[];
  quantity: number;
  special_instructions: string;
}
