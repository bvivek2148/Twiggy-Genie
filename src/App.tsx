import { useEffect, useRef, useState } from 'react';
import { Users } from 'lucide-react';
import { AuthLanding } from './components/AuthLanding';
import { CartPanel } from './components/CartPanel';
import { GenieChat } from './components/GenieChat';
import { GroupOrderDrawer } from './components/GroupOrderDrawer';
import { GroupOrderGuestPage } from './components/GroupOrderGuestPage';
import { McpEvalsView } from './components/McpEvalsView';
import { OrdersView } from './components/OrdersView';
import { ProfileView } from './components/ProfileView';
import { RestaurantsView } from './components/RestaurantsView';
import { api, getAuthToken, setAuthToken } from './lib/api';
import type {
  CartSummary,
  ChatMessage,
  OrderPreview,
  OrderRecord,
  PreferenceMemory,
  UserProfile,
} from './shared/types';

type TabKey = 'genie' | 'restaurants' | 'orders' | 'mcp' | 'profile';

const EMPTY_CART = (user?: UserProfile): CartSummary => ({
  items: [],
  restaurant_id: null,
  restaurant_name: null,
  item_count: 0,
  subtotal: 0,
  delivery_fee: 0,
  taxes: 0,
  total: 0,
  eta_minutes: null,
  above_high_value_threshold: false,
  exceeds_user_budget: false,
  user_budget: user?.budget ?? 500,
  delivery_address: user?.address ?? '',
});

