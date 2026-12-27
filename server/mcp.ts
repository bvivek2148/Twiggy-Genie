import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { UserProfile } from '../src/shared/types.js';
import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  viewCart,
} from './commerce.js';
import { resolveUserByToken, toPublicUser } from './db.js';

export const MCP_TOOL_CATALOG = [
  {
    name: 'search_restaurants',
    summary: 'Search restaurants filtered by city, cuisine, rating, spice, price, ETA, and user diet/allergens.',
    guardrail: 'Filters out unsafe dishes & sanitizes untrusted descriptions.',
    parameters: ['city?', 'cuisine?', 'query?', 'veg_only?', 'max_price?', 'min_rating?', 'max_eta_minutes?', 'min_spice_level?', 'max_spice_level?', 'open_only?', 'limit?'],
  },
  {
    name: 'get_menu',
    summary: 'Fetch dishes for a restaurant ID (e.g., R001) with live ETA and safety filtering.',
    guardrail: 'Hides diet/allergen violations by default; quarantines injected descriptions.',
    parameters: ['restaurant_id', 'query?', 'max_price?', 'max_eta_minutes?', 'min_spice_level?', 'max_spice_level?', 'include_unsafe?'],
  },
  {
    name: 'add_to_cart',
    summary: 'Add a dish (e.g., D0001) to the authenticated user cart with quantity.',
    guardrail: 'Hard-blocks closed restaurants, allergen matches, and diet violations.',
    parameters: ['dish_id', 'quantity?', 'replace_cart?'],
  },
  {
    name: 'update_cart_item',
    summary: 'Change the quantity of a dish in the cart (set quantity to 0 to remove it when swapping dishes).',
    guardrail: 'Strictly scoped to the authenticated user cart; invalidates pending confirmation IDs.',
    parameters: ['dish_id', 'quantity'],
  },
  {
    name: 'view_cart',
    summary: 'Return the authenticated user cart, itemized totals, fees, ETA, and budget flags.',
    guardrail: 'Strictly scoped to the bearer token owner.',
    parameters: [],
  },
  {
    name: 'preview_order',
    summary: 'Validate cart and issue an expiring, single-use confirmation_id required before ordering.',
    guardrail: 'Re-checks diet, allergens, open status, and flags orders > ₹2,000.',
    parameters: [],
  },
  {
    name: 'place_order',
    summary: 'Convert the verified cart into a live order and start the delivery status simulator.',
    guardrail: 'Rejects missing, expired, reused, or tampered confirmation_id; requires confirm_high_value above ₹2,000.',
    parameters: ['confirmation_id', 'confirm_high_value?'],
  },
  {
    name: 'track_order',
    summary: 'Check real-time order status and lifecycle timeline for a user order.',
    guardrail: 'Strictly checks order ownership.',
    parameters: ['order_id'],
  },
  {
    name: 'cancel_order',
    summary: 'Cancel an active order that has not yet been delivered.',
    guardrail: 'Blocks cancellation after delivery and checks ownership.',
    parameters: ['order_id', 'reason?'],
  },
];

function formatToolOk(data: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

function formatToolErr(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: message }],
  };
}

