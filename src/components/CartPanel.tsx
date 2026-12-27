import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  MessageSquare,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Store,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../lib/api';
import type { CartItem, CartSummary, OrderPreview, OrderRecord, UserProfile } from '../shared/types';

interface CartPanelProps {
  user: UserProfile;
  cart: CartSummary;
  activePreview: OrderPreview | null;
  onCartChange: (cart: CartSummary) => void;
  onPreviewChange: (preview: OrderPreview | null) => void;
  onOrderPlaced: (order: OrderRecord, nextCart: CartSummary) => void;
  onOpenGroupOrder: () => void;
  onAskGenie?: (prompt: string) => void;
}

const FREE_DELIVERY_MIN = 499;

function formatRemaining(expiresAt: string, nowMs: number): string {
  const diff = Math.max(0, Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000));
  const mins = Math.floor(diff / 60);
  const secs = diff % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function spiceLabel(level: number): string {
  if (level <= 0) return 'No spice';
  if (level === 1) return 'Mild';
  if (level === 2) return 'Medium';
  if (level === 3) return 'Warm';
  if (level === 4) return 'Spicy';
  return 'Fiery';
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
      title={vegType}
      className={`w-3.5 h-3.5 rounded-[3px] border ${borderColor} inline-flex items-center justify-center shrink-0`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
    </span>
  );
}

interface RestaurantCartGroup {
  restaurant_id: string;
  restaurant_name: string;
  items: CartItem[];
  subtotal: number;
  item_count: number;
  max_prep_minutes: number;
}