const NAV_ITEMS: Array<{ key: TabKey; label: string }> = [
  { key: 'genie', label: 'Genie' },
  { key: 'restaurants', label: 'Restaurants' },
  { key: 'orders', label: 'Orders' },
  { key: 'mcp', label: 'MCP & Evals' },
  { key: 'profile', label: 'Profile' },
];

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [tab, setTab] = useState<TabKey>('genie');
  const [cart, setCart] = useState<CartSummary>(EMPTY_CART());
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [preferences, setPreferences] = useState<PreferenceMemory | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupCode, setGroupCode] = useState<string | null>(null);
  const [groupRestId, setGroupRestId] = useState<string | null>(null);
  const [guestGroupView, setGuestGroupView] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [mobileGeniePane, setMobileGeniePane] = useState<'chat' | 'cart'>('chat');
  const orderStatusesRef = useRef<Map<string, OrderRecord['status']>>(new Map());

  useEffect(() => {
    orderStatusesRef.current = new Map(orders.map((o) => [o.id, o.status]));
  }, [orders]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('group');
    if (code) {
      setGroupCode(code.toUpperCase());
      setGuestGroupView(true);
      setGroupOpen(true);
    }
  }, []);

  const clearGroupQueryParam = () => {
    const url = new URL(window.location.href);
    if (url.searchParams.has('group')) {
      url.searchParams.delete('group');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
  };

  const loadUserWorkspace = async (profile: UserProfile) => {
    setCart(EMPTY_CART(profile));
    const [meRes, ordRes, chatRes] = await Promise.all([
      api.me(),
      api.getOrders(),
      api.getChatHistory(),
    ]);
    setUser(meRes.user);
    setCart(meRes.cart);
    setOrders(ordRes.orders);
    setMessages(chatRes.messages);
    setPreferences(ordRes.preferences);
  };

  const handleAuthenticated = async (token: string, profile: UserProfile) => {
    setAuthToken(token);
    setUser(profile);
    setGuestGroupView(false);
    setTab('genie');
    await loadUserWorkspace(profile);
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setCart(EMPTY_CART());
    setPreview(null);
    setOrders([]);
    setMessages([]);
    setPreferences(null);
  };

  // Subscribe to real-time order updates over SSE and push directly into Orders & Genie chat (G3).
  useEffect(() => {
    const token = getAuthToken();
    if (!user || !token) return;

    const es = new EventSource(`/api/orders/stream?token=${encodeURIComponent(token)}`);
    const handler = (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data) as {
          order_id: string;
          status: OrderRecord['status'];
          restaurant_name: string;
          note: string;
          order: OrderRecord;
        };
        setOrders((prev) => {
          const exists = prev.some((o) => o.id === payload.order.id);
          if (exists) {
            return prev.map((o) => (o.id === payload.order.id ? payload.order : o));
          }
          return [payload.order, ...prev];
        });
        if (payload.status !== 'PLACED') {
          setMessages((prev) => [
            ...prev,
            {
              id: `sse_${payload.order_id}_${payload.status}`,
              role: 'system_event',
              content: `${payload.order_id} is now ${payload.status.replace(/_/g, ' ')}.`,
              timestamp: new Date().toISOString(),
              order_event: {
                order_id: payload.order_id,
                status: payload.status,
                restaurant_name: payload.restaurant_name,
                note: payload.note,
              },
            },
          ]);
        }
      } catch {
        // ignore malformed event
      }
    };

    es.addEventListener('order_update', handler as EventListener);
    return () => {
      es.removeEventListener('order_update', handler as EventListener);
      es.close();
    };
  }, [user?.id]);

  // Serverless-friendly polling fallback: keeps active order status moving even when
  // SSE streams cannot share in-memory timers across instances (e.g. on Vercel).
  const hasActiveOrders = orders.some(
    (o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED'
  );
  useEffect(() => {
    if (!user || !hasActiveOrders) return;
    let cancelled = false;
    const id = window.setInterval(async () => {
      try {
        const res = await api.getOrders();
        if (cancelled) return;
        const prevMap = orderStatusesRef.current;
        const newlyChanged = res.orders.filter(
          (o) => prevMap.has(o.id) && prevMap.get(o.id) !== o.status
        );
        setOrders(res.orders);
        setPreferences(res.preferences);
        if (newlyChanged.length > 0) {
          setMessages((msgs) => {
            const existingIds = new Set(msgs.map((m) => m.id));
            const additions: ChatMessage[] = [];
            for (const order of newlyChanged) {
              const evtId = `sse_${order.id}_${order.status}`;
              if (existingIds.has(evtId)) continue;
              const lastNote =
                order.timeline[order.timeline.length - 1]?.note ??
                `${order.id} updated to ${order.status.replace(/_/g, ' ')}.`;
              additions.push({
                id: evtId,
                role: 'system_event',
                content: `${order.id} is now ${order.status.replace(/_/g, ' ')}.`,
                timestamp: new Date().toISOString(),
                order_event: {
                  order_id: order.id,
                  status: order.status,
                  restaurant_name: order.restaurant_name,
                  note: lastNote,
                },
              });
            }
            return additions.length > 0 ? [...msgs, ...additions] : msgs;
          });
        }
      } catch {
        // ignore transient poll errors
      }
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [user?.id, hasActiveOrders]);

  const upsertOrder = (order: OrderRecord) => {
    setOrders((prev) => {
      const exists = prev.some((o) => o.id === order.id);
      if (exists) return prev.map((o) => (o.id === order.id ? order : o));
      return [order, ...prev];
    });
  };

  if (!user) {
    if (guestGroupView) {
      return (
        <GroupOrderGuestPage
          initialCode={groupCode ?? ''}
          onExit={() => {
            setGuestGroupView(false);
            setGroupCode(null);
            clearGroupQueryParam();
          }}
          onGoSignIn={() => {
            setGuestGroupView(false);
            window.location.hash = '#login';
          }}
        />
      );
    }
    return (
      <AuthLanding
        onAuthenticated={handleAuthenticated}
        onOpenGroupJoin={(code) => {
          setGroupCode(code ?? null);
          setGuestGroupView(true);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#FAFAF9] flex flex-col">
      {/* Responsive Top Bar: compact 2-row on mobile (< md), 3-zone single-row on md+ */}
      <header className="sticky top-0 z-30 bg-[#FAFAF9] border-b border-stone-200">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6">
          <div className="h-14 md:h-16 flex items-center justify-between gap-3 md:gap-6 lg:gap-8">
            <button
              type="button"
              onClick={() => {
                setTab('genie');
                setMobileGeniePane('chat');
              }}
              className="font-display text-lg font-bold tracking-tight text-stone-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Twiggy Genie
            </button>

            <nav className="hidden md:flex items-center gap-4 lg:gap-7 text-sm">
              {NAV_ITEMS.map((item) => {
                const active = tab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTab(item.key)}
                    className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                      active
                        ? 'text-stone-900 font-semibold border-orange-700'
                        : 'text-stone-600 hover:text-stone-900 border-transparent'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setGroupCode(null);
                  setGroupRestId(cart.restaurant_id ?? null);
                  setGroupOpen(true);
                }}
                className="px-2.5 sm:px-3 py-2 text-xs font-medium text-stone-800 bg-white border border-stone-300 hover:bg-stone-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
              >
                <Users className="w-3.5 h-3.5 text-orange-700" />
                <span className="hidden sm:inline">Group Order</span>
                <span className="sm:hidden">Group</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('genie');
                  setMobileGeniePane('cart');
                }}
                className="px-3 sm:px-4 py-2 text-xs font-mono font-medium text-white bg-orange-700 hover:bg-orange-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
              >
                Cart · ₹{cart.total}
              </button>
            </div>
          </div>

          {/* Mobile navigation row — balanced across phone width, scrollable on ultra-narrow screens */}
          <nav
            aria-label="Primary"
            className="md:hidden flex items-center justify-between sm:justify-start gap-2.5 sm:gap-6 text-xs sm:text-sm overflow-x-auto no-scrollbar border-t border-stone-200/80 -mx-4 px-4"
          >
            {NAV_ITEMS.map((item) => {
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.key)}
                  className={`py-2.5 px-0.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                    active
                      ? 'text-stone-900 font-semibold border-orange-700'
                      : 'text-stone-600 hover:text-stone-900 border-transparent'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3.5 sm:px-6 py-4 sm:py-6">
        {banner && (
          <div className="mb-4 px-4 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start sm:items-center justify-between gap-3">
            <span className="min-w-0 leading-relaxed">{banner}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="font-medium underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {tab === 'genie' && (
          <div className="space-y-3 lg:space-y-0">
            {/* Mobile / Tablet switcher so Chat and Cart each get full, comfortable height */}
            <div className="lg:hidden grid grid-cols-2 gap-1 p-1 bg-stone-100 rounded-lg border border-stone-200">
              <button
                type="button"
                onClick={() => setMobileGeniePane('chat')}
                className={`py-2 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap truncate ${
                  mobileGeniePane === 'chat'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <span className="sm:hidden">Genie Chat</span>
                <span className="hidden sm:inline">Chat with Genie</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileGeniePane('cart')}
                className={`py-2 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums truncate ${
                  mobileGeniePane === 'cart'
                    ? 'bg-white text-stone-900 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                <span className="sm:hidden">Cart ({cart.item_count}) · ₹{cart.total}</span>
                <span className="hidden sm:inline">Live Cart ({cart.item_count}) · ₹{cart.total}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6 lg:h-[calc(100dvh-7.5rem)] lg:min-h-[600px]">
              <div
                className={`${
                  mobileGeniePane === 'chat' ? 'block' : 'hidden'
                } lg:block lg:col-span-7 h-[calc(100dvh-11.5rem)] md:h-[calc(100dvh-9.5rem)] min-h-[460px] lg:h-full lg:min-h-0`}
              >
                <GenieChat
                  user={user}
                  messages={messages}
                  preferences={preferences}
                  hasCartItems={cart.items.length > 0}
                  hasPreview={Boolean(preview)}
                  pendingPrompt={pendingPrompt}
                  onConsumePendingPrompt={() => setPendingPrompt(null)}
                  onMessagesChange={setMessages}
                  onCartUpdated={(nextCart) => {
                    setCart(nextCart);
                    if (nextCart.items.length === 0) setPreview(null);
                  }}
                  onPreviewReady={setPreview}
                  onOrderUpdated={upsertOrder}
                  onClearChat={async () => {
                    await api.clearChatHistory();
                    setMessages([]);
                  }}
                />
              </div>
              <div
                className={`${
                  mobileGeniePane === 'cart' ? 'block' : 'hidden'
                } lg:block lg:col-span-5 lg:h-full lg:min-h-0`}
              >
                <CartPanel
                  user={user}
                  cart={cart}
                  activePreview={preview}
                  onCartChange={setCart}
                  onPreviewChange={setPreview}
                  onAskGenie={(prompt) => {
                    setPendingPrompt(prompt);
                    setMobileGeniePane('chat');
                  }}
                  onOpenGroupOrder={() => {
                    setGroupCode(null);
                    setGroupRestId(cart.restaurant_id ?? null);
                    setGroupOpen(true);
                  }}
                  onOrderPlaced={(order, nextCart) => {
                    upsertOrder(order);
                    setCart(nextCart);
                    setMobileGeniePane('chat');
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {tab === 'restaurants' && (
          <RestaurantsView
            user={user}
            cart={cart}
            onCartUpdated={setCart}
            onOpenCart={() => {
              setTab('genie');
              setMobileGeniePane('cart');
            }}
            onAskGenie={(prompt) => {
              setPendingPrompt(prompt);
              setTab('genie');
              setMobileGeniePane('chat');
            }}
            onStartGroupOrder={(restId) => {
              setGroupCode(null);
              setGroupRestId(restId);
              setGroupOpen(true);
            }}
          />
        )}

        {tab === 'orders' && (
          <OrdersView
            orders={orders}
            onOrderUpdated={upsertOrder}
            onAskGenie={(prompt) => {
              setPendingPrompt(prompt);
              setTab('genie');
              setMobileGeniePane('chat');
            }}
            onReordered={(nextCart, skipped) => {
              setCart(nextCart);
              setPreview(null);
              if (skipped.length > 0) {
                setBanner(`Reordered safe items. Skipped ${skipped.length} item(s) due to current guardrails: ${skipped.join('; ')}`);
              } else {
                setBanner('Past order items loaded into your Live Cart.');
              }
              setTab('genie');
              setMobileGeniePane('cart');
            }}
          />
        )}

        {tab === 'mcp' && <McpEvalsView user={user} />}

        {tab === 'profile' && (
          <ProfileView
            user={user}
            preferences={preferences}
            onProfileSaved={(updated, nextCart) => {
              setUser(updated);
              setCart(nextCart);
              setPreview(null);
            }}
            onOrderUsual={(prompt) => {
              setPendingPrompt(prompt);
              setTab('genie');
            }}
            onLogout={handleLogout}
          />
        )}
      </main>

      <GroupOrderDrawer
        open={groupOpen}
        initialCode={groupCode}
        initialRestaurantId={groupRestId}
        user={user}
        onClose={() => {
          setGroupOpen(false);
          setGroupCode(null);
          clearGroupQueryParam();
        }}
        onLoadedToCart={(nextCart, skipped) => {
          setCart(nextCart);
          setPreview(null);
          if (skipped.length > 0) {
            setBanner(`Group items loaded. Skipped ${skipped.length} item(s) failing host rules: ${skipped.join('; ')}`);
          } else {
            setBanner('Group order loaded into Live Cart. Click Preview Order to continue checkout.');
          }
          setTab('genie');
          setMobileGeniePane('cart');
        }}
      />
    </div>
  );
}
