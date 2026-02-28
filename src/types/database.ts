export type AppRole = 'owner' | 'staff' | 'kitchen';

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

export interface MenuItem {
  id: string;
  name: string;
  category: string;
  price: number;
  is_available: boolean;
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
  created_at: string;
  created_by: string | null;
}

export interface OrderItem {
  id: string;
  order_id: string;
  menu_item_id: string;
  quantity: number;
  special_instructions: string;
  status: OrderItemStatus;
  created_at: string;
}

export interface OrderWithItems extends Order {
  order_items: (OrderItem & { menu_item?: MenuItem })[];
  table?: RestaurantTable;
}

export interface CartItem {
  menu_item: MenuItem;
  quantity: number;
  special_instructions: string;
}