export function CartPanel({
  user,
  cart,
  activePreview,
  onCartChange,
  onPreviewChange,
  onOrderPlaced,
  onOpenGroupOrder,
  onAskGenie,
}: CartPanelProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [highValueAck, setHighValueAck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successOrderId, setSuccessOrderId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!activePreview) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activePreview?.confirmation_id]);

  const restaurantGroups = useMemo<RestaurantCartGroup[]>(() => {
    const map = new Map<string, RestaurantCartGroup>();
    for (const item of cart.items) {
      let group = map.get(item.restaurant_id);
      if (!group) {
        group = {
          restaurant_id: item.restaurant_id,
          restaurant_name: item.restaurant_name,
          items: [],
          subtotal: 0,
          item_count: 0,
          max_prep_minutes: 0,
        };
        map.set(item.restaurant_id, group);
      }
      group.items.push(item);
      group.subtotal += item.line_total;
      group.item_count += item.quantity;
      if (item.prep_minutes > group.max_prep_minutes) {
        group.max_prep_minutes = item.prep_minutes;
      }
    }
    return Array.from(map.values());
  }, [cart.items]);

  const handleQty = async (dishId: string, nextQty: number) => {
    setError(null);
    setBusyId(dishId);
    try {
      const updated = await api.updateCartItem(dishId, nextQty);
      onCartChange(updated);
      onPreviewChange(null);
      setHighValueAck(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update cart');
    } finally {
      setBusyId(null);
    }
  };

  const handleClear = async () => {
    setError(null);
    setBusyId('__clear__');
    try {
      const updated = await api.clearCart();
      onCartChange(updated);
      onPreviewChange(null);
      setHighValueAck(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear cart');
    } finally {
      setBusyId(null);
    }
  };

  const handlePreview = async () => {
    setError(null);
    setSuccessOrderId(null);
    setBusyId('__preview__');
    try {
      const preview = await api.previewOrder();
      onPreviewChange(preview);
      setHighValueAck(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Preview blocked by guardrail');
    } finally {
      setBusyId(null);
    }
  };

  const handlePlaceOrder = async () => {
    if (!activePreview) return;
    setError(null);
    setBusyId('__place__');
    try {
      const res = await api.placeOrder(
        activePreview.confirmation_id,
        activePreview.requires_high_value_confirmation ? highValueAck : false
      );
      setSuccessOrderId(res.order.id);
      onPreviewChange(null);
      setHighValueAck(false);
      onOrderPlaced(res.order, res.cart);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Order could not be placed');
    } finally {
      setBusyId(null);
    }
  };

  const budgetPct = Math.min(100, user.budget > 0 ? Math.round((cart.total / user.budget) * 100) : 0);
  const freeDelRemaining = Math.max(0, FREE_DELIVERY_MIN - cart.subtotal);
  const freeDelPct = Math.min(100, Math.round((cart.subtotal / FREE_DELIVERY_MIN) * 100));
  const previewRemaining = activePreview ? formatRemaining(activePreview.expires_at, nowMs) : null;
  const previewExpired = activePreview ? new Date(activePreview.expires_at).getTime() <= nowMs : false;

  return (
    <aside className="bg-white border border-stone-200 rounded-xl flex flex-col lg:h-full overflow-hidden">
      <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-stone-200 flex items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <ShoppingBag className="w-4 h-4 text-stone-700 shrink-0" />
          <h2 className="font-display font-semibold text-base text-stone-900 truncate">Live Cart</h2>
          {cart.item_count > 0 && (
            <span className="font-mono text-xs text-stone-500 tabular-nums shrink-0">
              · {cart.item_count} item{cart.item_count === 1 ? '' : 's'}
              {restaurantGroups.length > 1 ? ` · ${restaurantGroups.length} spots` : ''}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenGroupOrder}
            className="text-xs font-medium text-orange-800 hover:text-orange-900 transition-colors cursor-pointer flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Users className="w-3.5 h-3.5" />
            <span>Group</span>
          </button>
          {cart.items.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              disabled={busyId === '__clear__'}
              className="text-xs text-stone-500 hover:text-red-700 transition-colors cursor-pointer flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Active guardrails strip */}
      <div className="px-4 sm:px-5 py-2.5 bg-stone-50 border-b border-stone-200 text-xs text-stone-600 flex items-center gap-1.5 flex-wrap">
        <ShieldCheck className="w-3.5 h-3.5 text-green-700 shrink-0" />
        <span className="font-medium text-stone-800 capitalize">{user.diet}</span>
        <span aria-hidden="true">·</span>
        <span>
          {user.allergens.length > 0 ? `No ${user.allergens.join(', ')}` : 'No allergen blocks'}
        </span>
        <span aria-hidden="true">·</span>
        <span className="font-mono tabular-nums">₹{user.budget} cap</span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
        {successOrderId && (
          <div className="p-3 rounded-lg bg-green-50 border border-green-200 text-xs text-green-900 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-green-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium">Order {successOrderId} placed.</p>
              <p className="text-green-800 mt-0.5">Live delivery status updates are streaming into Orders &amp; chat.</p>
            </div>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {cart.items.length === 0 ? (
          <div className="py-14 text-center space-y-3">
            <p className="text-sm font-medium text-stone-800">Your cart is empty</p>
            <p className="text-xs text-stone-500 max-w-[280px] mx-auto leading-relaxed">
              Add dishes from one or multiple restaurants — each restaurant group and dish detail will appear here.
            </p>
            <p className="text-xs text-stone-400 font-mono tabular-nums">
              Free delivery on orders ₹{FREE_DELIVERY_MIN}+
            </p>
          </div>
        ) : (
          <>
            {/* Top cart overview */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-stone-500">
                  {restaurantGroups.length === 1
                    ? 'Ordering from 1 restaurant'
                    : `Combined order from ${restaurantGroups.length} restaurants`}
                </p>
                {cart.eta_minutes !== null && (
                  <p className="text-xs text-stone-700 mt-0.5 font-mono tabular-nums inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-stone-400" />
                    <span>Est. delivery {cart.eta_minutes} min</span>
                  </p>
                )}
              </div>
              {onAskGenie && (
                <button
                  type="button"
                  onClick={() =>
                    onAskGenie(
                      `Review my cart (${restaurantGroups
                        .map((g) => g.restaurant_name)
                        .join(', ')}) and suggest a complementary item`
                    )
                  }
                  className="text-xs font-medium text-orange-800 hover:text-orange-900 flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Ask Genie</span>
                </button>
              )}
            </div>

            {/* Free delivery tracker */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className={freeDelRemaining === 0 ? 'text-green-800 font-medium' : 'text-stone-600'}>
                  {freeDelRemaining === 0
                    ? 'Free delivery unlocked'
                    : `Add ₹${freeDelRemaining} more for free delivery`}
                </span>
                <span className="font-mono text-stone-500 tabular-nums">
                  ₹{cart.subtotal}/₹{FREE_DELIVERY_MIN}
                </span>
              </div>
              <div className="h-1.5 bg-stone-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${freeDelRemaining === 0 ? 'bg-green-700' : 'bg-stone-400'}`}
                  style={{ width: `${freeDelPct}%` }}
                />
              </div>
            </div>

            {/* Grouped Restaurant Cards */}
            <div className="space-y-3.5">
              {restaurantGroups.map((group) => (
                <div
                  key={group.restaurant_id}
                  className="rounded-xl border border-stone-200 bg-stone-50/50 overflow-hidden"
                >
                  {/* Restaurant header */}
                  <div className="px-3.5 sm:px-4 py-3 bg-stone-100/80 border-b border-stone-200 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <Store className="w-4 h-4 text-orange-700 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-stone-900 truncate leading-tight">
                          {group.restaurant_name}
                        </p>
                        <p className="text-[11px] text-stone-500 font-mono tabular-nums break-words">
                          {group.restaurant_id} · {group.item_count} item{group.item_count === 1 ? '' : 's'} · ~{group.max_prep_minutes}m prep
                        </p>
                      </div>
                    </div>
                    <span className="font-mono text-sm font-semibold text-stone-900 tabular-nums shrink-0">
                      ₹{group.subtotal}
                    </span>
                  </div>

                  {/* Detailed item rows inside this restaurant */}
                  <div className="divide-y divide-stone-200/70 bg-white">
                    {group.items.map((item) => (
                      <div key={item.dish_id} className="px-3.5 sm:px-4 py-3.5">
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-3">
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="flex items-start gap-2">
                              <span className="mt-1 shrink-0">
                                <DietMark vegType={item.veg_type} />
                              </span>
                              <p className="text-sm font-medium text-stone-900 leading-snug break-words">
                                {item.dish_name}
                              </p>
                            </div>
                            <p className="text-xs text-stone-500 font-mono tabular-nums leading-relaxed break-words">
                              ₹{item.unit_price} each · {item.veg_type}
                              {item.jain_friendly ? ' · Jain' : ''} · {spiceLabel(item.spice_level)} ({item.spice_level}/5) · {item.prep_minutes}m prep
                            </p>
                            <p className={`text-[11px] leading-relaxed break-words ${item.allergens.length > 0 ? 'text-stone-500' : 'text-green-800'}`}>
                              {item.allergens.length > 0
                                ? `Allergens: ${item.allergens.join(', ').replace(/_/g, ' ')}`
                                : 'Allergen-free'} · <span className="font-mono text-stone-400">{item.dish_id}</span>
                            </p>
                          </div>

                          <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-start gap-2 pt-2 sm:pt-0 border-t border-stone-100 sm:border-t-0 shrink-0">
                            <span className="text-sm font-mono font-semibold text-stone-900 tabular-nums">
                              ₹{item.line_total}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <div className="flex items-center border border-stone-200 rounded-md overflow-hidden bg-white">
                                <button
                                  type="button"
                                  onClick={() => handleQty(item.dish_id, item.quantity - 1)}
                                  disabled={busyId === item.dish_id}
                                  aria-label={`Decrease quantity of ${item.dish_name}`}
                                  className="w-7 h-7 flex items-center justify-center text-stone-600 hover:bg-stone-100 cursor-pointer"
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="w-7 text-center text-xs font-mono font-medium tabular-nums">
                                  {item.quantity}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleQty(item.dish_id, item.quantity + 1)}
                                  disabled={busyId === item.dish_id}
                                  aria-label={`Increase quantity of ${item.dish_name}`}
                                  className="w-7 h-7 flex items-center justify-center text-stone-600 hover:bg-stone-100 cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleQty(item.dish_id, 0)}
                                disabled={busyId === item.dish_id}
                                aria-label={`Remove ${item.dish_name}`}
                                title="Remove item"
                                className="p-1.5 text-stone-400 hover:text-red-700 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Budget utilization bar */}
            <div className="pt-2 border-t border-stone-100 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className={cart.exceeds_user_budget ? 'text-amber-800 font-medium' : 'text-stone-600'}>
                  {cart.above_high_value_threshold
                    ? 'Above ₹2,000 double-confirm limit'
                    : cart.exceeds_user_budget
                    ? `₹${cart.total - cart.user_budget} over budget`
                    : 'Within your budget'}
                </span>
                <span className="font-mono text-stone-500 tabular-nums">
                  ₹{cart.total} / ₹{cart.user_budget}
                </span>
              </div>
              <div className="h-1.5 bg-stone-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    cart.above_high_value_threshold
                      ? 'bg-red-600'
                      : cart.exceeds_user_budget
                      ? 'bg-amber-600'
                      : 'bg-orange-700'
                  }`}
                  style={{ width: `${budgetPct}%` }}
                />
              </div>
            </div>

            {/* Locked Delivery Address */}
            <div className="pt-3 border-t border-stone-100 flex items-start gap-2 text-xs text-stone-600">
              <MapPin className="w-3.5 h-3.5 text-stone-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-stone-500">Locked profile address</p>
                <p className="text-stone-800 leading-snug">{cart.delivery_address}</p>
              </div>
            </div>

            {cart.above_high_value_threshold && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>Above ₹2,000 high-value threshold. A second explicit confirmation is required before ordering.</span>
              </div>
            )}
          </>
        )}
      </div>

      {cart.items.length > 0 && (
        <div className="px-4 sm:px-5 py-4 border-t border-stone-200 bg-stone-50 space-y-3">
          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-stone-600">
              <span>Subtotal ({restaurantGroups.length} spot{restaurantGroups.length === 1 ? '' : 's'})</span>
              <span className="font-mono tabular-nums">₹{cart.subtotal}</span>
            </div>
            <div className="flex justify-between text-stone-600">
              <span>Delivery fee</span>
              <span className="font-mono tabular-nums">{cart.delivery_fee === 0 ? 'Free' : `₹${cart.delivery_fee}`}</span>
            </div>
            <div className="flex justify-between text-stone-600">
              <span>Taxes (5% GST)</span>
              <span className="font-mono tabular-nums">₹{cart.taxes}</span>
            </div>
            <div className="pt-2 border-t border-stone-200 flex justify-between text-sm font-semibold text-stone-900">
              <span>Total</span>
              <span className="font-mono tabular-nums">₹{cart.total}</span>
            </div>
          </div>

          {!activePreview ? (
            <button
              type="button"
              onClick={handlePreview}
              disabled={busyId === '__preview__'}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              {busyId === '__preview__' ? 'Validating...' : 'Preview Order'}
            </button>
          ) : (
            <div className="space-y-2.5">
              <div className="p-2.5 rounded-lg bg-white border border-stone-200 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-stone-500">Confirmation ID</span>
                  <span className={`font-mono tabular-nums ${previewExpired ? 'text-red-700 font-medium' : 'text-stone-500'}`}>
                    {previewExpired ? 'Expired' : `${previewRemaining} left`}
                  </span>
                </div>
                <p className="font-mono font-semibold text-stone-900 tabular-nums">{activePreview.confirmation_id}</p>
                {activePreview.guardrail_summary.length > 0 && (
                  <p className="text-[11px] text-green-800 pt-1">
                    {activePreview.guardrail_summary.join(' · ')}
                  </p>
                )}
              </div>

              {activePreview.requires_high_value_confirmation && (
                <label className="flex items-start gap-2 text-xs text-stone-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={highValueAck}
                    onChange={(e) => setHighValueAck(e.target.checked)}
                    className="mt-0.5 accent-orange-700"
                  />
                  <span>I explicitly confirm placing this high-value order above ₹2,000.</span>
                </label>
              )}

              {previewExpired ? (
                <button
                  type="button"
                  onClick={handlePreview}
                  disabled={busyId === '__preview__'}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg transition-colors cursor-pointer"
                >
                  Refresh Preview
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePlaceOrder}
                  disabled={
                    busyId === '__place__' ||
                    (activePreview.requires_high_value_confirmation && !highValueAck)
                  }
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  {busyId === '__place__' ? 'Placing order...' : `Confirm & Place · ₹${activePreview.cart.total}`}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
