import { TableGrid } from '@/components/staff/TableGrid';
import { MenuGrid } from '@/components/staff/MenuGrid';
import { Cart } from '@/components/staff/Cart';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { LogOut, Utensils } from 'lucide-react';

export default function Staff() {
  const { signOut } = useAuth();

  return (
    <div className="flex h-screen flex-col bg-background">
      {/* Header */}
      <header className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary">
            <Utensils className="h-4 w-4 text-primary-foreground" />
          </div>
          <span className="font-display text-lg font-bold">La Drizzle</span>
        </div>
        <Button variant="ghost" size="sm" onClick={signOut}>
          <LogOut className="mr-1 h-4 w-4" /> Sign Out
        </Button>
      </header>

      {/* Content: mobile = stacked, desktop = side-by-side */}
      <div className="flex flex-1 overflow-hidden">
        <div className="flex flex-1 flex-col gap-4 overflow-auto p-4 lg:flex-row">
          {/* Left: Tables + Menu */}
          <div className="flex flex-1 flex-col gap-4 overflow-auto">
            <TableGrid />
            <MenuGrid />
          </div>
          {/* Right: Cart */}
          <div className="w-full lg:w-80 shrink-0">
            <Cart />
          </div>
        </div>
      </div>
    </div>
  );
}
