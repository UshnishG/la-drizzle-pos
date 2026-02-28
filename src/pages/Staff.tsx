import { TableGrid } from '@/components/staff/TableGrid';
import { MenuGrid } from '@/components/staff/MenuGrid';
import { Cart } from '@/components/staff/Cart';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { LogOut, Utensils, ShoppingCart } from 'lucide-react';
import { useCartStore } from '@/stores/cartStore';
import {
  Sheet,
  SheetContent,
  SheetTrigger,
} from "@/components/ui/sheet";

export default function Staff() {
  const { signOut } = useAuth();
  const cartItems = useCartStore((state) => state.items);
  const cartTotal = useCartStore((state) => state.getTotal());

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
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div className="flex flex-1 flex-col gap-4 min-h-0 p-4 lg:flex-row overflow-hidden">
          {/* Left: Tables + Menu — Tables shrink, Menu scrolls independently */}
          <div className="flex flex-1 flex-col gap-4 min-h-0 overflow-hidden">
            <TableGrid />
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain -mx-4 px-4 pb-24 lg:pb-4 [-webkit-overflow-scrolling:touch]">
              <MenuGrid />
            </div>
          </div>
          {/* Right: Cart (Desktop only) */}
          <div className="hidden lg:block w-80 shrink-0">
            <Cart />
          </div>
        </div>
      </div>

      {/* Mobile Cart Floating Action Bar */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 p-4 bg-background/80 backdrop-blur-md border-t border-border/50 shadow-[0_-10px_40px_rgba(0,0,0,0.1)] z-50">
        <Sheet>
          <SheetTrigger asChild>
            <Button className="w-full h-14 rounded-2xl flex items-center justify-between px-6 bg-primary text-primary-foreground shadow-lg active:scale-[0.98] transition-all">
              <div className="flex items-center gap-3">
                <div className="relative">
                  <ShoppingCart className="h-5 w-5" />
                  {cartItems.length > 0 && (
                    <span className="absolute -top-2 -right-2 flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-[10px] font-bold text-destructive-foreground ring-2 ring-primary border-none">
                      {cartItems.reduce((acc, item) => acc + item.quantity, 0)}
                    </span>
                  )}
                </div>
                <span className="font-semibold text-lg">View Cart</span>
              </div>
              <span className="font-bold text-lg">₹{cartTotal.toFixed(2)}</span>
            </Button>
          </SheetTrigger>
          <SheetContent side="bottom" className="h-[85vh] p-0 overflow-hidden flex flex-col rounded-t-3xl sm:max-w-none">
            <div className="flex-1 overflow-y-auto w-full max-w-lg mx-auto p-4 sm:p-6 pb-24">
              <div className="w-12 h-1.5 bg-muted rounded-full mx-auto mb-6 opacity-50" />
              <Cart />
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </div>
  );
}