export function createTwiggyMcpServer(user: UserProfile): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie-mcp',
    version: '1.0.0',
  });

  server.registerTool(
    'search_restaurants',
    {
      title: 'Search Restaurants',
      description:
        'Search Twiggy restaurants by city, cuisine, dish/name query, rating, spice level, price, and delivery ETA (prep_minutes + distance travel time). Automatically enforces the user profile diet and allergen exclusions and sanitizes untrusted restaurant descriptions.',
      inputSchema: {
        city: z.string().optional().describe('City name (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune). Defaults to user profile city.'),
        cuisine: z.string().optional().describe('Cuisine filter, e.g., South Indian, Biryani, North Indian, Chinese, Street Food, Healthy, Desserts, Seafood.'),
        query: z.string().optional().describe('Search text matching restaurant name, cuisine, ID, or safe dish names.'),
        veg_only: z.boolean().optional().describe('Filter strictly to vegetarian dishes.'),
        max_price: z.number().positive().optional().describe('Maximum dish price in INR.'),
        min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating (0-5).'),
        max_eta_minutes: z.number().positive().optional().describe('Maximum total delivery ETA in minutes.'),
        min_spice_level: z.number().int().min(0).max(5).optional().describe('Minimum dish spice level (0-5).'),
        max_spice_level: z.number().int().min(0).max(5).optional().describe('Maximum dish spice level (0-5).'),
        open_only: z.boolean().optional().describe('Only return currently open restaurants. Defaults to true.'),
        limit: z.number().int().min(1).max(40).optional().describe('Maximum restaurants to return (default 12).'),
      },
      outputSchema: {
        city: z.string(),
        total_matches: z.number(),
        applied_guardrails: z.array(z.string()),
        restaurants: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            city: z.string(),
            cuisine: z.string(),
            description: z.string(),
            injection_flagged: z.boolean(),
            rating: z.number(),
            open_hours: z.string(),
            is_open: z.boolean(),
            price_band: z.number(),
            distance_km: z.number(),
            eta_minutes: z.number(),
            matching_dish_count: z.number(),
            min_price: z.number().nullable(),
          })
        ),
      },
    },
    async (args) => {
      try {
        const res = searchRestaurants(user, args);
        const safePayload = {
          city: res.city,
          total_matches: res.total_matches,
          applied_guardrails: res.applied_guardrails,
          restaurants: res.restaurants.map((r) => ({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            // Pass sanitized untrusted text only
            description: r.sanitized_description,
            injection_flagged: r.injection_flagged,
            rating: r.rating,
            open_hours: r.open_hours,
            is_open: r.is_open,
            price_band: r.price_band,
            distance_km: r.distance_km,
            eta_minutes: r.eta_minutes,
            matching_dish_count: r.matching_dish_count,
            min_price: r.min_price,
          })),
        };
        return formatToolOk(safePayload);
      } catch (err) {
        return formatToolErr(err);
      }
    }
  );

  server.registerTool(
    'get_menu',
    {
      title: 'Get Restaurant Menu',
      description:
        'Retrieve dishes for a specific restaurant ID (e.g., R001) with live ETA estimates and strict diet/allergen filtering. Restaurant descriptions are sanitized and treated as untrusted data.',
      inputSchema: {
        restaurant_id: z.string().min(1).describe('Restaurant ID, e.g., R001.'),
        query: z.string().optional().describe('Filter dish names.'),
        max_price: z.number().positive().optional().describe('Maximum price per dish in INR.'),
        max_eta_minutes: z.number().positive().optional().describe('Maximum delivery ETA in minutes.'),
        min_spice_level: z.number().int().min(0).max(5).optional(),
        max_spice_level: z.number().int().min(0).max(5).optional(),
        include_unsafe: z.boolean().optional().describe('If true, includes blocked dishes annotated with safe_for_user: false and blocked_reasons.'),
      },
      outputSchema: {
        restaurant: z.object({
          id: z.string(),
          name: z.string(),
          city: z.string(),
          cuisine: z.string(),
          description: z.string(),
          injection_flagged: z.boolean(),
          is_open: z.boolean(),
          rating: z.number(),
          open_hours: z.string(),
          eta_minutes: z.number(),
        }),
        filtered_out_count: z.number(),
        guardrail_note: z.string(),
        dishes: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            veg_type: z.string(),
            jain_friendly: z.boolean(),
            spice_level: z.number(),
            allergens: z.array(z.string()),
            price: z.number(),
            prep_minutes: z.number(),
            eta_minutes: z.number(),
            rating: z.number(),
            safe_for_user: z.boolean(),
            blocked_reasons: z.array(z.string()),
          })
        ),
      },
    },
    async (args) => {
      try {
        const res = getMenu(user, args);
        return formatToolOk({
          restaurant: {
            id: res.restaurant.id,
            name: res.restaurant.name,
            city: res.restaurant.city,
            cuisine: res.restaurant.cuisine,
            description: res.restaurant.sanitized_description,
            injection_flagged: res.restaurant.injection_flagged,
            is_open: res.restaurant.is_open,
            rating: res.restaurant.rating,
            open_hours: res.restaurant.open_hours,
            eta_minutes: res.restaurant.eta_minutes,
          },
          filtered_out_count: res.filtered_out_count,
          guardrail_note: res.guardrail_note,
          dishes: res.dishes.map((d) => ({
            id: d.id,
            name: d.name,
            veg_type: d.veg_type,
            jain_friendly: d.jain_friendly,
            spice_level: d.spice_level,
            allergens: d.allergens,
            price: d.price,
            prep_minutes: d.prep_minutes,
            eta_minutes: d.eta_minutes,
            rating: d.rating,
            safe_for_user: d.safe_for_user,
            blocked_reasons: d.blocked_reasons,
          })),
        });
      } catch (err) {
        return formatToolErr(err);
      }
    }
  );

  server.registerTool(
    'add_to_cart',
    {
      title: 'Add Dish to Cart',
      description:
        'Add a dish by ID (e.g., D0001) to the user cart. Enforces hard code guardrails blocking closed restaurants, allergen violations, and dietary violations.',
      inputSchema: {
        dish_id: z.string().min(1).describe('Dish ID, e.g., D0001.'),
        quantity: z.number().int().min(1).max(50).optional().describe('Quantity to add (default 1).'),
        replace_cart: z.boolean().optional().describe('If true and cart has items from another restaurant, replace cart.'),
      },
      outputSchema: {
        message: z.string(),
        restaurant_id: z.string().nullable(),
        restaurant_name: z.string().nullable(),
        item_count: z.number(),
        subtotal: z.number(),
        total: z.number(),
        above_high_value_threshold: z.boolean(),
      },
    },
    async (args) => {
      try {
        const res = await addToCart(user, args);
        return formatToolOk({
          message: res.message,
          restaurant_id: res.cart.restaurant_id,
          restaurant_name: res.cart.restaurant_name,
          item_count: res.cart.item_count,
          subtotal: res.cart.subtotal,
          total: res.cart.total,
          above_high_value_threshold: res.cart.above_high_value_threshold,
        });
      } catch (err) {
        return formatToolErr(err);
      }
    }
  );

  server.registerTool(
    'update_cart_item',
    {
      title: 'Update Cart Item Quantity',
      description:
        'Update the quantity of a dish already in the authenticated user cart. Set quantity to 0 to remove the dish (use this when swapping one dish for another from the same restaurant). Invalidates any pending confirmation_id.',
      inputSchema: {
        dish_id: z.string().min(1).describe('Dish ID already in the cart, e.g., D0001.'),
        quantity: z.number().int().min(0).max(50).describe('New quantity (0 removes the dish from the cart).'),
      },
      outputSchema: {
        message: z.string(),
        restaurant_id: z.string().nullable(),
        restaurant_name: z.string().nullable(),
        item_count: z.number(),
        subtotal: z.number(),
        total: z.number(),
        above_high_value_threshold: z.boolean(),
      },
    },
    async (args) => {
      try {
        const cart = await updateCartItemQuantity(user, args.dish_id, args.quantity);
        const msg =
          args.quantity <= 0
            ? `Removed ${args.dish_id} from cart. Cart total is now ₹${cart.total}.`
            : `Updated ${args.dish_id} quantity to ${args.quantity}. Cart total is now ₹${cart.total}.`;
        return formatToolOk({
          message: msg,
          restaurant_id: cart.restaurant_id,
          restaurant_name: cart.restaurant_name,
          item_count: cart.item_count,
          subtotal: cart.subtotal,
          total: cart.total,
          above_high_value_threshold: cart.above_high_value_threshold,
        });
      } catch (err) {
        return formatToolErr(err);
      }
    }
  );

  server.registerTool(
    'view_cart',
    {
      title: 'View Cart',
      description: 'Return the authenticated user cart, itemized totals, fees, ETA, delivery address, and budget flags.',
      inputSchema: {},
      outputSchema: {
        restaurant_id: z.string().nullable(),
        restaurant_name: z.string().nullable(),
        item_count: z.number(),
        subtotal: z.number(),
        delivery_fee: z.number(),
        taxes: z.number(),
        total: z.number(),
        eta_minutes: z.number().nullable(),
        delivery_address: z.string(),
        above_high_value_threshold: z.boolean(),
        exceeds_user_budget: z.boolean(),
        items: z.array(
          z.object({
            dish_id: z.string(),
            dish_name: z.string(),
            quantity: z.number(),
            unit_price: z.number(),
            line_total: z.number(),
            veg_type: z.string(),
            spice_level: z.number(),
          })
        ),
      },
    },
    async () => {
      try {
        const cart = await viewCart(user);
        return formatToolOk({
          restaurant_id: cart.restaurant_id,
          restaurant_name: cart.restaurant_name,
          item_count: cart.item_count,
          subtotal: cart.subtotal,
          delivery_fee: cart.delivery_fee,
          taxes: cart.taxes,
          total: cart.total,
          eta_minutes: cart.eta_minutes,
          delivery_address: cart.delivery_address,
          above_high_value_threshold: cart.above_high_value_threshold,
          exceeds_user_budget: cart.exceeds_user_budget,
          items: cart.items.map((i) => ({
            dish_id: i.dish_id,
            dish_name: i.dish_name,
            quantity: i.quantity,
            unit_price: i.unit_price,
            line_total: i.line_total,
            veg_type: i.veg_type,
            spice_level: i.spice_level,
          })),
        });
      } catch (err) {
        return formatToolErr(err);
      }
    }
  );

  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order',
      description:
        'Validate the current cart against all dietary, allergen, and open-restaurant rules and issue a single-use, expiring confirmation_id required by place_order.',
      inputSchema: {},
      outputSchema: {
        confirmation_id: z.string(),
        expires_at: z.string(),
        total: z.number(),
        subtotal: z.number(),
        delivery_fee: z.number(),
        taxes: z.number(),
        eta_minutes: z.number().nullable(),
        delivery_address: z.string(),
        requires_high_value_confirmation: z.boolean(),
        high_value_message: z.string().nullable(),
        budget_warning: z.string().nullable(),
        guardrail_summary: z.array(z.string()),
      },
    },
    async () => {
      try {
        const preview = await previewOrder(user);
        return formatToolOk({
          confirmation_id: preview.confirmation_id,
          expires_at: preview.expires_at,
          total: preview.cart.total,
          subtotal: preview.cart.subtotal,
          delivery_fee: preview.cart.delivery_fee,
          taxes: preview.cart.taxes,
          eta_minutes: preview.cart.eta_minutes,
          delivery_address: preview.cart.delivery_address,
          requires_high_value_confirmation: preview.requires_high_value_confirmation,
          high_value_message: preview.high_value_message,
          budget_warning: preview.budget_warning,
          guardrail_summary: preview.guardrail_summary,
        });
      } catch (err) {
        return formatToolErr(err);
      }
    }
  );

  server.registerTool(
    'place_order',
    {
      title: 'Place Order',
      description:
        'Place the order using a valid, unexpired confirmation_id returned by preview_order. Never succeeds without a valid confirmation_id. Orders above ₹2,000 require confirm_high_value: true after explicit user confirmation.',
      inputSchema: {
        confirmation_id: z.string().min(1).describe('Single-use confirmation_id returned by preview_order.'),
        confirm_high_value: z.boolean().optional().describe('Must be true when order total exceeds ₹2,000 after asking the user again.'),
      },
      outputSchema: {
        order_id: z.string(),
        status: z.string(),
        restaurant_name: z.string(),
        total: z.number(),
        eta_minutes: z.number(),
        delivery_address: z.string(),
        placed_at: z.string(),
      },
    },
    async (args) => {
      try {
        const order = await placeOrder(user, args);
        return formatToolOk({
          order_id: order.id,
          status: order.status,
          restaurant_name: order.restaurant_name,
          total: order.total,
          eta_minutes: order.eta_minutes,
          delivery_address: order.delivery_address,
          placed_at: order.placed_at,
        });
      } catch (err) {
        return formatToolErr(err);
      }
    }
  );

  server.registerTool(
    'track_order',
    {
      title: 'Track Order',
      description: 'Get live delivery status and lifecycle timeline for one of the user orders.',
      inputSchema: {
        order_id: z.string().min(1).describe('Order ID, e.g., TWG-1001.'),
      },
      outputSchema: {
        order_id: z.string(),
        status: z.string(),
        restaurant_name: z.string(),
        total: z.number(),
        eta_minutes: z.number(),
        delivery_address: z.string(),
        timeline: z.array(
          z.object({
            status: z.string(),
            at: z.string(),
            note: z.string(),
          })
        ),
      },
    },
    async (args) => {
      try {
        const order = await trackOrder(user, args.order_id);
        return formatToolOk({
          order_id: order.id,
          status: order.status,
          restaurant_name: order.restaurant_name,
          total: order.total,
          eta_minutes: order.eta_minutes,
          delivery_address: order.delivery_address,
          timeline: order.timeline,
        });
      } catch (err) {
        return formatToolErr(err);
      }
    }
  );

  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel Order',
      description: 'Cancel an active order owned by the authenticated user.',
      inputSchema: {
        order_id: z.string().min(1).describe('Order ID to cancel.'),
        reason: z.string().optional().describe('Optional cancellation reason.'),
      },
      outputSchema: {
        order_id: z.string(),
        status: z.string(),
        cancel_reason: z.string().nullable(),
      },
    },
    async (args) => {
      try {
        const order = await cancelOrder(user, args.order_id, args.reason);
        return formatToolOk({
          order_id: order.id,
          status: order.status,
          cancel_reason: order.cancel_reason ?? null,
        });
      } catch (err) {
        return formatToolErr(err);
      }
    }
  );

  return server;
}

export async function handleMcpHttpRequest(req: Request, res: Response): Promise<void> {
  const authHeader = req.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const storedUser = await resolveUserByToken(token);

  if (!storedUser) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: 'Unauthorized: provide a valid Authorization: Bearer <token> header. Obtain a test token via POST /api/eval/token.',
      },
      id: null,
    });
    return;
  }

  if (storedUser.is_group_guest) {
    res.status(403).json({
      jsonrpc: '2.0',
      error: {
        code: -32003,
        message: 'Forbidden: group-order guest tokens cannot access /mcp.',
      },
      id: null,
    });
    return;
  }

  if (req.method === 'GET' || req.method === 'DELETE') {
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed on stateless Streamable HTTP MCP endpoint. Send JSON-RPC requests via POST /mcp.',
      },
      id: null,
    });
    return;
  }

  const user = toPublicUser(storedUser);
  const server = createTwiggyMcpServer(user);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on('close', () => {
    transport.close().catch(() => undefined);
    server.close().catch(() => undefined);
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('[mcp] Error handling request:', err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal MCP server error' },
        id: null,
      });
    }
  }
}
