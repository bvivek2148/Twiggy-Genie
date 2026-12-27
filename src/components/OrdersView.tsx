import { useEffect, useMemo, useState } from 'react';
import {
  Bike,
  Check,
  CheckCircle2,
  ChefHat,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  MapPin,
  MessageSquare,
  PackageCheck,
  ReceiptText,
  RotateCcw,
  Search,
  ShoppingBag,
  Store,
  ThumbsUp,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import type { CartItem, CartSummary, OrderRecord, OrderStatus } from '../shared/types';

interface OrdersViewProps {
  orders: OrderRecord[];
  onOrderUpdated: (order: OrderRecord) => void;
  onReordered: (cart: CartSummary, skipped: string[]) => void;
  onAskGenie: (prompt: string) => void;
}

const STAGES: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

const STAGE_META: Record<
  OrderStatus,
  { label: string; headline: string; helper: string; short: string }
> = {
  PLACED: {
    label: 'Order placed',
    headline: 'Waiting for restaurant confirmation',
    helper: 'We sent your order to the kitchen. It usually gets confirmed within a minute.',
    short: 'Placed',
  },
  ACCEPTED: {
    label: 'Confirmed',
    headline: 'Restaurant accepted your order',
    helper: 'The kitchen has received your dishes and is getting ready to start cooking.',
    short: 'Confirmed',
  },
  PREPARING: {
    label: 'Preparing',
    headline: 'Your food is being freshly prepared',
    helper: 'Everything is cooking now and will be packed securely once ready.',
    short: 'Preparing',
  },
  OUT_FOR_DELIVERY: {
    label: 'On the way',
    headline: 'Your order is on the way to you',
    helper: 'A delivery partner has picked up your meal and is heading to your address.',
    short: 'On the way',
  },
  DELIVERED: {
    label: 'Delivered',
    headline: 'Delivered — enjoy your meal',
    helper: 'This order arrived at your delivery address.',
    short: 'Delivered',
  },
  CANCELLED: {
    label: 'Cancelled',
    headline: 'This order was cancelled',
    helper: 'No further updates will be sent for this order.',
    short: 'Cancelled',
  },
};

function StageIcon({ status, className = 'w-4 h-4' }: { status: OrderStatus; className?: string }) {
  if (status === 'PLACED') return <ShoppingBag className={className} />;
  if (status === 'ACCEPTED') return <ThumbsUp className={className} />;
  if (status === 'PREPARING') return <ChefHat className={className} />;
  if (status === 'OUT_FOR_DELIVERY') return <Bike className={className} />;
  if (status === 'DELIVERED') return <PackageCheck className={className} />;
  return <XCircle className={className} />;
}

function DietMark({ vegType }: { vegType: CartItem['veg_type'] }) {
  const borderColor =
    vegType === 'veg'
      ? 'border-green-700'
      : vegType === 'egg'
      ? 'border-amber-600'
      : 'border-red-700';
  const dotColor =
    vegType === 'veg'
      ? 'bg-green-700'
      : vegType === 'egg'
      ? 'bg-amber-600'
      : 'bg-red-700';
  return (
    <span
      title={vegType === 'veg' ? 'Vegetarian' : vegType === 'egg' ? 'Contains egg' : 'Non-vegetarian'}
      className={`w-3.5 h-3.5 rounded-[3px] border ${borderColor} inline-flex items-center justify-center shrink-0`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
    </span>
  );
}

type StatusFilter = 'all' | 'active' | 'delivered' | 'cancelled';

function formatElapsed(iso: string, nowMs: number): string {
  const mins = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m ago`;
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatArrivalMinutes(order: OrderRecord, nowMs: number): string {
  const etaMs = new Date(order.placed_at).getTime() + order.eta_minutes * 60000;
  const minsLeft = Math.max(1, Math.ceil((etaMs - nowMs) / 60000));
  const clock = new Date(etaMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (order.status === 'OUT_FOR_DELIVERY') return `Arriving in ~${Math.min(minsLeft, 12)} min (${clock})`;
  return `Est. ${clock} (${order.eta_minutes} min)`;
}

function groupItemsByRestaurant(items: CartItem[]): Array<{ restaurant_name: string; items: CartItem[] }> {
  const map = new Map<string, { restaurant_name: string; items: CartItem[] }>();
  for (const item of items) {
    const key = item.restaurant_id || item.restaurant_name;
    let group = map.get(key);
    if (!group) {
      group = { restaurant_name: item.restaurant_name, items: [] };
      map.set(key, group);
    }
    group.items.push(item);
  }
  return Array.from(map.values());
}

export function OrdersView({ orders, onOrderUpdated, onReordered, onAskGenie }: OrdersViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [expandedOrders, setExpandedOrders] = useState<Record<string, boolean>>({});
  const [expandedTimelines, setExpandedTimelines] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const stats = useMemo(() => {
    let active = 0;
    let delivered = 0;
    let cancelled = 0;
    let totalSpent = 0;
    for (const o of orders) {
      if (o.status === 'DELIVERED') {
        delivered += 1;
        totalSpent += o.total;
      } else if (o.status === 'CANCELLED') {
        cancelled += 1;
      } else {
        active += 1;
        totalSpent += o.total;
      }
    }
    return { active, delivered, cancelled, totalSpent };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = query.trim().toLowerCase();
    return orders.filter((o) => {
      const isActive = o.status !== 'DELIVERED' && o.status !== 'CANCELLED';
      if (filter === 'active' && !isActive) return false;
      if (filter === 'delivered' && o.status !== 'DELIVERED') return false;
      if (filter === 'cancelled' && o.status !== 'CANCELLED') return false;
      if (q) {
        const hay = `${o.id} ${o.restaurant_name} ${o.items.map((i) => i.dish_name).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orders, filter, query]);

  const activeList = useMemo(
    () => filteredOrders.filter((o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED'),
    [filteredOrders]
  );
  const pastList = useMemo(
    () => filteredOrders.filter((o) => o.status === 'DELIVERED' || o.status === 'CANCELLED'),
    [filteredOrders]
  );

  const handleAdvance = async (orderId: string) => {
    setBusyId(orderId);
    setError(null);
    try {
      const res = await api.advanceOrder(orderId);
      onOrderUpdated(res.order);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update order status');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (orderId: string) => {
    setBusyId(orderId);
    setError(null);
    try {
      const res = await api.cancelOrder(orderId, 'Cancelled by customer');
      onOrderUpdated(res.order);
      setConfirmCancelId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel order');
    } finally {
      setBusyId(null);
    }
  };

  const handleReorder = async (orderId: string) => {
    setBusyId(orderId);
    setError(null);
    try {
      const res = await api.reorderOrder(orderId);
      onReordered(res.cart, res.skipped);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add those dishes to your cart');
    } finally {
      setBusyId(null);
    }
  };

  const renderOrderCard = (order: OrderRecord, isActiveSection: boolean) => {
    const meta = STAGE_META[order.status];
    const currentIdx = STAGES.indexOf(order.status);
    const isActive = order.status !== 'DELIVERED' && order.status !== 'CANCELLED';
    const isExpanded = isActiveSection || Boolean(expandedOrders[order.id]);
    const showAllTimeline = Boolean(expandedTimelines[order.id]);
    const visibleTimeline = showAllTimeline ? order.timeline : order.timeline.slice(-3);
    const groupedItems = groupItemsByRestaurant(order.items);
    const totalItems = order.items.reduce((sum, i) => sum + i.quantity, 0);

    return (
      <article
        key={order.id}
        className={`perf-card bg-white border rounded-2xl overflow-hidden ${
          isActive ? 'border-orange-200' : 'border-stone-200'
        }`}
      >
        {/* Plain-language Status Header for Active Orders */}
        {isActive && (
          <div className="px-4 sm:px-6 py-3.5 sm:py-4 bg-orange-50/70 border-b border-orange-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-orange-700 text-white flex items-center justify-center shrink-0">
                <StageIcon status={order.status} className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="font-display font-bold text-base text-stone-900 leading-snug">
                  {meta.headline}
                </p>
                <p className="text-xs text-stone-600 mt-0.5">{meta.helper}</p>
              </div>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <p className="text-xs font-medium text-orange-800 inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5" />
                <span>{formatArrivalMinutes(order, nowMs)}</span>
              </p>
              <p className="text-[11px] text-stone-500 mt-0.5">Live updates on</p>
            </div>
          </div>
        )}

        <div className="p-4 sm:p-6 space-y-5">
          {/* Restaurant, ID, Price, Actions */}
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display font-bold text-lg text-stone-900 leading-tight">
                  {order.restaurant_name}
                </h2>
                {!isActive && (
                  <span
                    className={`text-xs font-medium ${
                      order.status === 'DELIVERED' ? 'text-green-800' : 'text-red-700'
                    }`}
                  >
                    · {meta.label}
                  </span>
                )}
              </div>
              <p className="text-xs text-stone-500 flex items-center gap-1.5 flex-wrap">
                <span className="font-mono tabular-nums">
                  {totalItems} item{totalItems === 1 ? '' : 's'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{formatElapsed(order.placed_at, nowMs)}</span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(order.id).catch(() => undefined);
                    setCopiedId(order.id);
                    window.setTimeout(() => setCopiedId(null), 1500);
                  }}
                  className="inline-flex items-center gap-1 font-mono text-stone-600 hover:text-stone-900 cursor-pointer"
                  title="Copy order number"
                >
                  <span>Order #{order.id}</span>
                  {copiedId === order.id ? (
                    <Check className="w-3 h-3 text-green-700" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                </button>
              </p>
              {!isExpanded && (
                <p className="text-xs text-stone-600 pt-1 truncate">
                  {order.items.map((i) => `${i.quantity}× ${i.dish_name}`).join(', ')}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span className="font-mono text-xl font-semibold text-stone-900 tabular-nums mr-2">
                ₹{order.total}
              </span>
              <button
                type="button"
                onClick={() => handleReorder(order.id)}
                disabled={busyId === order.id}
                className="px-3.5 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Order again</span>
              </button>
              <button
                type="button"
                onClick={() => onAskGenie(`What is the status of my order ${order.id} from ${order.restaurant_name}?`)}
                className="px-3 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 hover:bg-stone-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Help</span>
              </button>
              {!isActiveSection && (
                <button
                  type="button"
                  onClick={() =>
                    setExpandedOrders((prev) => ({ ...prev, [order.id]: !prev[order.id] }))
                  }
                  className="px-3 py-2 text-xs font-medium text-stone-700 border border-stone-200 hover:bg-stone-50 rounded-lg inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <ReceiptText className="w-3.5 h-3.5" />
                  <span>{isExpanded ? 'Hide receipt' : 'View receipt'}</span>
                </button>
              )}
            </div>
          </div>

          {/* 5-Step Friendly Delivery Progress Journey */}
          {order.status === 'CANCELLED' ? (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 flex items-start gap-2.5">
              <XCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">Order cancelled</p>
                <p className="text-red-800 mt-0.5">
                  {order.cancel_reason || 'This order was cancelled.'}
                </p>
              </div>
            </div>
          ) : isExpanded ? (
            <div className="space-y-3">
              <div className="overflow-x-auto no-scrollbar -mx-1 px-1">
                <div className="grid grid-cols-5 gap-2 min-w-[380px]">
                  {STAGES.map((stage, idx) => {
                    const completed = currentIdx > idx;
                    const current = currentIdx === idx;
                    const done = completed || current;
                    return (
                      <div key={stage} className="space-y-2">
                        <div
                          className={`h-2 rounded-full ${
                            current && isActive
                              ? 'bg-orange-700'
                              : done
                              ? 'bg-green-700'
                              : 'bg-stone-200'
                          }`}
                        />
                        <div className="flex items-center gap-1 min-w-0">
                          <span
                            className={`text-xs font-medium whitespace-nowrap ${
                              current && isActive
                                ? 'text-orange-800'
                                : done
                                ? 'text-stone-900'
                                : 'text-stone-400'
                            }`}
                          >
                            {STAGE_META[stage].short}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {isActive && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <button
                    type="button"
                    onClick={() => handleAdvance(order.id)}
                    disabled={busyId === order.id}
                    className="text-stone-500 hover:text-stone-900 underline decoration-stone-300 cursor-pointer disabled:opacity-50"
                  >
                    Simulate next delivery update
                  </button>

                  {confirmCancelId === order.id ? (
                    <div className="flex items-center gap-2 bg-red-50 border border-red-200 px-3 py-1.5 rounded-lg">
                      <span className="text-red-900 font-medium">Cancel this order?</span>
                      <button
                        type="button"
                        onClick={() => handleCancel(order.id)}
                        disabled={busyId === order.id}
                        className="px-2 py-0.5 bg-red-700 text-white rounded font-medium cursor-pointer"
                      >
                        Yes, cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmCancelId(null)}
                        className="text-stone-700 hover:text-stone-900 cursor-pointer"
                      >
                        Keep order
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmCancelId(order.id)}
                      disabled={busyId === order.id}
                      className="text-red-700 hover:text-red-900 font-medium cursor-pointer"
                    >
                      Cancel order
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : null}

          {/* Full Details & Receipt */}
          {isExpanded && (
            <>
              <div className="pt-4 border-t border-stone-100 grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
                {/* Items grouped by restaurant */}
                <div className="lg:col-span-6 space-y-3">
                  <p className="font-medium text-stone-500">What you ordered</p>
                  <div className="space-y-3">
                    {groupedItems.map((grp) => (
                      <div key={grp.restaurant_name} className="space-y-1.5">
                        {groupedItems.length > 1 && (
                          <p className="font-medium text-stone-900 inline-flex items-center gap-1.5">
                            <Store className="w-3.5 h-3.5 text-orange-700" />
                            <span>{grp.restaurant_name}</span>
                          </p>
                        )}
                        {grp.items.map((item) => (
                          <div
                            key={item.dish_id}
                            className="flex items-center justify-between gap-3 py-1"
                          >
                            <div className="flex items-start gap-2 min-w-0">
                              <span className="mt-0.5 shrink-0">
                                <DietMark vegType={item.veg_type} />
                              </span>
                              <span className="text-stone-900 min-w-0 break-words leading-snug">
                                <span className="font-mono font-medium tabular-nums">
                                  {item.quantity}×
                                </span>{' '}
                                {item.dish_name}
                              </span>
                            </div>
                            <span className="font-mono text-stone-700 tabular-nums shrink-0">
                              ₹{item.line_total}
                            </span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Bill Breakdown */}
                <div className="lg:col-span-3 space-y-2">
                  <p className="font-medium text-stone-500">Payment summary</p>
                  <div className="space-y-1.5 font-mono tabular-nums text-stone-700">
                    <div className="flex justify-between">
                      <span className="font-sans text-stone-600">Item total</span>
                      <span>₹{order.subtotal}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-stone-600">Delivery fee</span>
                      <span className={order.delivery_fee === 0 ? 'text-green-800 font-sans font-medium' : ''}>
                        {order.delivery_fee === 0 ? 'Free' : `₹${order.delivery_fee}`}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-stone-600">Taxes &amp; GST</span>
                      <span>₹{order.taxes}</span>
                    </div>
                    <div className="pt-1.5 border-t border-stone-200 flex justify-between text-stone-900 font-semibold">
                      <span className="font-sans">Total</span>
                      <span>₹{order.total}</span>
                    </div>
                  </div>
                </div>

                {/* Delivery Address */}
                <div className="lg:col-span-3 space-y-2">
                  <p className="font-medium text-stone-500 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Delivered to</span>
                  </p>
                  <p className="text-stone-800 leading-relaxed">{order.delivery_address}</p>
                  <p className="text-[11px] text-stone-400 font-mono">
                    Ref: {order.confirmation_id}
                  </p>
                </div>
              </div>

              {/* Activity Timeline */}
              <div className="pt-4 border-t border-stone-100 space-y-2">
                <div className="flex items-center justify-between text-xs text-stone-500">
                  <span className="font-medium">Order updates</span>
                  {order.timeline.length > 3 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTimelines((prev) => ({ ...prev, [order.id]: !showAllTimeline }))
                      }
                      className="inline-flex items-center gap-1 text-stone-700 hover:text-stone-900 cursor-pointer"
                    >
                      {showAllTimeline ? (
                        <>
                          <span>Show less</span>
                          <ChevronUp className="w-3.5 h-3.5" />
                        </>
                      ) : (
                        <>
                          <span>See all {order.timeline.length} updates</span>
                          <ChevronDown className="w-3.5 h-3.5" />
                        </>
                      )}
                    </button>
                  )}
                </div>
                <div className="space-y-1.5">
                  {visibleTimeline.map((entry, idx) => (
                    <div
                      key={`${entry.status}-${idx}`}
                      className="flex flex-wrap items-baseline sm:items-center gap-x-2 gap-y-0.5 text-xs text-stone-600"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-green-700 shrink-0 self-center" />
                      <span className="font-mono text-stone-400 tabular-nums shrink-0">
                        {new Date(entry.at).toLocaleTimeString([], {
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </span>
                      <span className="font-medium text-stone-800 shrink-0">
                        {STAGE_META[entry.status]?.label ?? entry.status}
                      </span>
                      <span className="text-stone-500 min-w-0 break-words">{entry.note}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="pb-5 border-b border-stone-200 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-stone-900 tracking-tight">
            Your Orders
          </h1>
          <p className="text-sm text-stone-600 mt-1">
            Track live deliveries from kitchen to doorstep, view receipts, or reorder favourites in one click.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onAskGenie('Find me a great meal under my budget right now')}
          className="px-4 py-2 text-xs font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap self-start sm:self-auto"
        >
          Order with Genie
        </button>
      </div>

      {/* Friendly Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 bg-white border border-stone-200 rounded-xl p-4 sm:p-5">
        <div>
          <p className="text-xs text-stone-500">On the way now</p>
          <p className="font-mono text-2xl font-semibold text-orange-700 tabular-nums mt-0.5">
            {stats.active}
          </p>
        </div>
        <div>
          <p className="text-xs text-stone-500">Delivered</p>
          <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
            {stats.delivered}
          </p>
        </div>
        <div>
          <p className="text-xs text-stone-500">Cancelled</p>
          <p className="font-mono text-2xl font-semibold text-stone-500 tabular-nums mt-0.5">
            {stats.cancelled}
          </p>
        </div>
        <div>
          <p className="text-xs text-stone-500">Total spent</p>
          <p className="font-mono text-2xl font-semibold text-stone-900 tabular-nums mt-0.5">
            ₹{stats.totalSpent}
          </p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      {orders.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-1 p-1 bg-stone-100 rounded-lg w-full sm:w-fit">
            {(
              [
                { k: 'all', l: `All (${orders.length})` },
                { k: 'active', l: `Active (${stats.active})` },
                { k: 'delivered', l: `Delivered (${stats.delivered})` },
                { k: 'cancelled', l: `Cancelled (${stats.cancelled})` },
              ] as const
            ).map((t) => (
              <button
                key={t.k}
                type="button"
                onClick={() => setFilter(t.k)}
                className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap text-center cursor-pointer ${
                  filter === t.k
                    ? 'bg-white text-stone-900 shadow-sm'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {t.l}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search restaurant, dish, or order #"
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
            />
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
          {error}
        </div>
      )}

      {orders.length === 0 ? (
        <div className="py-16 bg-white border border-stone-200 rounded-2xl text-center space-y-3">
          <ShoppingBag className="w-9 h-9 text-stone-300 mx-auto" />
          <p className="text-base font-display font-semibold text-stone-900">
            No orders yet
          </p>
          <p className="text-xs text-stone-500 max-w-sm mx-auto leading-relaxed">
            Once you place an order through Genie or Restaurants, you can follow every step from kitchen to doorstep right here.
          </p>
          <button
            type="button"
            onClick={() => onAskGenie('Suggest a safe, highly rated meal under my budget')}
            className="px-4 py-2 text-xs font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg cursor-pointer"
          >
            Start your first order
          </button>
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="py-12 bg-white border border-stone-200 rounded-2xl text-center space-y-2">
          <p className="text-sm font-medium text-stone-800">No orders match this search</p>
          <button
            type="button"
            onClick={() => {
              setFilter('all');
              setQuery('');
            }}
            className="text-xs font-medium text-orange-700 hover:underline cursor-pointer"
          >
            Show all orders
          </button>
        </div>
      ) : (
        <div className="space-y-8">
          {activeList.length > 0 && (
            <section className="space-y-4">
              <h2 className="font-display font-semibold text-base text-stone-900">
                Active right now ({activeList.length})
              </h2>
              <div className="space-y-4">
                {activeList.map((order) => renderOrderCard(order, true))}
              </div>
            </section>
          )}

          {pastList.length > 0 && (
            <section className="space-y-4">
              <h2 className="font-display font-semibold text-base text-stone-900">
                Past orders ({pastList.length})
              </h2>
              <div className="space-y-3">
                {pastList.map((order) => renderOrderCard(order, false))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
