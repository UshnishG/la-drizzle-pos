import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { usePosBootstrap } from '@/hooks/usePosBootstrap';
import { TableGrid } from '@/components/staff/TableGrid';
import { MenuGrid } from '@/components/staff/MenuGrid';
import { Cart } from '@/components/staff/Cart';
import { OrderReadyNotification } from '@/components/OrderReadyNotification';
import { ConnectionStatusBadge, LaDrizzleMark } from '@/components/LaDrizzleBrand';
import { useCartStore } from '@/stores/cartStore';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { toast } from 'sonner';
import { formatINR } from '@/lib/posApi';
import { flushOfflineQueue, getOfflineQueue } from '@/lib/offlineQueue';
import {
  BellRing,
  Check,
  Grid3X3,
  LayoutDashboard,
  LogOut,
  Receipt,
  RefreshCw,
  ShoppingCart,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export default function Staff() {
  const { isAdmin, terminalSession, signOut } = useAuth();
  const { data, isLoading, isFetching, error, refresh, invokeAction } = usePosBootstrap();
  const [soundOn, setSoundOn] = useState(true);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [requestsOpen, setRequestsOpen] = useState(false);

  const itemCount = useCartStore((s) => s.getItemCount());
  const subtotal = useCartStore((s) => s.getSubtotal());

  const pendingRequests = (data?.table_requests || []).filter((r) => r.status === 'pending');

  async function handleAcknowledge(notificationId: string) {
    try {
      await invokeAction('staff/notification/ack', { notification_id: notificationId }, {
        name: 'pos_acknowledge_ready_notification',
        params: { p_notification_id: notificationId },
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to dismiss');
    }
  }

  async function handleServeTicket(ticketId: string) {
    try {
      await invokeAction('staff/ticket/serve', { ticket_id: ticketId }, {
        name: 'pos_mark_ticket_served',
        params: { p_ticket_id: ticketId, p_staff_id: null },
      });
      toast.success('Ticket marked served');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to mark served');
    }
  }

  async function handleGuestRequest(requestId: string, action: 'accept' | 'reject' | 'complete') {
    try {
      await invokeAction('staff/table/request/handle', { request_id: requestId, action }, {
        name: 'pos_handle_table_request',
        params: { p_request_id: requestId, p_action: action, p_staff_id: null, p_session_id: null },
      });
      toast.success(
        action === 'accept'
          ? 'Request accepted & routed to Kitchen/Bar'
          : action === 'reject'
          ? 'Request rejected'
          : 'Request completed'
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to process request');
    }
  }

  async function handleFlushQueue() {
    const res = await flushOfflineQueue();
    if (res.succeeded > 0) toast.success(`Synced ${res.succeeded} queued order(s)`);
    if (res.failed > 0) toast.error(`${res.failed} queued action(s) still failed`);
    refresh();
  }

  const queuedCount = getOfflineQueue().length;

  return (
    <div className="flex h-screen flex-col bg-background overflow-hidden">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b bg-card px-3 py-2.5 sm:px-5 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <LaDrizzleMark />
          <div className="hidden sm:flex items-center gap-1.5 rounded-full border bg-secondary/60 px-2.5 py-1 text-xs font-semibold">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
            {terminalSession?.staff_code || 'ADMIN'}
            {terminalSession?.staff_name && (
              <span className="text-muted-foreground font-normal">· {terminalSession.staff_name}</span>
            )}
          </div>
        </div>

        <nav className="flex items-center gap-1.5 sm:gap-2">
          <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 text-xs">
            <Link to="/floor">
              <Grid3X3 className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Floor</span>
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 text-xs">
            <Link to="/billing">
              <Receipt className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Billing</span>
            </Link>
          </Button>
          {isAdmin && (
            <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 text-xs border-primary/30 text-primary">
              <Link to="/admin">
                <LayoutDashboard className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Admin</span>
              </Link>
            </Button>
          )}
          <Button
            size="sm"
            variant={pendingRequests.length > 0 ? 'default' : 'outline'}
            className={cn('h-8 gap-1.5 text-xs relative', pendingRequests.length > 0 && 'bg-amber-600 hover:bg-amber-700')}
            onClick={() => setRequestsOpen(true)}
          >
            <BellRing className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">QR</span>
            {pendingRequests.length > 0 && (
              <span className="font-mono-num rounded-full bg-white text-amber-800 px-1.5 text-[10px] font-bold">
                {pendingRequests.length}
              </span>
            )}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            onClick={() => setSoundOn((s) => !s)}
            title={soundOn ? 'Mute ready chime' : 'Enable ready chime'}
          >
            {soundOn ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 text-muted-foreground" />}
          </Button>
          <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => refresh()} title="Sync now">
            <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} />
          </Button>
          <div className="hidden xl:block">
            <ConnectionStatusBadge />
          </div>
          <Button size="sm" variant="ghost" className="h-8 gap-1 text-xs text-destructive hover:text-destructive" onClick={signOut}>
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Exit</span>
          </Button>
        </nav>
      </header>

      {/* Ready Alerts */}
      <OrderReadyNotification
        notifications={data?.ready_notifications || []}
        soundEnabled={soundOn}
        onAcknowledge={handleAcknowledge}
        onServeTicket={handleServeTicket}
      />

      {queuedCount > 0 && (
        <div className="flex items-center justify-between bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900">
          <span>{queuedCount} offline order(s) waiting to sync.</span>
          <Button size="sm" variant="outline" className="h-7 bg-white text-xs" onClick={handleFlushQueue}>
            Retry Sync
          </Button>
        </div>
      )}

      {error && (
        <div className="bg-destructive/10 border-b border-destructive/20 px-4 py-2 text-xs text-destructive">
          Could not load POS data: {error instanceof Error ? error.message : 'Unknown error'}
        </div>
      )}

      {/* Main Split View */}
      <div className="flex flex-1 min-h-0 overflow-hidden p-3 sm:p-4 gap-4">
        <div className="flex flex-1 flex-col min-h-0 min-w-0 gap-3 overflow-hidden">
          {isLoading ? (
            <div className="pos-surface flex-1 flex items-center justify-center text-sm text-muted-foreground">
              Loading floor, menu &amp; active orders…
            </div>
          ) : (
            <>
              <TableGrid
                tables={data?.tables || []}
                sections={data?.sections || []}
                activeOrders={data?.active_orders || []}
              />
              <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-1 pb-24 lg:pb-2">
                <MenuGrid items={data?.menu_items || []} />
              </div>
            </>
          )}
        </div>

        {/* Desktop Cart */}
        <aside className="hidden lg:block w-[360px] xl:w-[390px] shrink-0 h-full min-h-0">
          <Cart
            tables={data?.tables || []}
            activeOrders={data?.active_orders || []}
            taxProfiles={data?.tax_profiles || []}
            taxRates={data?.tax_rates || []}
            settings={data?.settings || null}
            submitOrder={(payload) =>
              invokeAction('staff/order/submit', payload, {
                name: 'pos_submit_order',
                params: {
                  p_table_id: payload.table_id,
                  p_items: payload.items,
                  p_order_type: payload.order_type,
                  p_source: payload.source,
                  p_session_id: null,
                  p_staff_id: null,
                  p_idempotency_key: payload.idempotency_key,
                  p_discount_type: 'none',
                  p_discount_value: 0,
                  p_notes: payload.notes,
                  p_customer_id: null,
                  p_customer_name: payload.customer_name,
                  p_customer_phone: payload.customer_phone,
                  p_delivery_address: payload.delivery_address,
                  p_is_tab: false,
                  p_hold: payload.hold,
                },
              })
            }
          />
        </aside>
      </div>

      {/* Mobile Floating Cart Bar */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 border-t bg-card/95 p-3 backdrop-blur-md shadow-[0_-8px_24px_rgba(0,0,0,0.08)] z-40">
        <Sheet open={mobileCartOpen} onOpenChange={setMobileCartOpen}>
          <SheetTrigger asChild>
            <Button className="w-full h-12 rounded-xl justify-between px-4 font-semibold">
              <span className="flex items-center gap-2.5">
                <ShoppingCart className="h-4 w-4" />
                <span>Order Cart</span>
                {itemCount > 0 && (
                  <span className="rounded-full bg-white/20 px-2 py-0.5 font-mono-num text-xs">
                    {itemCount}
                  </span>
                )}
              </span>
              <span className="font-mono-num">{formatINR(subtotal)}</span>
            </Button>
          </SheetTrigger>
          <SheetContent side="bottom" className="h-[88vh] p-3 flex flex-col rounded-t-2xl">
            <SheetHeader className="sr-only">
              <SheetTitle>Order Cart</SheetTitle>
            </SheetHeader>
            <div className="flex-1 min-h-0">
              <Cart
                tables={data?.tables || []}
                activeOrders={data?.active_orders || []}
                taxProfiles={data?.tax_profiles || []}
                taxRates={data?.tax_rates || []}
                settings={data?.settings || null}
                onSuccess={() => setMobileCartOpen(false)}
                submitOrder={(payload) =>
                  invokeAction('staff/order/submit', payload, {
                    name: 'pos_submit_order',
                    params: {
                      p_table_id: payload.table_id,
                      p_items: payload.items,
                      p_order_type: payload.order_type,
                      p_source: payload.source,
                      p_session_id: null,
                      p_staff_id: null,
                      p_idempotency_key: payload.idempotency_key,
                      p_discount_type: 'none',
                      p_discount_value: 0,
                      p_notes: payload.notes,
                      p_customer_id: null,
                      p_customer_name: payload.customer_name,
                      p_customer_phone: payload.customer_phone,
                      p_delivery_address: payload.delivery_address,
                      p_is_tab: false,
                      p_hold: payload.hold,
                    },
                  })
                }
              />
            </div>
          </SheetContent>
        </Sheet>
      </div>

      {/* Guest QR Requests Sheet */}
      <Sheet open={requestsOpen} onOpenChange={setRequestsOpen}>
        <SheetContent side="right" className="w-full sm:max-w-md flex flex-col">
          <SheetHeader>
            <SheetTitle className="font-display">Guest QR Requests</SheetTitle>
          </SheetHeader>
          <div className="mt-4 flex-1 space-y-3 overflow-y-auto custom-scrollbar">
            {(data?.table_requests || []).length === 0 ? (
              <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
                No active guest QR requests.
              </div>
            ) : (
              (data?.table_requests || []).map((req) => (
                <div key={req.id} className="rounded-xl border bg-card p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm">
                      {req.tables?.label || `Table ${req.tables?.number}`}
                    </span>
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                      {req.request_type.replace('_', ' ')}
                    </span>
                  </div>

                  {req.request_type === 'order' && (req.payload?.items || []).length > 0 && (
                    <ul className="space-y-1 text-xs border-t pt-2">
                      {(req.payload.items || []).map((it, i) => (
                        <li key={i} className="flex justify-between">
                          <span>{it.quantity}× {it.name}</span>
                          {it.special_instructions && (
                            <span className="text-muted-foreground italic truncate max-w-[140px]">
                              {it.special_instructions}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {req.payload?.age_confirmed && (
                    <div className="text-[11px] font-medium text-amber-800">
                      Guest confirmed legal drinking age
                    </div>
                  )}
                  {req.payload?.note && (
                    <div className="text-xs text-muted-foreground">Note: {req.payload.note}</div>
                  )}

                  <div className="flex gap-2 pt-1">
                    {req.status === 'pending' ? (
                      <>
                        <Button
                          size="sm"
                          className="flex-1 h-8 gap-1 text-xs"
                          onClick={() => handleGuestRequest(req.id, 'accept')}
                        >
                          <Check className="h-3.5 w-3.5" /> Accept
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1 text-xs text-destructive"
                          onClick={() => handleGuestRequest(req.id, 'reject')}
                        >
                          <X className="h-3.5 w-3.5" /> Reject
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full h-8 text-xs"
                        onClick={() => handleGuestRequest(req.id, 'complete')}
                      >
                        Mark Complete
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
