import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  Lock,
  Minus,
  Plus,
  ReceiptText,
  Search,
  Share2,
  ShieldCheck,
  Store,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { api, getAuthToken } from '../lib/api';
import { ALL_ALLERGENS, ALL_CITIES, ALL_DIETS } from '../lib/images';
import type {
  CartSummary,
  DishView,
  GroupOrderRoom,
  RestaurantView,
  UserProfile,
} from '../shared/types';
import {
  buildGroupShareUrl,
  buildInviteMessage,
  buildSplitSummaryText,
  checkDishSafetyForParticipant,
  countUniqueRestaurants,
  estimateGroupFees,
  FREE_DELIVERY_THRESHOLD,
  groupItemsByParticipant,
  groupItemsByRestaurant,
  normalizeClientGroupCode,
  statusMeta,
} from './group/shared';

interface GroupOrderDrawerProps {
  open: boolean;
  initialCode?: string | null;
  initialRestaurantId?: string | null;
  user: UserProfile;
  onClose: () => void;
  onLoadedToCart: (cart: CartSummary, skipped: string[]) => void;
}

function DietMark({ vegType }: { vegType: DishView['veg_type'] }) {
  const border =
    vegType === 'veg'
      ? 'border-green-700'
      : vegType === 'egg'
      ? 'border-amber-600'
      : 'border-red-700';
  const dot =
    vegType === 'veg' ? 'bg-green-700' : vegType === 'egg' ? 'bg-amber-600' : 'bg-red-700';
  return (
    <span
      className={`w-3.5 h-3.5 rounded-[3px] border ${border} inline-flex items-center justify-center shrink-0`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
    </span>
  );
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
  const [joinCode, setJoinCode] = useState('');

  // Create room picker
  const [createCity, setCreateCity] = useState<string>(user.city);
  const [restSearch, setRestSearch] = useState('');
  const [restaurants, setRestaurants] = useState<RestaurantView[]>([]);
  const [restaurantId, setRestaurantId] = useState(initialRestaurantId ?? '');
  const [allowMultiple, setAllowMultiple] = useState(true);
  const [roomNote, setRoomNote] = useState('');

  // Active room menu & multi-restaurant switcher
  const [roomCityRestaurants, setRoomCityRestaurants] = useState<RestaurantView[]>([]);
  const [browseRestId, setBrowseRestId] = useState('');
  const [browseRestSearch, setBrowseRestSearch] = useState('');
  const [dishes, setDishes] = useState<DishView[]>([]);
  const [dishesLoading, setDishesLoading] = useState(false);
  const [dishSearch, setDishSearch] = useState('');
  const [dishFilter, setDishFilter] = useState<'safe' | 'all' | 'jain'>('safe');
  const [friendName, setFriendName] = useState(user.name);
  const [friendDiet, setFriendDiet] = useState<string>(user.diet);
  const [friendAllergens, setFriendAllergens] = useState<string[]>(user.allergens);
  const [viewMode, setViewMode] = useState<'person' | 'spot' | 'all'>('person');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'code' | 'link' | 'msg' | 'split' | null>(null);

  const refreshRooms = () => {
    api.listGroupOrders().then((r) => setRooms(r.rooms)).catch(() => undefined);
  };

  // Reset cleanly whenever drawer opens with a new code or restaurant target
  useEffect(() => {
    if (!open) return;
    setError(null);
    setConfirmDelete(false);
    setFriendName(user.name);
    setFriendDiet(user.diet);
    setFriendAllergens(user.allergens);
    setCreateCity(user.city);
    setAllowMultiple(true);
    refreshRooms();

    if (initialCode) {
      const normalized = normalizeClientGroupCode(initialCode);
      setJoinCode(normalized);
      void handleJoinByCode(normalized);
    } else if (initialRestaurantId) {
      setActiveRoom(null);
      setRestaurantId(initialRestaurantId);
    } else {
      setActiveRoom(null);
    }
  }, [open, initialCode, initialRestaurantId]);

  // Fetch searchable restaurants for creating a room
  useEffect(() => {
    if (!open || activeRoom) return;
    let cancelled = false;
    api
      .listRestaurants({ city: createCity, include_closed: false, limit: 40 })
      .then((res) => {
        if (cancelled) return;
        setRestaurants(res.restaurants);
        if (!restaurantId && res.restaurants.length > 0) {
          setRestaurantId(res.restaurants[0].id);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, activeRoom, createCity]);

  // Live room sync (SSE + 4s polling fallback) + fetch open city restaurants for switching
  useEffect(() => {
    if (!open || !activeRoom) return;
    setBrowseRestId(activeRoom.restaurant_id);
    setBrowseRestSearch('');

    api
      .listRestaurants({ city: activeRoom.city, include_closed: false, limit: 40 })
      .then((res) => setRoomCityRestaurants(res.restaurants))
      .catch(() => undefined);

    const token = getAuthToken();
    if (!token) return;
    const es = new EventSource(
      `/api/group-orders/${encodeURIComponent(activeRoom.code)}/stream?token=${encodeURIComponent(
        token
      )}`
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
      activeRoom.status !== 'CHECKED_OUT'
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

  // Load menu for whichever restaurant is currently selected in the switcher
  useEffect(() => {
    if (!open || !activeRoom) return;
    const targetRestId = browseRestId || activeRoom.restaurant_id;
    let cancelled = false;
    setDishesLoading(true);
    api
      .getMenu(targetRestId, true)
      .then((res) => {
        if (!cancelled) setDishes(res.dishes);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setDishesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeRoom?.code, browseRestId]);

  const filteredRestaurants = useMemo(() => {
    const q = restSearch.trim().toLowerCase();
    return restaurants.filter((r) => {
      if (!q) return true;
      return `${r.name} ${r.id} ${r.cuisine}`.toLowerCase().includes(q);
    });
  }, [restaurants, restSearch]);

  const filteredRoomRestaurants = useMemo(() => {
    const q = browseRestSearch.trim().toLowerCase();
    return roomCityRestaurants.filter((r) => {
      if (!q) return true;
      return `${r.name} ${r.id} ${r.cuisine}`.toLowerCase().includes(q);
    });
  }, [roomCityRestaurants, browseRestSearch]);

  const activeBrowseRest = useMemo(() => {
    if (!activeRoom) return null;
    return (
      roomCityRestaurants.find((r) => r.id === browseRestId) ?? {
        id: activeRoom.restaurant_id,
        name: activeRoom.restaurant_name,
        cuisine: activeRoom.cuisine ?? 'Indian',
      }
    );
  }, [roomCityRestaurants, browseRestId, activeRoom]);

  const filteredDishes = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    return dishes.filter((dish) => {
      const check = checkDishSafetyForParticipant(dish, friendDiet, friendAllergens);
      if (dishFilter === 'safe' && !check.safe) return false;
      if (dishFilter === 'jain' && !dish.jain_friendly) return false;
      if (q) {
        const hay = `${dish.name} ${dish.id} ${dish.allergens.join(' ')} ${dish.veg_type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [dishes, friendDiet, friendAllergens, dishFilter, dishSearch]);

  const byPerson = useMemo(
    () => groupItemsByParticipant(activeRoom?.items ?? []),
    [activeRoom?.items]
  );

  const bySpot = useMemo(
    () =>
      activeRoom
        ? groupItemsByRestaurant(activeRoom.items, activeRoom.restaurant_id, activeRoom.restaurant_name)
        : [],
    [activeRoom]
  );

  const spotCount = activeRoom
    ? countUniqueRestaurants(activeRoom.items, activeRoom.restaurant_id)
    : 0;
  const fees = estimateGroupFees(activeRoom?.subtotal ?? 0);

  if (!open) return null;

  const isHost = activeRoom ? activeRoom.host_user_id === user.id : false;
  const allowMulti = activeRoom ? activeRoom.allow_multiple_restaurants ?? true : true;

  const copyText = (key: 'code' | 'link' | 'msg' | 'split', value: string) => {
    navigator.clipboard?.writeText(value).catch(() => undefined);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleJoinByCode = async (rawCode: string) => {
    const code = normalizeClientGroupCode(rawCode);
    if (!code) {
      setError('Enter a room code (like GRP-A1B2C3) or paste an invite link.');
      return;
    }
    setError(null);
    setBusy('__join__');
    try {
      const res = await api.joinGroupOrderAsMember(code);
      setActiveRoom(res.room);
      setJoinCode(res.room.code);
      refreshRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Room not found');
    } finally {
      setBusy(null);
    }
  };

  const handleCreate = async () => {
    if (!restaurantId.trim()) {
      setError('Please pick a restaurant first.');
      return;
    }
    setError(null);
    setBusy('__create__');
    try {
      const res = await api.createGroupOrder(
        restaurantId.trim().toUpperCase(),
        roomNote.trim() || undefined,
        allowMultiple
      );
      setActiveRoom(res.room);
      setRoomNote('');
      refreshRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group order');
    } finally {
      setBusy(null);
    }
  };

  const handleAddDish = async (dish: DishView) => {
    if (!activeRoom) return;
    setError(null);
    setBusy(dish.id);
    try {
      const res = await api.addGroupOrderItem(activeRoom.code, {
        participant_name: friendName.trim() || user.name,
        dish_id: dish.id,
        quantity: 1,
        diet: friendDiet,
        allergens: friendAllergens,
      });
      setActiveRoom(res.room);
      refreshRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Blocked by guardrail');
    } finally {
      setBusy(null);
    }
  };

  const handleUpdateQty = async (itemId: string, nextQty: number) => {
    if (!activeRoom) return;
    setError(null);
    setBusy(itemId);
    try {
      const res = await api.updateGroupOrderItem(activeRoom.code, itemId, nextQty);
      setActiveRoom(res.room);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update item');
    } finally {
      setBusy(null);
    }
  };

  const handleToggleLock = async () => {
    if (!activeRoom || !isHost) return;
    const nextStatus = activeRoom.status === 'OPEN' ? 'CLOSED' : 'OPEN';
    setError(null);
    setBusy('__status__');
    try {
      const res = await api.setGroupOrderStatus(activeRoom.code, nextStatus);
      setActiveRoom(res.room);
      refreshRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update room status');
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteRoom = async () => {
    if (!activeRoom || !isHost) return;
    setError(null);
    setBusy('__delete__');
    try {
      await api.deleteGroupOrder(activeRoom.code);
      setActiveRoom(null);
      setConfirmDelete(false);
      refreshRooms();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete room');
    } finally {
      setBusy(null);
    }
  };

  const handleCheckout = async () => {
    if (!activeRoom) return;
    setError(null);
    setBusy('__checkout__');
    try {
      const res = await api.checkoutGroupOrder(activeRoom.code);
      onLoadedToCart(res.cart, res.skipped_items);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not import group items');
    } finally {
      setBusy(null);
    }
  };

  const handleShare = async () => {
    if (!activeRoom) return;
    const shareUrl = buildGroupShareUrl(activeRoom.code);
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Group Order: ${activeRoom.restaurant_name}`,
          text: buildInviteMessage(activeRoom),
          url: shareUrl,
        });
        return;
      } catch {
        // cancelled
      }
    }
    copyText('msg', buildInviteMessage(activeRoom));
  };

  const toggleAllergen = (id: string) => {
    setFriendAllergens((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    );
  };

  const shareUrl = activeRoom ? buildGroupShareUrl(activeRoom.code) : '';

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex justify-end" onClick={onClose}>
      <div
        className="w-full max-w-2xl bg-white h-full border-l border-stone-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-stone-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Users className="w-5 h-5 text-orange-700 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display font-bold text-lg text-stone-900 truncate leading-tight">
                Group Orders
              </h2>
              <p className="text-xs text-stone-500 truncate">
                Mix dishes from multiple restaurants — share a link or code with no signup needed
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close group orders"
            className="p-2 text-stone-500 hover:text-stone-900 rounded-lg hover:bg-stone-100 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-6">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          )}

          {!activeRoom ? (
            <>
              {/* Join by code or pasted URL */}
              <div className="p-4 rounded-2xl bg-orange-50/60 border border-orange-200 space-y-2.5">
                <h3 className="text-sm font-semibold text-stone-900">Join with a code or link</h3>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    placeholder="GRP-XXXXXX or paste invite URL"
                    className="flex-1 px-3 py-2 text-sm font-mono uppercase bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleJoinByCode(joinCode)}
                    disabled={busy === '__join__'}
                    className="px-4 py-2 text-sm font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {busy === '__join__' ? 'Joining...' : 'Join Room'}
                  </button>
                </div>
              </div>

              {/* Create a new shared order */}
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-stone-900">Start a new group order</h3>
                  <select
                    aria-label="Filter city"
                    value={createCity}
                    onChange={(e) => {
                      setCreateCity(e.target.value);
                      setRestaurantId('');
                    }}
                    className="px-2.5 py-1 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                  >
                    {ALL_CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-stone-50 border border-stone-200 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowMultiple}
                    onChange={(e) => setAllowMultiple(e.target.checked)}
                    className="mt-0.5 accent-orange-700"
                  />
                  <div>
                    <p className="font-medium text-stone-900">
                      Allow items from multiple restaurants in {createCity}
                    </p>
                    <p className="text-stone-500 mt-0.5">
                      Friends can switch between any open spot in {createCity} and combine everything into one group checkout.
                    </p>
                  </div>
                </label>

                <div className="relative">
                  <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={restSearch}
                    onChange={(e) => setRestSearch(e.target.value)}
                    placeholder="Pick starting restaurant (name, cuisine, or ID)..."
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                  />
                </div>

                <div className="max-h-48 overflow-y-auto divide-y divide-stone-100 border border-stone-200 rounded-xl bg-white">
                  {filteredRestaurants.map((r) => {
                    const selected = restaurantId === r.id;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setRestaurantId(r.id)}
                        className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                          selected ? 'bg-orange-50 border-l-2 border-orange-700' : 'hover:bg-stone-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-stone-900 truncate">{r.name}</p>
                          <p className="text-[11px] text-stone-500 font-mono">
                            {r.cuisine} · {r.rating.toFixed(1)}★ · {r.eta_minutes}m · {r.id}
                          </p>
                        </div>
                        {selected && (
                          <span className="text-xs font-semibold text-orange-800 shrink-0">
                            Selected
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {filteredRestaurants.length === 0 && (
                    <p className="text-xs text-stone-500 p-4 text-center">
                      No open restaurants match “{restSearch}”.
                    </p>
                  )}
                </div>

                <input
                  type="text"
                  maxLength={140}
                  value={roomNote}
                  onChange={(e) => setRoomNote(e.target.value)}
                  placeholder="Optional note for friends (e.g., Office lunch — ordering at 1:30 PM)"
                  className="w-full px-3 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                />

                <button
                  type="button"
                  onClick={handleCreate}
                  disabled={busy === '__create__' || !restaurantId}
                  className="w-full py-2.5 px-4 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {busy === '__create__'
                    ? 'Creating room...'
                    : `Create ${allowMultiple ? 'Multi-Restaurant ' : ''}Group Order`}
                </button>
              </div>

              {/* Saved Rooms (Hosted & Joined) */}
              {rooms.length > 0 && (
                <div className="pt-5 border-t border-stone-200 space-y-2.5">
                  <h3 className="text-xs font-medium text-stone-500">
                    Your rooms ({rooms.length})
                  </h3>
                  <div className="divide-y divide-stone-100 border border-stone-200 rounded-xl overflow-hidden">
                    {rooms.map((r) => {
                      const sm = statusMeta(r.status);
                      const spots = countUniqueRestaurants(r.items, r.restaurant_id);
                      return (
                        <button
                          key={r.code}
                          type="button"
                          onClick={() => {
                            setError(null);
                            setActiveRoom(r);
                          }}
                          className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-stone-50 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm font-medium text-stone-900 truncate">
                                {r.restaurant_name}
                                {spots > 1 ? ` + ${spots - 1} more` : ''}
                              </p>
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">
                                {r.host_user_id === user.id ? 'Host' : 'Joined'}
                              </span>
                            </div>
                            <p className="text-xs text-stone-500 font-mono mt-0.5">
                              {r.code} · {r.participants.length} joined · {r.total_items} items · ₹
                              {r.subtotal}
                            </p>
                          </div>
                          <span
                            className={`text-[11px] font-medium px-2 py-0.5 rounded border shrink-0 ${sm.classes}`}
                          >
                            {sm.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-5">
              {/* Top navigation + room meta */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveRoom(null);
                      setConfirmDelete(false);
                      refreshRooms();
                    }}
                    className="text-xs text-stone-500 hover:text-stone-900 cursor-pointer mb-1"
                  >
                    ← All rooms
                  </button>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-display font-bold text-xl text-stone-900 leading-tight">
                      {allowMulti
                        ? `Group Order · ${activeRoom.city}`
                        : activeRoom.restaurant_name}
                    </h3>
                    <span
                      className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                        statusMeta(activeRoom.status).classes
                      }`}
                    >
                      {statusMeta(activeRoom.status).label}
                    </span>
                    <span className="text-[11px] font-medium px-2 py-0.5 rounded border bg-stone-50 text-stone-700 border-stone-200 inline-flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-green-600" />
                      Live
                    </span>
                  </div>
                  <p className="text-xs text-stone-500 mt-0.5">
                    Host: {activeRoom.host_name} ·{' '}
                    {allowMulti
                      ? `Any open restaurant in ${activeRoom.city} (started at ${activeRoom.restaurant_name})`
                      : `${activeRoom.restaurant_name} only`}
                  </p>
                  {activeRoom.note && (
                    <p className="text-xs text-stone-700 mt-1.5 bg-stone-50 border border-stone-200 rounded-lg px-2.5 py-1.5 inline-block">
                      “{activeRoom.note}”
                    </p>
                  )}
                </div>

                {isHost && activeRoom.status !== 'CHECKED_OUT' && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleToggleLock}
                      disabled={busy === '__status__'}
                      title={activeRoom.status === 'OPEN' ? 'Lock room' : 'Reopen room'}
                      className="px-2.5 py-1.5 text-xs font-medium text-stone-700 border border-stone-300 hover:bg-stone-50 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                    >
                      {activeRoom.status === 'OPEN' ? (
                        <>
                          <Lock className="w-3.5 h-3.5" />
                          <span>Lock</span>
                        </>
                      ) : (
                        <>
                          <Unlock className="w-3.5 h-3.5" />
                          <span>Reopen</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete((v) => !v)}
                      title="Delete room"
                      className="p-1.5 text-stone-400 hover:text-red-700 border border-stone-200 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {confirmDelete && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 flex flex-wrap items-center justify-between gap-2">
                  <span>Delete room {activeRoom.code} for everyone?</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDeleteRoom}
                      disabled={busy === '__delete__'}
                      className="px-3 py-1 bg-red-700 text-white rounded-md font-medium cursor-pointer"
                    >
                      Yes, delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="text-stone-700 underline cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* PROMINENT ROOM CODE & SHARE LINK CARD */}
              <div className="p-4 rounded-2xl bg-stone-900 text-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider text-stone-400">
                      Room Code (share with friends)
                    </p>
                    <p className="font-mono text-2xl font-bold tracking-wider text-white mt-0.5 select-all">
                      {activeRoom.code}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('code', activeRoom.code)}
                    className="px-3 py-2 text-xs font-medium bg-white text-stone-900 hover:bg-stone-100 rounded-lg inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    {copiedKey === 'code' ? (
                      <Check className="w-3.5 h-3.5 text-green-700" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedKey === 'code' ? 'Code Copied' : 'Copy Code'}</span>
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    readOnly
                    value={shareUrl}
                    aria-label="Shareable invite link"
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 px-3 py-2 text-xs font-mono bg-stone-800 border border-stone-700 rounded-lg text-stone-200 truncate"
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyText('link', shareUrl)}
                      className="flex-1 sm:flex-none px-3 py-2 text-xs font-medium bg-stone-800 hover:bg-stone-700 border border-stone-700 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      {copiedKey === 'link' ? (
                        <Check className="w-3.5 h-3.5 text-green-400" />
                      ) : (
                        <Link2 className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'link' ? 'Copied' : 'Copy Link'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleShare}
                      className="flex-1 sm:flex-none px-3 py-2 text-xs font-medium bg-orange-700 hover:bg-orange-600 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      {copiedKey === 'msg' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Share2 className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'msg' ? 'Invite Copied' : 'Share Invite'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Participants Strip (click any chip to add dishes under that participant!) */}
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-stone-500">
                  Participants ({activeRoom.participants.length}) · click to add on their behalf
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {activeRoom.participants.map((p, idx) => {
                    const spent = byPerson.find(
                      (b) => b.name.toLowerCase() === p.name.toLowerCase()
                    )?.subtotal;
                    const active = friendName.trim().toLowerCase() === p.name.toLowerCase();
                    return (
                      <button
                        key={`${p.name}-${idx}`}
                        type="button"
                        onClick={() => {
                          setFriendName(p.name);
                          setFriendDiet(p.diet);
                          setFriendAllergens(p.allergens);
                        }}
                        className={`text-xs px-2.5 py-1 rounded-full border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          active
                            ? 'bg-stone-900 text-white border-stone-900'
                            : 'bg-stone-100 border-stone-200 text-stone-800 hover:border-stone-400'
                        }`}
                      >
                        <span className="font-medium">{p.name}</span>
                        {p.user_id === activeRoom.host_user_id && (
                          <span
                            className={`text-[10px] font-mono ${
                              active ? 'text-orange-300' : 'text-orange-800'
                            }`}
                          >
                            Host
                          </span>
                        )}
                        <span className={`text-[11px] ${active ? 'text-stone-300' : 'text-stone-500'}`}>
                          {p.diet}
                          {spent ? ` · ₹${spent}` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Add Dishes Panel (with Multi-Restaurant Switcher!) */}
              {activeRoom.status === 'OPEN' && (
                <div className="space-y-3 p-4 rounded-2xl bg-stone-50 border border-stone-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-stone-900">
                      Adding for <span className="text-orange-800">{friendName.trim() || user.name}</span>
                    </p>
                    <div className="flex items-center gap-1 p-0.5 bg-stone-200/70 rounded-md text-[11px]">
                      {(['safe', 'all', 'jain'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setDishFilter(f)}
                          className={`px-2 py-0.5 rounded font-medium cursor-pointer ${
                            dishFilter === f ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600'
                          }`}
                        >
                          {f === 'safe' ? 'Safe' : f === 'jain' ? 'Jain' : 'All'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Multi-restaurant switcher */}
                  {allowMulti && (
                    <div className="space-y-2 pb-2 border-b border-stone-200/80">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-stone-600">
                        <span className="font-medium inline-flex items-center gap-1">
                          <Store className="w-3.5 h-3.5 text-orange-700" />
                          <span>Restaurant: {activeBrowseRest?.name}</span>
                        </span>
                        <span className="font-mono">{roomCityRestaurants.length} open</span>
                      </div>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={browseRestSearch}
                          onChange={(e) => setBrowseRestSearch(e.target.value)}
                          placeholder={`Switch restaurant in ${activeRoom.city}...`}
                          className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                        />
                      </div>
                      <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                        {filteredRoomRestaurants.map((r) => {
                          const selected = (browseRestId || activeRoom.restaurant_id) === r.id;
                          return (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => {
                                setBrowseRestId(r.id);
                                setDishSearch('');
                              }}
                              className={`px-2.5 py-1.5 rounded-lg border text-left shrink-0 cursor-pointer transition-colors ${
                                selected
                                  ? 'bg-stone-900 text-white border-stone-900'
                                  : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                              }`}
                            >
                              <p className="text-[11px] font-medium whitespace-nowrap">{r.name}</p>
                              <p
                                className={`text-[10px] font-mono whitespace-nowrap ${
                                  selected ? 'text-stone-300' : 'text-stone-500'
                                }`}
                              >
                                {r.cuisine} · {r.rating.toFixed(1)}★
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={friendName}
                      onChange={(e) => setFriendName(e.target.value)}
                      placeholder="Participant name"
                      className="px-3 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                    />
                    <select
                      aria-label="Participant diet"
                      value={friendDiet}
                      onChange={(e) => setFriendDiet(e.target.value)}
                      className="px-2.5 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                    >
                      {ALL_DIETS.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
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
                            active
                              ? 'bg-orange-700 text-white border-orange-700'
                              : 'bg-white text-stone-600 border-stone-300'
                          }`}
                        >
                          No {a.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={dishSearch}
                      onChange={(e) => setDishSearch(e.target.value)}
                      placeholder={`Search dishes at ${activeBrowseRest?.name ?? 'restaurant'}...`}
                      className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                    />
                  </div>

                  <div className="max-h-56 overflow-y-auto divide-y divide-stone-100 border border-stone-200 rounded-xl bg-white">
                    {dishesLoading ? (
                      <p className="p-4 text-xs text-stone-500 text-center">Loading menu...</p>
                    ) : filteredDishes.length === 0 ? (
                      <p className="p-4 text-xs text-stone-500 text-center">
                        No dishes match your current filter.
                      </p>
                    ) : (
                      filteredDishes.map((dish) => {
                        const check = checkDishSafetyForParticipant(
                          dish,
                          friendDiet,
                          friendAllergens
                        );
                        return (
                          <div
                            key={dish.id}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <DietMark vegType={dish.veg_type} />
                                <p
                                  className={`font-medium truncate ${
                                    check.safe ? 'text-stone-900' : 'text-stone-400'
                                  }`}
                                >
                                  {dish.name}
                                </p>
                              </div>
                              <p className="text-[11px] text-stone-500 mt-0.5 font-mono">
                                ₹{dish.price} · Spice {dish.spice_level}/5
                                {dish.jain_friendly ? ' · Jain' : ''}
                                {dish.allergens.length > 0
                                  ? ` · ${dish.allergens.join(', ').replace(/_/g, ' ')}`
                                  : ''}
                              </p>
                              {!check.safe && (
                                <p className="text-[11px] text-amber-800">{check.reason}</p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleAddDish(dish)}
                              disabled={busy === dish.id || !check.safe}
                              className={`px-2.5 py-1.5 text-[11px] font-medium rounded-lg shrink-0 inline-flex items-center gap-1 cursor-pointer disabled:opacity-45 ${
                                check.safe
                                  ? 'bg-stone-900 text-white hover:bg-stone-800'
                                  : 'bg-stone-100 text-stone-500 border border-stone-200'
                              }`}
                            >
                              <Plus className="w-3 h-3" />
                              <span>{check.safe ? (busy === dish.id ? '...' : 'Add') : 'Blocked'}</span>
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* Shared Bag + Split Bill */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-stone-900">
                    Bag · {activeRoom.total_items} item{activeRoom.total_items === 1 ? '' : 's'}
                    {spotCount > 0 ? ` · ${spotCount} spot${spotCount === 1 ? '' : 's'}` : ''}
                  </span>
                  <div className="flex items-center gap-1 p-0.5 bg-stone-100 rounded-md text-[11px]">
                    {(
                      [
                        { k: 'person', l: 'By person' },
                        { k: 'spot', l: 'By spot' },
                        { k: 'all', l: 'All items' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.k}
                        type="button"
                        onClick={() => setViewMode(t.k)}
                        className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                          viewMode === t.k
                            ? 'bg-white text-stone-900 shadow-xs font-medium'
                            : 'text-stone-600'
                        }`}
                      >
                        {t.l}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Free delivery tracker */}
                {activeRoom.subtotal > 0 && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span
                        className={
                          fees.freeDeliveryRemaining === 0
                            ? 'text-green-800 font-medium'
                            : 'text-stone-600'
                        }
                      >
                        {fees.freeDeliveryRemaining === 0
                          ? 'Free delivery unlocked!'
                          : `Add ₹${fees.freeDeliveryRemaining} more for free delivery`}
                      </span>
                      <span className="font-mono text-stone-500 tabular-nums">
                        ₹{activeRoom.subtotal}/₹{FREE_DELIVERY_THRESHOLD}
                      </span>
                    </div>
                    <div className="h-1.5 bg-stone-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          fees.freeDeliveryRemaining === 0 ? 'bg-green-700' : 'bg-orange-600'
                        }`}
                        style={{ width: `${fees.freeDeliveryPct}%` }}
                      />
                    </div>
                  </div>
                )}

                {activeRoom.items.length === 0 ? (
                  <p className="text-xs text-stone-500 py-6 text-center border border-dashed border-stone-200 rounded-xl">
                    No dishes added yet. Share code <strong className="font-mono">{activeRoom.code}</strong> or pick a dish from any open restaurant above.
                  </p>
                ) : viewMode === 'person' ? (
                  <div className="space-y-2.5">
                    {byPerson.map((person) => (
                      <div
                        key={person.name}
                        className="rounded-xl border border-stone-200 overflow-hidden"
                      >
                        <div className="px-4 py-2 bg-stone-50 border-b border-stone-200 flex items-center justify-between text-xs">
                          <span className="font-semibold text-stone-900">
                            {person.name} ({person.count} item{person.count === 1 ? '' : 's'})
                          </span>
                          <span className="font-mono font-semibold text-stone-900 tabular-nums">
                            ₹{person.subtotal}
                          </span>
                        </div>
                        <div className="divide-y divide-stone-100">
                          {person.items.map((item) => {
                            const canEdit =
                              activeRoom.status === 'OPEN' &&
                              (isHost || item.added_by_user_id === user.id);
                            const spotName = item.restaurant_name ?? activeRoom.restaurant_name;
                            return (
                              <div
                                key={item.id}
                                className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-medium text-stone-900 truncate">
                                    {item.dish_name}
                                  </p>
                                  <p className="text-[11px] text-stone-500 truncate">
                                    {spotName} · ₹{item.unit_price} each · {item.veg_type}
                                    {item.jain_friendly ? ' · jain' : ''}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  {canEdit ? (
                                    <div className="flex items-center border border-stone-200 rounded-md overflow-hidden bg-white">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleUpdateQty(item.id, item.quantity - 1)
                                        }
                                        disabled={busy === item.id}
                                        className="w-6 h-6 flex items-center justify-center hover:bg-stone-100 cursor-pointer"
                                      >
                                        <Minus className="w-3 h-3" />
                                      </button>
                                      <span className="w-6 text-center font-mono text-[11px] tabular-nums">
                                        {item.quantity}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleUpdateQty(item.id, item.quantity + 1)
                                        }
                                        disabled={busy === item.id}
                                        className="w-6 h-6 flex items-center justify-center hover:bg-stone-100 cursor-pointer"
                                      >
                                        <Plus className="w-3 h-3" />
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="font-mono text-stone-500">{item.quantity}×</span>
                                  )}
                                  <span className="font-mono text-stone-900 tabular-nums w-12 text-right">
                                    ₹{item.line_total}
                                  </span>
                                  {canEdit && (
                                    <button
                                      type="button"
                                      onClick={() => void handleUpdateQty(item.id, 0)}
                                      disabled={busy === item.id}
                                      aria-label="Remove item"
                                      className="text-stone-400 hover:text-red-700 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : viewMode === 'spot' ? (
                  <div className="space-y-2.5">
                    {bySpot.map((spot) => (
                      <div
                        key={spot.restaurant_id}
                        className="rounded-xl border border-stone-200 overflow-hidden"
                      >
                        <div className="px-4 py-2 bg-stone-50 border-b border-stone-200 flex items-center justify-between text-xs">
                          <span className="font-semibold text-stone-900 inline-flex items-center gap-1.5 truncate">
                            <Store className="w-3.5 h-3.5 text-orange-700 shrink-0" />
                            <span className="truncate">
                              {spot.restaurant_name} ({spot.count})
                            </span>
                          </span>
                          <span className="font-mono font-semibold text-stone-900 tabular-nums shrink-0">
                            ₹{spot.subtotal}
                          </span>
                        </div>
                        <div className="divide-y divide-stone-100">
                          {spot.items.map((item) => {
                            const canEdit =
                              activeRoom.status === 'OPEN' &&
                              (isHost || item.added_by_user_id === user.id);
                            return (
                              <div
                                key={item.id}
                                className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-medium text-stone-900 truncate">
                                    {item.quantity}× {item.dish_name}
                                  </p>
                                  <p className="text-[11px] text-stone-500">
                                    for {item.participant_name} · ₹{item.unit_price} each
                                  </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="font-mono text-stone-900 tabular-nums">
                                    ₹{item.line_total}
                                  </span>
                                  {canEdit && (
                                    <button
                                      type="button"
                                      onClick={() => void handleUpdateQty(item.id, 0)}
                                      disabled={busy === item.id}
                                      aria-label="Remove item"
                                      className="text-stone-400 hover:text-red-700 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="divide-y divide-stone-100 border border-stone-200 rounded-xl overflow-hidden">
                    {activeRoom.items.map((item) => {
                      const canEdit =
                        activeRoom.status === 'OPEN' &&
                        (isHost || item.added_by_user_id === user.id);
                      const spotName = item.restaurant_name ?? activeRoom.restaurant_name;
                      return (
                        <div
                          key={item.id}
                          className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-stone-900 break-words leading-snug">
                              {item.quantity}× {item.dish_name}
                            </p>
                            <p className="text-stone-500">
                              {spotName} · Added by {item.participant_name} · {item.veg_type}
                              {item.jain_friendly ? ' · jain' : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-mono tabular-nums text-stone-800">
                              ₹{item.line_total}
                            </span>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => void handleUpdateQty(item.id, 0)}
                                aria-label="Remove item"
                                className="text-stone-400 hover:text-red-700 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {activeRoom.items.length > 0 && (
                  <div className="space-y-2">
                    <div className="p-3.5 rounded-xl bg-stone-50 border border-stone-200 space-y-1.5 text-xs">
                      <div className="flex justify-between text-stone-600">
                        <span>
                          Subtotal ({spotCount} spot{spotCount === 1 ? '' : 's'})
                        </span>
                        <span className="font-mono tabular-nums">₹{activeRoom.subtotal}</span>
                      </div>
                      <div className="flex justify-between text-stone-600">
                        <span>Delivery fee</span>
                        <span className="font-mono tabular-nums">
                          {fees.deliveryFee === 0 ? 'Free' : `₹${fees.deliveryFee}`}
                        </span>
                      </div>
                      <div className="flex justify-between text-stone-600">
                        <span>GST (5%)</span>
                        <span className="font-mono tabular-nums">₹{fees.taxes}</span>
                      </div>
                      <div className="pt-1.5 border-t border-stone-200 flex justify-between text-sm font-semibold text-stone-900">
                        <span>Estimated Total</span>
                        <span className="font-mono tabular-nums">₹{fees.total}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => copyText('split', buildSplitSummaryText(activeRoom))}
                      className="w-full py-2 text-xs font-medium text-stone-800 bg-white hover:bg-stone-50 border border-stone-300 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {copiedKey === 'split' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-green-700" />
                          <span>Bill split summary copied!</span>
                        </>
                      ) : (
                        <>
                          <ReceiptText className="w-3.5 h-3.5" />
                          <span>Copy Bill Split Summary</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>

              {/* Host Checkout CTA */}
              {isHost && activeRoom.status !== 'CHECKED_OUT' && activeRoom.items.length > 0 && (
                <div className="pt-1 space-y-2">
                  <div className="flex items-start gap-2 text-xs text-stone-600">
                    <ShieldCheck className="w-4 h-4 text-green-700 shrink-0 mt-0.5" />
                    <span>
                      Importing combines all {spotCount} restaurant{spotCount === 1 ? '' : 's'}, merges duplicate dishes, re-checks host diet &amp; allergen rules, and sends you to Preview → Confirm checkout.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleCheckout}
                    disabled={busy === '__checkout__'}
                    className="w-full py-3 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-xl cursor-pointer disabled:opacity-50"
                  >
                    {busy === '__checkout__'
                      ? 'Loading into cart...'
                      : `Load ${activeRoom.total_items} Items (${spotCount} spot${spotCount === 1 ? '' : 's'}) into Host Cart · ₹${fees.total}`}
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
