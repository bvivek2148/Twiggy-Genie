import { useEffect, useState } from 'react';
import { Check, Copy, Plus, ShieldCheck, Trash2, Users, X } from 'lucide-react';
import { api, getAuthToken } from '../lib/api';
import { ALL_ALLERGENS, ALL_DIETS } from '../lib/images';
import type { CartSummary, DishView, GroupOrderRoom, UserProfile } from '../shared/types';

interface GroupOrderDrawerProps {
  open: boolean;
  initialCode?: string | null;
  initialRestaurantId?: string | null;
  user: UserProfile;
  onClose: () => void;
  onLoadedToCart: (cart: CartSummary, skipped: string[]) => void;
}

export function GroupOrderDrawer({
  open,
  initialCode,
  initialRestaurantId,
  user,
  onClose,
  onLoadedToCart,
}: GroupOrderDrawerProps) {
  const [rooms, setRooms] = useState<GroupOrderRoom[]>([]);
  const [activeRoom, setActiveRoom] = useState<GroupOrderRoom | null>(null);
  const [joinCode, setJoinCode] = useState(initialCode ?? '');
  const [restaurantId, setRestaurantId] = useState(initialRestaurantId ?? 'R001');
  const [dishes, setDishes] = useState<DishView[]>([]);
  const [friendName, setFriendName] = useState(user.name);
  const [friendDiet, setFriendDiet] = useState<string>(user.diet);
  const [friendAllergens, setFriendAllergens] = useState<string[]>(user.allergens);
  const [selectedDishId, setSelectedDishId] = useState('');
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    api.listGroupOrders().then((r) => setRooms(r.rooms)).catch(() => undefined);
    if (initialRestaurantId) setRestaurantId(initialRestaurantId);
    if (initialCode) {
      setJoinCode(initialCode);
      loadRoom(initialCode);
    }
  }, [open, initialCode, initialRestaurantId]);

  useEffect(() => {
    if (!open || !activeRoom) return;
    api
      .getMenu(activeRoom.restaurant_id, true)
      .then((res) => {
        setDishes(res.dishes);
        const firstSafe = res.dishes.find((d) => d.safe_for_user);
        setSelectedDishId(firstSafe?.id ?? res.dishes[0]?.id ?? '');
      })
      .catch(() => undefined);

    const token = getAuthToken();
    if (!token) return;
    const es = new EventSource(
      `/api/group-orders/${encodeURIComponent(activeRoom.code)}/stream?token=${encodeURIComponent(token)}`
    );
    const handler = (ev: MessageEvent) => {
      try {
        const updated = JSON.parse(ev.data) as GroupOrderRoom;
        setActiveRoom(updated);
      } catch {
        // ignore
      }
    };
    es.addEventListener('group_update', handler as EventListener);
    const pollId =
      activeRoom.status === 'OPEN'
        ? window.setInterval(() => {
            api
              .getGroupOrder(activeRoom.code)
              .then((res) => setActiveRoom(res.room))
              .catch(() => undefined);
          }, 4000)
        : null;
    return () => {
      es.removeEventListener('group_update', handler as EventListener);
      es.close();
      if (pollId !== null) window.clearInterval(pollId);
    };
  }, [open, activeRoom?.code, activeRoom?.status]);

  if (!open) return null;

  const loadRoom = async (code: string) => {
    if (!code.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.getGroupOrder(code.trim().toUpperCase());
      setActiveRoom(res.room);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Room not found');
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.createGroupOrder(restaurantId.trim().toUpperCase());
      setActiveRoom(res.room);
      setRooms((prev) => [res.room, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group order');
    } finally {
      setBusy(false);
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRoom || !selectedDishId) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.addGroupOrderItem(activeRoom.code, {
        participant_name: friendName.trim() || user.name,
        dish_id: selectedDishId,
        quantity: qty,
        diet: friendDiet,
        allergens: friendAllergens,
      });
      setActiveRoom(res.room);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Blocked by guardrail');
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (itemId: string) => {
    if (!activeRoom) return;
    setError(null);
    try {
      const res = await api.removeGroupOrderItem(activeRoom.code, itemId);
      setActiveRoom(res.room);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove item');
    }
  };

  const handleCheckout = async () => {
    if (!activeRoom) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.checkoutGroupOrder(activeRoom.code);
      onLoadedToCart(res.cart, res.skipped_items);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not import group items');
    } finally {
      setBusy(false);
    }
  };

  const copyInvite = () => {
    if (!activeRoom) return;
    const shareUrl = `${window.location.origin}/?group=${activeRoom.code}`;
    navigator.clipboard?.writeText(shareUrl).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const toggleAllergen = (id: string) => {
    setFriendAllergens((prev) => (prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]));
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex justify-end" onClick={onClose}>
      <div
        className="w-full max-w-xl bg-white h-full border-l border-stone-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-6 py-4 border-b border-stone-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <Users className="w-5 h-5 text-orange-700 shrink-0" />
            <h2 className="font-display font-bold text-lg text-stone-900 truncate">Group Order Room</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close group orders"
            className="p-2 text-stone-500 hover:text-stone-900 rounded-lg hover:bg-stone-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-6">
          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          )}

          {!activeRoom ? (
            <>
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-stone-900">Start a new shared order</h3>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    value={restaurantId}
                    onChange={(e) => setRestaurantId(e.target.value)}
                    placeholder="Restaurant ID (e.g. R001)"
                    className="flex-1 px-3 py-2 text-sm font-mono bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleCreate}
                    disabled={busy}
                    className="px-4 py-2 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    Create Room
                  </button>
                </div>
                <p className="text-xs text-stone-500">
                  Friends join using your shareable link and each item is validated against their dietary and allergen rules.
                </p>
              </div>

              <div className="pt-5 border-t border-stone-200 space-y-3">
                <h3 className="text-sm font-semibold text-stone-900">Join with a code</h3>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    placeholder="GRP-XXXXXX"
                    className="flex-1 px-3 py-2 text-sm font-mono uppercase bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => loadRoom(joinCode)}
                    disabled={busy}
                    className="px-4 py-2 text-sm font-medium text-stone-900 bg-stone-100 hover:bg-stone-200 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    Join Room
                  </button>
                </div>
              </div>

              {rooms.length > 0 && (
                <div className="pt-5 border-t border-stone-200 space-y-2">
                  <h3 className="text-xs font-medium text-stone-500">Your rooms</h3>
                  <div className="divide-y divide-stone-100 border border-stone-200 rounded-lg overflow-hidden">
                    {rooms.map((r) => (
                      <button
                        key={r.code}
                        type="button"
                        onClick={() => setActiveRoom(r)}
                        className="w-full px-4 py-3 text-left flex items-center justify-between hover:bg-stone-50 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-stone-900 truncate">{r.restaurant_name}</p>
                          <p className="text-xs text-stone-500 font-mono">
                            {r.code} · {r.total_items} items · ₹{r.subtotal}
                          </p>
                        </div>
                        <span className="text-xs text-stone-600">{r.status}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-stone-200">
                <div>
                  <button
                    type="button"
                    onClick={() => setActiveRoom(null)}
                    className="text-xs text-stone-500 hover:text-stone-900 cursor-pointer mb-1"
                  >
                    ← All rooms
                  </button>
                  <h3 className="font-display font-bold text-lg text-stone-900">{activeRoom.restaurant_name}</h3>
                  <p className="text-xs text-stone-500 font-mono">
                    {activeRoom.code} · {activeRoom.participants.length} participant(s) · {activeRoom.status}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={copyInvite}
                  className="px-3 py-1.5 text-xs font-medium text-stone-700 border border-stone-300 hover:bg-stone-50 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-green-700" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied Link' : 'Share Link'}</span>
                </button>
              </div>

              {activeRoom.status === 'OPEN' && (
                <form onSubmit={handleAddItem} className="space-y-3 p-4 rounded-xl bg-stone-50 border border-stone-200">
                  <p className="text-xs font-medium text-stone-800">Add a dish as a participant</p>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={friendName}
                      onChange={(e) => setFriendName(e.target.value)}
                      placeholder="Your name"
                      className="px-3 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                    />
                    <select
                      value={friendDiet}
                      onChange={(e) => setFriendDiet(e.target.value)}
                      className="px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                    >
                      {ALL_DIETS.map((d) => (
                        <option key={d.id} value={d.id}>{d.label}</option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {ALL_ALLERGENS.map((a) => {
                      const active = friendAllergens.includes(a.id);
                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => toggleAllergen(a.id)}
                          className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer ${
                            active ? 'bg-orange-700 text-white border-orange-700' : 'bg-white text-stone-600 border-stone-300'
                          }`}
                        >
                          No {a.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                    <select
                      value={selectedDishId}
                      onChange={(e) => setSelectedDishId(e.target.value)}
                      className="w-full sm:flex-1 sm:min-w-0 px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                    >
                      {dishes.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} — ₹{d.price} ({d.veg_type}{d.jain_friendly ? ', jain' : ''})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={qty}
                      onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))}
                      className="w-16 px-2 py-2 text-xs font-mono bg-white border border-stone-300 rounded-lg text-center"
                    />
                    <button
                      type="submit"
                      disabled={busy || !selectedDishId}
                      className="flex-1 sm:flex-none px-3 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-stone-500">
                  <span>Items in room ({activeRoom.total_items})</span>
                  <span className="font-mono font-semibold text-stone-900 tabular-nums">
                    Subtotal ₹{activeRoom.subtotal}
                  </span>
                </div>

                {activeRoom.items.length === 0 ? (
                  <p className="text-xs text-stone-500 py-6 text-center border border-dashed border-stone-200 rounded-lg">
                    No dishes added yet. Share the link above or add an item to get started.
                  </p>
                ) : (
                  <div className="divide-y divide-stone-100 border border-stone-200 rounded-lg overflow-hidden">
                    {activeRoom.items.map((item) => (
                      <div key={item.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <p className="font-medium text-stone-900 break-words leading-snug">
                            {item.quantity}x {item.dish_name}
                          </p>
                          <p className="text-stone-500">
                            Added by {item.participant_name} · {item.veg_type}
                            {item.jain_friendly ? ' · jain' : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono tabular-nums text-stone-800">₹{item.line_total}</span>
                          {activeRoom.status === 'OPEN' &&
                            (activeRoom.host_user_id === user.id || item.added_by_user_id === user.id) && (
                            <button
                              type="button"
                              onClick={() => handleRemove(item.id)}
                              aria-label="Remove item"
                              className="text-stone-400 hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {activeRoom.status === 'OPEN' && activeRoom.host_user_id === user.id && activeRoom.items.length > 0 && (
                <div className="pt-3 space-y-2">
                  <div className="flex items-start gap-2 text-xs text-stone-600">
                    <ShieldCheck className="w-4 h-4 text-green-700 shrink-0 mt-0.5" />
                    <span>
                      Importing re-validates every dish against your host safety rules and sends you to the standard preview → confirm checkout.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCheckout}
                    disabled={busy}
                    className="w-full py-2.5 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    Load into Host Cart · ₹{activeRoom.subtotal}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
