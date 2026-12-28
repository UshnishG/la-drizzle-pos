import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import type { RestaurantSettings } from '@/types/database';
import { LaDrizzleMark } from '@/components/LaDrizzleBrand';
import { AdminOverview } from '@/components/admin/AdminOverview';
import { AdminMenuTaxes } from '@/components/admin/AdminMenuTaxes';
import { AdminTablesQR } from '@/components/admin/AdminTablesQR';
import { AdminStaffDevices } from '@/components/admin/AdminStaffDevices';
import { AdminInventoryBar } from '@/components/admin/AdminInventoryBar';
import { AdminAccountsCustomers } from '@/components/admin/AdminAccountsCustomers';
import { AdminRecordsExplorer, AdminReportsPanel, AdminSettingsPanel } from '@/components/admin/AdminReportsExplorer';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import {
  ChefHat,
  Database,
  Grid3X3,
  LayoutDashboard,
  LogOut,
  Menu,
  QrCode,
  Receipt,
  Settings,
  ShoppingCart,
  TrendingUp,
  Users,
  UtensilsCrossed,
  Wallet,
  Wine,
} from 'lucide-react';
import { cn } from '@/lib/utils';

type AdminTab =
  | 'overview'
  | 'menu'
  | 'tables'
  | 'staff'
  | 'inventory'
  | 'accounts'
  | 'reports'
  | 'explorer'
  | 'settings';

const NAV_ITEMS: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'menu', label: 'Menu & Taxes', icon: UtensilsCrossed },
  { id: 'tables', label: 'Tables & QR', icon: QrCode },
  { id: 'staff', label: 'Staff & Devices', icon: Users },
  { id: 'inventory', label: 'Inventory & Bar', icon: Wine },
  { id: 'accounts', label: 'Accounts & Cash', icon: Wallet },
  { id: 'reports', label: 'Reports', icon: TrendingUp },
  { id: 'explorer', label: 'Records & Audit', icon: Database },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function Admin() {
  const { user, signOut } = useAuth();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [mobileOpen, setMobileOpen] = useState(false);

  const { data: settings = null } = useQuery<RestaurantSettings | null>({
    queryKey: ['admin-settings'],
    queryFn: async () => {
      const { data } = await supabase.from('restaurant_settings').select('*').eq('id', true).maybeSingle();
      return (data ?? null) as RestaurantSettings | null;
    },
  });

  const SidebarNav = (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="p-5 border-b border-sidebar-border">
        <LaDrizzleMark light />
        <p className="mt-2 truncate text-[11px] text-sidebar-foreground/50">{user?.email || 'Administrator'}</p>
      </div>

      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id);
              setMobileOpen(false);
            }}
            className={cn(
              'flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors',
              tab === item.id
                ? 'bg-sidebar-accent text-sidebar-primary'
                : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground'
            )}
          >
            <item.icon className="h-4 w-4 shrink-0" />
            <span>{item.label}</span>
          </button>
        ))}

        <div className="pt-4 mt-4 border-t border-sidebar-border space-y-1">
          <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-widest text-sidebar-foreground/40">
            Live Terminals
          </div>
          {[
            { to: '/staff', label: 'Staff POS', icon: ShoppingCart },
            { to: '/floor', label: 'Floor View', icon: Grid3X3 },
            { to: '/billing', label: 'Billing Console', icon: Receipt },
            { to: '/kds', label: 'Kitchen Monitor', icon: ChefHat },
            { to: '/bar', label: 'Bar Monitor', icon: Wine },
          ].map((l) => (
            <Link
              key={l.to}
              to={l.to}
              className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-xs font-medium text-sidebar-foreground/65 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
            >
              <l.icon className="h-3.5 w-3.5 shrink-0" />
              <span>{l.label}</span>
            </Link>
          ))}
        </div>
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <Button
          variant="ghost"
          size="sm"
          onClick={signOut}
          className="w-full justify-start gap-2 text-red-400 hover:bg-red-500/10 hover:text-red-300"
        >
          <LogOut className="h-4 w-4" /> Sign Out
        </Button>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen flex-col md:flex-row bg-background overflow-hidden">
      {/* Mobile Header */}
      <header className="flex md:hidden items-center justify-between border-b bg-sidebar px-3 py-2.5 text-sidebar-foreground shrink-0">
        <LaDrizzleMark light />
        <Button
          size="icon"
          variant="ghost"
          className="text-sidebar-foreground hover:bg-sidebar-accent"
          onClick={() => setMobileOpen(true)}
          aria-label="Open menu"
        >
          <Menu className="h-5 w-5" />
        </Button>
      </header>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 p-0 border-sidebar-border">
          {SidebarNav}
        </SheetContent>
      </Sheet>

      {/* Desktop Sidebar */}
      <aside className="hidden md:block w-64 shrink-0 border-r border-sidebar-border">
        {SidebarNav}
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 min-w-0 custom-scrollbar">
        <div className="mx-auto max-w-7xl">
          {tab === 'overview' && <AdminOverview onNavigate={(t) => setTab(t as AdminTab)} />}
          {tab === 'menu' && <AdminMenuTaxes />}
          {tab === 'tables' && <AdminTablesQR />}
          {tab === 'staff' && <AdminStaffDevices />}
          {tab === 'inventory' && <AdminInventoryBar />}
          {tab === 'accounts' && <AdminAccountsCustomers settings={settings} />}
          {tab === 'reports' && <AdminReportsPanel settings={settings} />}
          {tab === 'explorer' && <AdminRecordsExplorer />}
          {tab === 'settings' && <AdminSettingsPanel settings={settings} />}
        </div>
      </main>
    </div>
  );
}
