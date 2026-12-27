import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Link2,
  Loader2,
  Lock,
  Minus,
  Plus,
  ReceiptText,
  Search,
  Share2,
  ShieldCheck,
  Store,
  Trash2,
  Users,
} from 'lucide-react';
import { api } from '../lib/api';
import { ALL_ALLERGENS, ALL_DIETS } from '../lib/images';
import type {
  DishView,
  GroupOrderInvitePreview,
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

interface GroupOrderGuestPageProps {
  initialCode?: string;
  onExit: () => void;
  onGoSignIn: () => void;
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

export function GroupOrderGuestPage({
  initialCode = '',
  onExit,
  onGoSignIn,
}: GroupOrderGuestPageProps) {
  const [codeInput, setCodeInput] = useState(initialCode);
  const [inviteInfo, setInviteInfo] = useState<GroupOrderInvitePreview | null>(null);
  const [infoLoading, setInfoLoading] = useState(false);

  const [guestName, setGuestName] = useState('');
  const [guestDiet, setGuestDiet] = useState('veg');
  const [guestAllergens, setGuestAllergens] = useState<string[]>([]);

  const [guestToken, setGuestToken] = useState<string | null>(null);
  const [guestUser, setGuestUser] = useState<UserProfile | null>(null);
  const [activeRoom, setActiveRoom] = useState<GroupOrderRoom | null>(null);

  const [cityRestaurants, setCityRestaurants] = useState<RestaurantView[]>([]);
  const [browseRestId, setBrowseRestId] = useState<string>('');
  const [browseRestSearch, setBrowseRestSearch] = useState('');
  const [dishes, setDishes] = useState<DishView[]>([]);
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuQuery, setMenuQuery] = useState('');
  const [menuFilter, setMenuFilter] = useState<'safe' | 'all' | 'jain'>('safe');
  const [bagView, setBagView] = useState<'person' | 'spot'>('person');

  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'code' | 'link' | 'msg' | 'split' | null>(null);

  const fetchInvite = async (rawCode: string) => {
    const code = normalizeClientGroupCode(rawCode);
    if (!code) {
      setError('Enter a room code (e.g. GRP-A1B2C3) or paste an invite link.');
      return;
    }
    setError(null);
    setInfoLoading(true);
    try {
      const res = await api.getGroupOrderInfo(code);
      setInviteInfo(res.info);
      setCodeInput(res.info.code);
    } catch (err) {
      setInviteInfo(null);
      setError(err instanceof Error ? err.message : 'Room not found. Check the code and try again.');
    } finally {
      setInfoLoading(false);
    }
  };

  useEffect(() => {
    if (initialCode) {
      void fetchInvite(initialCode);
    }
  }, [initialCode]);

  // Live sync room (SSE + 4s polling fallback) + fetch open city restaurants for multi-restaurant ordering
  useEffect(() => {
    if (!activeRoom || !guestToken) return;
    setBrowseRestId((prev) => prev || activeRoom.restaurant_id);

    api
      .listRestaurants({ city: activeRoom.city, include_closed: false, limit: 40 })
      .then((res) => setCityRestaurants(res.restaurants))
      .catch(() => undefined);

    const es = new EventSource(
      `/api/group-orders/${encodeURIComponent(activeRoom.code)}/stream?token=${encodeURIComponent(
        guestToken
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

    const pollId = window.setInterval(() => {
      api
        .getGroupOrder(activeRoom.code, guestToken)
        .then((res) => setActiveRoom(res.room))
        .catch(() => undefined);
    }, 4000);

    return () => {
      es.removeEventListener('group_update', handler as EventListener);
      es.close();
      window.clearInterval(pollId);
    };
  }, [activeRoom?.code, guestToken]);

  // Load dishes whenever the browsed restaurant changes
  useEffect(() => {
    const targetRestId = browseRestId || activeRoom?.restaurant_id;
    if (!targetRestId || !guestToken) return;
    let cancelled = false;
    setMenuLoading(true);
    api
      .getMenu(targetRestId, true)
      .then((res) => {
        if (!cancelled) setDishes(res.dishes);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setMenuLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [browseRestId, activeRoom?.restaurant_id, guestToken]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteInfo) return;
    if (!guestName.trim()) {
      setError('Please enter your name so your friends know whose dishes are whose.');
      return;
    }
    setError(null);
    setBusyId('__join__');
    try {
      const joined = await api.joinGroupOrderAsGuest(inviteInfo.code, {
        name: guestName.trim(),
        diet: guestDiet,
        allergens: guestAllergens,
      });
      setGuestToken(joined.token);
      setGuestUser(joined.user);
      setActiveRoom(joined.room);
      setBrowseRestId(joined.room.restaurant_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join group order.');
    } finally {
      setBusyId(null);
    }
  };

  const copyText = (key: 'code' | 'link' | 'msg' | 'split', value: string) => {
    navigator.clipboard?.writeText(value).catch(() => undefined);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleNativeShare = async () => {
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
        // user cancelled share
      }
    }
    copyText('msg', buildInviteMessage(activeRoom));
  };

  const handleAddDish = async (dish: DishView) => {
    if (!activeRoom || !guestToken || !guestUser) return;
    setError(null);
    setBusyId(dish.id);
    try {
      const res = await api.addGroupOrderItem(
        activeRoom.code,
        {
          participant_name: guestUser.name,
          dish_id: dish.id,
          quantity: 1,
          diet: guestUser.diet,
          allergens: guestUser.allergens,
        },
        guestToken
      );
      setActiveRoom(res.room);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dish blocked by your safety rules.');
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateQty = async (itemId: string, qty: number) => {
    if (!activeRoom || !guestToken) return;
    setError(null);
    setBusyId(itemId);
    try {
      const res = await api.updateGroupOrderItem(activeRoom.code, itemId, qty, guestToken);
      setActiveRoom(res.room);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update item.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleAllergen = (id: string) => {
    setGuestAllergens((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    );
  };

  const allowMulti = activeRoom ? activeRoom.allow_multiple_restaurants ?? true : true;

  const filteredCityRestaurants = useMemo(() => {
    const q = browseRestSearch.trim().toLowerCase();
    return cityRestaurants.filter((r) => {
      if (!q) return true;
      return `${r.name} ${r.cuisine} ${r.id}`.toLowerCase().includes(q);
    });
  }, [cityRestaurants, browseRestSearch]);

  const activeBrowseRest = useMemo(() => {
    if (!activeRoom) return null;
    return (
      cityRestaurants.find((r) => r.id === browseRestId) ?? {
        id: activeRoom.restaurant_id,
        name: activeRoom.restaurant_name,
        cuisine: activeRoom.cuisine ?? 'Indian',
      }
    );
  }, [cityRestaurants, browseRestId, activeRoom]);

  const filteredDishes = useMemo(() => {
    if (!guestUser) return [];
    const q = menuQuery.trim().toLowerCase();
    return dishes.filter((dish) => {
      const check = checkDishSafetyForParticipant(dish, guestUser.diet, guestUser.allergens);
      if (menuFilter === 'safe' && !check.safe) return false;
      if (menuFilter === 'jain' && !dish.jain_friendly) return false;
      if (q) {
        const hay = `${dish.name} ${dish.allergens.join(' ')} ${dish.veg_type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [dishes, guestUser, menuFilter, menuQuery]);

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

  const myDishItemMap = useMemo(() => {
    const map = new Map<string, { id: string; quantity: number }>();
    if (!activeRoom || !guestUser) return map;
    for (const item of activeRoom.items) {
      if (item.added_by_user_id === guestUser.id) {
        map.set(item.dish_id, { id: item.id, quantity: item.quantity });
      }
    }
    return map;
  }, [activeRoom, guestUser]);

  return (
    <div className="min-h-screen bg-[#FAFAF9] flex flex-col">
      <header className="sticky top-0 z-30 bg-[#FAFAF9] border-b border-stone-200">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-2 font-display text-lg font-bold tracking-tight text-stone-900 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-stone-500" />
            <span>Twiggy Genie</span>
          </button>

          <div className="flex items-center gap-2.5 text-xs">
            {activeRoom && (
              <button
                type="button"
                onClick={() => copyText('code', activeRoom.code)}
                className="px-2.5 py-1.5 font-mono font-semibold bg-white border border-stone-300 rounded-lg text-stone-900 hover:bg-stone-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>{activeRoom.code}</span>
                {copiedKey === 'code' ? (
                  <Check className="w-3.5 h-3.5 text-green-700" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-stone-400" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onGoSignIn}
              className="px-3 py-1.5 font-medium text-stone-700 hover:text-stone-900 border border-stone-200 bg-white rounded-lg cursor-pointer whitespace-nowrap"
            >
              Sign In
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1320px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-10">
        {!activeRoom ? (
          <div className="max-w-lg mx-auto space-y-6">
            <div className="space-y-2 text-center">
              <div className="w-12 h-12 rounded-2xl bg-orange-100 text-orange-700 flex items-center justify-center mx-auto">
                <Users className="w-6 h-6" />
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-stone-900 tracking-tight">
                {inviteInfo ? 'You’re invited to a group order' : 'Join a Group Order'}
              </h1>
              <p className="text-sm text-stone-600">
                No account needed — enter your name, pick your diet &amp; allergens, and add dishes.
              </p>
            </div>

            {error && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                {error}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void fetchInvite(codeInput);
              }}
              className="bg-white border border-stone-200 rounded-2xl p-5 space-y-3"
            >
              <label className="block text-xs font-medium text-stone-700">
                Room Code or Invite Link
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  placeholder="GRP-XXXXXX or paste link"
                  className="flex-1 px-3.5 py-2.5 text-sm font-mono uppercase bg-stone-50 border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={infoLoading}
                  className="px-4 py-2.5 text-sm font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg cursor-pointer inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                >
                  {infoLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Find Room'}
                </button>
              </div>
            </form>

            {inviteInfo && (
              <form
                onSubmit={handleJoin}
                className="bg-white border border-stone-200 rounded-2xl p-5 sm:p-6 space-y-5"
              >
                <div className="pb-4 border-b border-stone-100 space-y-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-semibold text-orange-800 bg-orange-50 border border-orange-200 px-2 py-0.5 rounded">
                      {inviteInfo.code}
                    </span>
                    <span
                      className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                        statusMeta(inviteInfo.status).classes
                      }`}
                    >
                      {statusMeta(inviteInfo.status).label}
                    </span>
                    {(inviteInfo.allow_multiple_restaurants ?? true) && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded border bg-stone-100 text-stone-700 border-stone-200">
                        Multi-restaurant
                      </span>
                    )}
                  </div>
                  <h2 className="font-display font-bold text-xl text-stone-900">
                    {(inviteInfo.allow_multiple_restaurants ?? true)
                      ? `Order in ${inviteInfo.city} · starts at ${inviteInfo.restaurant_name}`
                      : inviteInfo.restaurant_name}
                  </h2>
                  <p className="text-xs text-stone-500">
                    Hosted by <strong className="text-stone-800">{inviteInfo.host_name}</strong> ·{' '}
                    {inviteInfo.participant_count} joined · {inviteInfo.total_items} item
                    {inviteInfo.total_items === 1 ? '' : 's'}
                  </p>
                  {inviteInfo.note && (
                    <p className="text-xs text-stone-700 bg-stone-50 border border-stone-200 rounded-lg px-3 py-2">
                      “{inviteInfo.note}”
                    </p>
                  )}
                </div>

                {inviteInfo.status !== 'OPEN' && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                    <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      This group order is currently{' '}
                      <strong>{statusMeta(inviteInfo.status).label.toLowerCase()}</strong>. You can
                      still join to view the bag.
                    </span>
                  </div>
                )}

                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1.5">
                      Your Name
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={48}
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      placeholder="e.g. Riya Sharma"
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1.5">
                      Your Diet Preference
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {ALL_DIETS.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setGuestDiet(d.id)}
                          className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                            guestDiet === d.id
                              ? 'bg-orange-700 text-white border-orange-700'
                              : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                          }`}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1.5">
                      Allergens to Block (optional)
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {ALL_ALLERGENS.map((a) => {
                        const active = guestAllergens.includes(a.id);
                        return (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => toggleAllergen(a.id)}
                            className={`px-2.5 py-1 text-xs rounded-lg border cursor-pointer ${
                              active
                                ? 'bg-stone-900 text-white border-stone-900'
                                : 'bg-white text-stone-600 border-stone-300 hover:border-stone-400'
                            }`}
                          >
                            No {a.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busyId === '__join__'}
                  className="w-full py-3 px-4 text-sm font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-xl inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  {busyId === '__join__' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Joining room...</span>
                    </>
                  ) : (
                    <>
                      <span>Join Order &amp; Add Items</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {/* Room header & share bar */}
            <div className="bg-white border border-stone-200 rounded-2xl p-4 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-sm font-bold text-orange-800 bg-orange-50 border border-orange-200 px-2.5 py-0.5 rounded-md">
                    {activeRoom.code}
                  </span>
                  <span
                    className={`text-xs font-medium px-2 py-0.5 rounded border ${
                      statusMeta(activeRoom.status).classes
                    }`}
                  >
                    {statusMeta(activeRoom.status).label}
                  </span>
                  <span className="text-xs font-medium px-2 py-0.5 rounded border bg-stone-50 text-stone-700 border-stone-200">
                    {allowMulti ? `Any restaurant in ${activeRoom.city}` : `Only ${activeRoom.restaurant_name}`}
                  </span>
                  <span className="text-xs text-stone-500">
                    Joined as <strong className="text-stone-900">{guestUser?.name}</strong> (
                    {guestUser?.diet})
                  </span>
                </div>
                <h1 className="font-display text-2xl font-bold text-stone-900">
                  {allowMulti
                    ? `Group Order · ${activeRoom.city}`
                    : activeRoom.restaurant_name}
                </h1>
                <p className="text-xs text-stone-500">
                  Hosted by {activeRoom.host_name} · Starting restaurant:{' '}
                  {activeRoom.restaurant_name}
                  {activeRoom.note ? ` · “${activeRoom.note}”` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => copyText('link', buildGroupShareUrl(activeRoom.code))}
                  className="px-3 py-2 text-xs font-medium text-stone-800 bg-white border border-stone-300 hover:bg-stone-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedKey === 'link' ? (
                    <Check className="w-3.5 h-3.5 text-green-700" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === 'link' ? 'Link Copied' : 'Copy Link'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleNativeShare}
                  className="px-3 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedKey === 'msg' ? (
                    <Check className="w-3.5 h-3.5 text-green-400" />
                  ) : (
                    <Share2 className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === 'msg' ? 'Invite Copied' : 'Invite Friends'}</span>
                </button>
              </div>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left: Restaurant Switcher + Searchable Diet-Aware Menu */}
              <div className="lg:col-span-7 bg-white border border-stone-200 rounded-2xl p-4 sm:p-6 space-y-4">
                {allowMulti && (
                  <div className="space-y-2 pb-4 border-b border-stone-100">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-stone-900 inline-flex items-center gap-1.5">
                        <Store className="w-3.5 h-3.5 text-orange-700" />
                        <span>Choose restaurant in {activeRoom.city}</span>
                      </p>
                      <span className="text-[11px] text-stone-500">
                        {cityRestaurants.length} open
                      </span>
                    </div>
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={browseRestSearch}
                        onChange={(e) => setBrowseRestSearch(e.target.value)}
                        placeholder="Switch restaurant (name, cuisine)..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs bg-stone-50 border border-stone-200 rounded-lg focus:border-orange-700 focus:outline-none"
                      />
                    </div>
                    <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                      {filteredCityRestaurants.map((r) => {
                        const selected = (browseRestId || activeRoom.restaurant_id) === r.id;
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => {
                              setBrowseRestId(r.id);
                              setMenuQuery('');
                            }}
                            className={`px-3 py-1.5 rounded-lg border text-left shrink-0 cursor-pointer transition-colors ${
                              selected
                                ? 'bg-stone-900 text-white border-stone-900'
                                : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                            }`}
                          >
                            <p className="text-xs font-medium whitespace-nowrap">{r.name}</p>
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

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display font-semibold text-base text-stone-900">
                      {activeBrowseRest?.name ?? activeRoom.restaurant_name}
                    </h2>
                    <p className="text-xs text-stone-500 flex items-center gap-1 mt-0.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-green-700" />
                      <span>
                        Checked for {guestUser?.diet}
                        {guestUser && guestUser.allergens.length > 0
                          ? ` · blocking ${guestUser.allergens.join(', ')}`
                          : ''}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-stone-100 rounded-lg w-fit text-xs">
                    {(['safe', 'all', 'jain'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setMenuFilter(f)}
                        className={`px-2.5 py-1 rounded-md font-medium capitalize cursor-pointer ${
                          menuFilter === f
                            ? 'bg-white text-stone-900 shadow-xs'
                            : 'text-stone-600 hover:text-stone-900'
                        }`}
                      >
                        {f === 'safe' ? 'Safe for you' : f === 'jain' ? 'Jain' : 'All'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={menuQuery}
                    onChange={(e) => setMenuQuery(e.target.value)}
                    placeholder={`Search dishes at ${activeBrowseRest?.name ?? 'restaurant'}...`}
                    className="w-full pl-9 pr-3 py-2 text-sm bg-stone-50 border border-stone-300 rounded-lg focus:border-orange-700 focus:outline-none"
                  />
                </div>

                {activeRoom.status !== 'OPEN' && (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>
                      {activeRoom.host_name} locked this room — no new items can be added right now.
                    </span>
                  </div>
                )}

                {menuLoading ? (
                  <div className="py-12 text-center text-xs text-stone-500">Loading menu...</div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[520px] overflow-y-auto pr-1">
                    {filteredDishes.map((dish) => {
                      const check = checkDishSafetyForParticipant(
                        dish,
                        guestUser?.diet ?? 'veg',
                        guestUser?.allergens ?? []
                      );
                      const mine = myDishItemMap.get(dish.id);
                      return (
                        <div
                          key={dish.id}
                          className={`p-3.5 rounded-xl border flex flex-col justify-between gap-3 ${
                            check.safe
                              ? mine
                                ? 'border-orange-300 bg-orange-50/30'
                                : 'border-stone-200 bg-white'
                              : 'border-stone-200 bg-stone-50/70 opacity-80'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-1.5 min-w-0">
                                <span className="mt-1">
                                  <DietMark vegType={dish.veg_type} />
                                </span>
                                <p className="text-sm font-medium text-stone-900 leading-snug">
                                  {dish.name}
                                </p>
                              </div>
                              <span className="font-mono text-sm font-semibold text-stone-900 tabular-nums shrink-0">
                                ₹{dish.price}
                              </span>
                            </div>
                            <p className="text-[11px] text-stone-500">
                              Spice {dish.spice_level}/5
                              {dish.jain_friendly ? ' · Jain' : ''}
                              {dish.allergens.length > 0
                                ? ` · ${dish.allergens.join(', ').replace(/_/g, ' ')}`
                                : ' · Allergen-free'}
                            </p>
                            {!check.safe && (
                              <p className="text-[11px] text-amber-800 font-medium">
                                Blocked: {check.reason}
                              </p>
                            )}
                          </div>

                          {activeRoom.status === 'OPEN' && check.safe && (
                            <div className="flex justify-end">
                              {mine ? (
                                <div className="flex items-center border border-orange-700 rounded-lg overflow-hidden bg-white">
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateQty(mine.id, mine.quantity - 1)}
                                    disabled={busyId === mine.id}
                                    className="w-7 h-7 flex items-center justify-center text-orange-800 hover:bg-orange-50 cursor-pointer"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <span className="w-7 text-center text-xs font-mono font-semibold tabular-nums">
                                    {mine.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateQty(mine.id, mine.quantity + 1)}
                                    disabled={busyId === mine.id}
                                    className="w-7 h-7 flex items-center justify-center text-orange-800 hover:bg-orange-50 cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleAddDish(dish)}
                                  disabled={busyId === dish.id}
                                  className="px-3 py-1.5 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>{busyId === dish.id ? 'Adding...' : 'Add'}</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {filteredDishes.length === 0 && (
                      <p className="sm:col-span-2 py-8 text-xs text-stone-500 text-center">
                        No dishes match your filter at this restaurant.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Right: Live Shared Group Bag & Split */}
              <div className="lg:col-span-5 bg-white border border-stone-200 rounded-2xl p-4 sm:p-6 space-y-4 lg:sticky lg:top-20">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display font-semibold text-base text-stone-900">
                      Group Bag ({activeRoom.total_items})
                    </h2>
                    <p className="text-[11px] text-stone-500 font-mono tabular-nums">
                      {activeRoom.participants.length} joined
                      {spotCount > 0 ? ` · ${spotCount} restaurant${spotCount === 1 ? '' : 's'}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 p-0.5 bg-stone-100 rounded-md text-[11px]">
                    <button
                      type="button"
                      onClick={() => setBagView('person')}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        bagView === 'person'
                          ? 'bg-white text-stone-900 shadow-xs font-medium'
                          : 'text-stone-600'
                      }`}
                    >
                      By person
                    </button>
                    <button
                      type="button"
                      onClick={() => setBagView('spot')}
                      className={`px-2 py-0.5 rounded cursor-pointer ${
                        bagView === 'spot'
                          ? 'bg-white text-stone-900 shadow-xs font-medium'
                          : 'text-stone-600'
                      }`}
                    >
                      By spot
                    </button>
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

                {/* Participant pills */}
                <div className="flex flex-wrap gap-1.5">
                  {activeRoom.participants.map((p, idx) => (
                    <span
                      key={`${p.name}-${idx}`}
                      className="text-[11px] px-2.5 py-1 rounded-full bg-stone-100 border border-stone-200 text-stone-700"
                    >
                      {p.name}
                      {p.user_id === activeRoom.host_user_id ? ' (Host)' : ''} · {p.diet}
                    </span>
                  ))}
                </div>

                {activeRoom.items.length === 0 ? (
                  <p className="text-xs text-stone-500 py-8 text-center border border-dashed border-stone-200 rounded-xl">
                    No dishes added yet. Pick your meal from any open restaurant on the left!
                  </p>
                ) : bagView === 'person' ? (
                  <div className="space-y-3 max-h-[360px] overflow-y-auto pr-1">
                    {byPerson.map((person) => (
                      <div
                        key={person.name}
                        className="rounded-xl border border-stone-200 overflow-hidden"
                      >
                        <div className="px-3.5 py-2 bg-stone-50 border-b border-stone-200 flex items-center justify-between text-xs">
                          <span className="font-semibold text-stone-900">
                            {person.name} ({person.count})
                          </span>
                          <span className="font-mono font-semibold text-stone-900 tabular-nums">
                            ₹{person.subtotal}
                          </span>
                        </div>
                        <div className="divide-y divide-stone-100">
                          {person.items.map((item) => {
                            const canEdit =
                              activeRoom.status === 'OPEN' &&
                              item.added_by_user_id === guestUser?.id;
                            const spotName = item.restaurant_name ?? activeRoom.restaurant_name;
                            return (
                              <div
                                key={item.id}
                                className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-medium text-stone-900 truncate">
                                    {item.dish_name}
                                  </p>
                                  <p className="text-[11px] text-stone-500 truncate">
                                    {spotName} · ₹{item.unit_price} each
                                  </p>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {canEdit ? (
                                    <div className="flex items-center border border-stone-200 rounded-md overflow-hidden bg-white">
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateQty(item.id, item.quantity - 1)}
                                        disabled={busyId === item.id}
                                        className="w-6 h-6 flex items-center justify-center hover:bg-stone-100 cursor-pointer"
                                      >
                                        <Minus className="w-3 h-3" />
                                      </button>
                                      <span className="w-6 text-center font-mono text-[11px] tabular-nums">
                                        {item.quantity}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateQty(item.id, item.quantity + 1)}
                                        disabled={busyId === item.id}
                                        className="w-6 h-6 flex items-center justify-center hover:bg-stone-100 cursor-pointer"
                                      >
                                        <Plus className="w-3 h-3" />
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="font-mono text-stone-500">{item.quantity}×</span>
                                  )}
                                  <span className="font-mono text-stone-800 tabular-nums w-11 text-right">
                                    ₹{item.line_total}
                                  </span>
                                  {canEdit && (
                                    <button
                                      type="button"
                                      onClick={() => handleUpdateQty(item.id, 0)}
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
                  <div className="space-y-3 max-h-[360px] overflow-y-auto pr-1">
                    {bySpot.map((spot) => (
                      <div
                        key={spot.restaurant_id}
                        className="rounded-xl border border-stone-200 overflow-hidden"
                      >
                        <div className="px-3.5 py-2 bg-stone-50 border-b border-stone-200 flex items-center justify-between text-xs">
                          <span className="font-semibold text-stone-900 inline-flex items-center gap-1.5 truncate">
                            <Store className="w-3.5 h-3.5 text-orange-700 shrink-0" />
                            <span className="truncate">{spot.restaurant_name}</span>
                          </span>
                          <span className="font-mono font-semibold text-stone-900 tabular-nums shrink-0">
                            ₹{spot.subtotal}
                          </span>
                        </div>
                        <div className="divide-y divide-stone-100">
                          {spot.items.map((item) => (
                            <div
                              key={item.id}
                              className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-stone-900 truncate">
                                  {item.quantity}× {item.dish_name}
                                </p>
                                <p className="text-[11px] text-stone-500">
                                  for {item.participant_name}
                                </p>
                              </div>
                              <span className="font-mono text-stone-800 tabular-nums shrink-0">
                                ₹{item.line_total}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-3 border-t border-stone-200 space-y-1.5 text-xs">
                  <div className="flex justify-between text-stone-600">
                    <span>
                      Subtotal ({spotCount} spot{spotCount === 1 ? '' : 's'})
                    </span>
                    <span className="font-mono tabular-nums">₹{activeRoom.subtotal}</span>
                  </div>
                  <div className="flex justify-between text-stone-600">
                    <span>Est. delivery</span>
                    <span className="font-mono tabular-nums">
                      {fees.deliveryFee === 0 && activeRoom.subtotal > 0
                        ? 'Free'
                        : `₹${fees.deliveryFee}`}
                    </span>
                  </div>
                  <div className="flex justify-between text-stone-600">
                    <span>Est. GST (5%)</span>
                    <span className="font-mono tabular-nums">₹{fees.taxes}</span>
                  </div>
                  <div className="pt-2 border-t border-stone-200 flex justify-between text-sm font-semibold text-stone-900">
                    <span>Est. Group Total</span>
                    <span className="font-mono tabular-nums">₹{fees.total}</span>
                  </div>
                </div>

                {activeRoom.items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => copyText('split', buildSplitSummaryText(activeRoom))}
                    className="w-full py-2 text-xs font-medium text-stone-800 bg-stone-50 hover:bg-stone-100 border border-stone-200 rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {copiedKey === 'split' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-green-700" />
                        <span>Split summary copied!</span>
                      </>
                    ) : (
                      <>
                        <ReceiptText className="w-3.5 h-3.5" />
                        <span>Copy Bill Split Summary</span>
                      </>
                    )}
                  </button>
                )}

                <p className="text-[11px] text-stone-500 leading-relaxed">
                  {activeRoom.host_name} will review and place the combined order from their account. Updates sync automatically.
                </p>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
