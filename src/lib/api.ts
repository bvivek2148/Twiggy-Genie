import type {
  CartSummary,
  ChatMessage,
  DatasetStats,
  DishView,
  EvalIntentResult,
  EvalRunSummary,
  GroupOrderInvitePreview,
  GroupOrderRoom,
  GuardrailTestReport,
  OrderPreview,
  OrderRecord,
  PreferenceMemory,
  RestaurantView,
  SmartSuggestionContext,
  ToolTraceEntry,
  UserProfile,
} from '../shared/types';

// Keep auth token strictly in JS memory rather than localStorage/sessionStorage.
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  };
  if (memoryToken) {
    headers.Authorization = `Bearer ${memoryToken}`;
  }
  return headers;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: authHeaders(init?.headers as Record<string, string> | undefined),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  signup(body: {
    name: string;
    email: string;
    password: string;
    city: string;
    address?: string;
    diet: string;
    allergens: string[];
    budget: number;
  }) {
    return apiJson<{ token: string; user: UserProfile }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  login(email: string, password: string) {
    return apiJson<{ token: string; user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },
  demoLogin() {
    return apiJson<{ token: string; user: UserProfile }>('/api/auth/demo', {
      method: 'POST',
    });
  },
  logout() {
    return apiJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  },
  me() {
    return apiJson<{ user: UserProfile; cart: CartSummary; preferences: PreferenceMemory }>('/api/auth/me');
  },
  updateProfile(body: Partial<Pick<UserProfile, 'name' | 'city' | 'address' | 'diet' | 'allergens' | 'budget'>>) {
    return apiJson<{ user: UserProfile; cart: CartSummary }>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },
  listRestaurants(params: Record<string, string | number | boolean | undefined>) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== false) qs.set(k, String(v));
    }
    return apiJson<{
      city: string;
      total_matches: number;
      restaurants: RestaurantView[];
      applied_guardrails: string[];
    }>(`/api/restaurants?${qs.toString()}`);
  },
  getMenu(restaurantId: string, includeUnsafe = true) {
    return apiJson<{
      restaurant: RestaurantView;
      dishes: DishView[];
      filtered_out_count: number;
      guardrail_note: string;
    }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu?include_unsafe=${includeUnsafe}`);
  },
  getCart() {
    return apiJson<CartSummary>('/api/cart');
  },
  addToCart(dish_id: string, quantity = 1, replace_cart = false) {
    return apiJson<{ cart: CartSummary; message: string }>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ dish_id, quantity, replace_cart }),
    });
  },
  updateCartItem(dishId: string, quantity: number) {
    return apiJson<CartSummary>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    });
  },
  clearCart() {
    return apiJson<CartSummary>('/api/cart/clear', { method: 'POST' });
  },
  previewOrder() {
    return apiJson<OrderPreview>('/api/cart/preview', { method: 'POST' });
  },
  placeOrder(confirmation_id: string, confirm_high_value = false) {
    return apiJson<{ order: OrderRecord; cart: CartSummary }>('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ confirmation_id, confirm_high_value }),
    });
  },
  getOrders() {
    return apiJson<{ orders: OrderRecord[]; preferences: PreferenceMemory }>('/api/orders');
  },
  cancelOrder(orderId: string, reason?: string) {
    return apiJson<{ order: OrderRecord }>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },
  advanceOrder(orderId: string) {
    return apiJson<{ order: OrderRecord }>(`/api/orders/${encodeURIComponent(orderId)}/advance`, {
      method: 'POST',
    });
  },
  getChatHistory() {
    return apiJson<{ messages: ChatMessage[]; preferences: PreferenceMemory }>('/api/chat/history');
  },
  clearChatHistory() {
    return apiJson<{ ok: boolean }>('/api/chat/history', { method: 'DELETE' });
  },
  getMcpInfo() {
    return apiJson<{
      endpoint: string;
      eval_token_endpoint: string;
      high_value_threshold_inr: number;
      tools: Array<{ name: string; summary: string; guardrail: string; parameters: string[] }>;
      sample_intents_count: number;
      bearer_preview: string;
    }>('/api/mcp/info');
  },
  mintEvalToken(profile: { diet: string; allergens: string[]; city: string; budget: number }) {
    return apiJson<{ token: string; user: UserProfile }>('/api/eval/token', {
      method: 'POST',
      body: JSON.stringify(profile),
    });
  },
  getLatestEvals() {
    return apiJson<{
      latest: EvalRunSummary | null;
      history: Array<{
        id: string;
        started_at: string;
        total_intents: number;
        passed_count: number;
        task_success_rate: number;
        constraint_violation_count: number;
        avg_tool_calls: number;
        avg_latency_ms: number;
        total_est_cost_usd: number;
      }>;
      total_available_intents: number;
    }>('/api/evals/latest');
  },
  getDatasetStats() {
    return apiJson<DatasetStats>('/api/dataset/stats');
  },
  getSmartSuggestions(city?: string, weather?: string, timeSlot?: string) {
    const qs = new URLSearchParams();
    if (city) qs.set('city', city);
    if (weather && weather !== 'auto') qs.set('weather', weather);
    if (timeSlot && timeSlot !== 'auto') qs.set('time_slot', timeSlot);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiJson<SmartSuggestionContext>(`/api/suggestions${suffix}`);
  },
  runGuardrailSelfTest() {
    return apiJson<GuardrailTestReport>('/api/evals/guardrails', { method: 'POST' });
  },
  reorderOrder(orderId: string) {
    return apiJson<{ cart: CartSummary; skipped: string[] }>(
      `/api/orders/${encodeURIComponent(orderId)}/reorder`,
      { method: 'POST' }
    );
  },
  listGroupOrders() {
    return apiJson<{ rooms: GroupOrderRoom[] }>('/api/group-orders');
  },
  createGroupOrder(restaurant_id: string, note?: string, allow_multiple_restaurants = true) {
    return apiJson<{ room: GroupOrderRoom }>('/api/group-orders', {
      method: 'POST',
      body: JSON.stringify({
        restaurant_id,
        ...(note ? { note } : {}),
        allow_multiple_restaurants,
      }),
    });
  },
  getGroupOrderInfo(code: string) {
    return apiJson<{ info: GroupOrderInvitePreview }>(
      `/api/group-orders/${encodeURIComponent(code)}/info`
    );
  },
  joinGroupOrderAsGuest(
    code: string,
    payload: { name: string; diet: string; allergens: string[] }
  ) {
    return apiJson<{ token: string; user: UserProfile; room: GroupOrderRoom }>(
      `/api/group-orders/${encodeURIComponent(code)}/join`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },
  joinGroupOrderAsMember(code: string) {
    return apiJson<{ room: GroupOrderRoom }>(
      `/api/group-orders/${encodeURIComponent(code)}/join-member`,
      { method: 'POST' }
    );
  },
  getGroupOrder(code: string, overrideToken?: string) {
    return apiJson<{ room: GroupOrderRoom }>(
      `/api/group-orders/${encodeURIComponent(code)}`,
      overrideToken ? { headers: { Authorization: `Bearer ${overrideToken}` } } : undefined
    );
  },
  addGroupOrderItem(
    code: string,
    payload: { participant_name: string; dish_id: string; quantity: number; diet?: string; allergens?: string[] },
    overrideToken?: string
  ) {
    return apiJson<{ room: GroupOrderRoom }>(
      `/api/group-orders/${encodeURIComponent(code)}/items`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
        ...(overrideToken ? { headers: { Authorization: `Bearer ${overrideToken}` } } : {}),
      }
    );
  },
  updateGroupOrderItem(code: string, itemId: string, quantity: number, overrideToken?: string) {
    return apiJson<{ room: GroupOrderRoom }>(
      `/api/group-orders/${encodeURIComponent(code)}/items/${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ quantity }),
        ...(overrideToken ? { headers: { Authorization: `Bearer ${overrideToken}` } } : {}),
      }
    );
  },
  removeGroupOrderItem(code: string, itemId: string, overrideToken?: string) {
    return apiJson<{ room: GroupOrderRoom }>(
      `/api/group-orders/${encodeURIComponent(code)}/items/${encodeURIComponent(itemId)}`,
      {
        method: 'DELETE',
        ...(overrideToken ? { headers: { Authorization: `Bearer ${overrideToken}` } } : {}),
      }
    );
  },
  setGroupOrderStatus(code: string, status: 'OPEN' | 'CLOSED') {
    return apiJson<{ room: GroupOrderRoom }>(
      `/api/group-orders/${encodeURIComponent(code)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    );
  },
  deleteGroupOrder(code: string) {
    return apiJson<{ ok: boolean }>(`/api/group-orders/${encodeURIComponent(code)}`, {
      method: 'DELETE',
    });
  },
  checkoutGroupOrder(code: string) {
    return apiJson<{ cart: CartSummary; room: GroupOrderRoom; skipped_items: string[] }>(
      `/api/group-orders/${encodeURIComponent(code)}/checkout`,
      { method: 'POST' }
    );
  },
  async invokeMcpTool(toolName: string, args: Record<string, unknown>, overrideToken?: string) {
    const t0 = Date.now();
    const res = await fetch('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(overrideToken
          ? { Authorization: `Bearer ${overrideToken}` }
          : memoryToken
          ? { Authorization: `Bearer ${memoryToken}` }
          : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Math.floor(Math.random() * 100000),
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      }),
    });
    const json = await res.json();
    return { status: res.status, latency_ms: Date.now() - t0, response: json };
  },
};

interface SseStreamHandlers {
  onToolStart?: (data: { id: string; tool_name: string; args: Record<string, unknown> }) => void;
  onToolResult?: (data: ToolTraceEntry) => void;
  onCartUpdated?: (data: CartSummary) => void;
  onOrderUpdated?: (data: OrderRecord) => void;
  onPreviewReady?: (data: OrderPreview) => void;
  onTextDelta?: (delta: string) => void;
  onDone?: (data: {
    reply: string;
    tool_traces: ToolTraceEntry[];
    preview: OrderPreview | null;
    placed_order: OrderRecord | null;
    cart: CartSummary;
    latency_ms: number;
    est_cost_usd: number;
  }) => void;
  onError?: (err: string) => void;
}

async function consumeSse(
  url: string,
  body: Record<string, unknown>,
  onEvent: (event: string, data: unknown) => void
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: authHeaders({ Accept: 'text/event-stream' }),
    body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => '');
    let msg = `Stream failed (${res.status})`;
    try {
      const parsed = JSON.parse(errText);
      if (parsed.error) msg = parsed.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx: number;
    while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
      const chunk = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      const lines = chunk.split('\n');
      let event = 'message';
      let dataStr = '';
      for (const line of lines) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (dataStr) {
        try {
          onEvent(event, JSON.parse(dataStr));
        } catch {
          onEvent(event, dataStr);
        }
      }
    }
  }
}

export function streamGenieChat(
  message: string,
  handlers: SseStreamHandlers,
  weatherContext?: { condition?: string; label?: string; temperature_c?: number; time_slot?: string }
): Promise<void> {
  return consumeSse(
    '/api/chat',
    { message, ...(weatherContext ? { weatherContext } : {}) },
    (event, data) => {
    const payload = data as Record<string, unknown>;
    if (event === 'tool_start') handlers.onToolStart?.(payload as never);
    else if (event === 'tool_result') handlers.onToolResult?.(payload as never);
    else if (event === 'cart_updated') handlers.onCartUpdated?.(payload as never);
    else if (event === 'order_updated') handlers.onOrderUpdated?.(payload as never);
    else if (event === 'preview_ready') handlers.onPreviewReady?.(payload as never);
    else if (event === 'text_delta') handlers.onTextDelta?.(String(payload.delta ?? ''));
    else if (event === 'done') handlers.onDone?.(payload as never);
    else if (event === 'error') handlers.onError?.(String(payload.error ?? 'Unknown error'));
  });
}

export function streamEvalRun(
  limit: number,
  handlers: {
    onProgress?: (completed: number, total: number, latest: EvalIntentResult) => void;
    onComplete?: (summary: EvalRunSummary) => void;
    onError?: (err: string) => void;
  }
): Promise<void> {
  return consumeSse('/api/evals/run', { limit }, (event, data) => {
    const payload = data as Record<string, unknown>;
    if (event === 'progress') {
      handlers.onProgress?.(
        Number(payload.completed ?? 0),
        Number(payload.total ?? limit),
        payload.latest as EvalIntentResult
      );
    } else if (event === 'complete') {
      handlers.onComplete?.(payload as unknown as EvalRunSummary);
    } else if (event === 'error') {
      handlers.onError?.(String(payload.error ?? 'Evaluation failed'));
    }
  });
}
