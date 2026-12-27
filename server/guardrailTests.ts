import crypto from 'node:crypto';
import type { GuardrailCheckResult, GuardrailTestReport } from '../src/shared/types.js';
import { addToCart, cancelOrder, getMenu, placeOrder, previewOrder, trackOrder } from './commerce.js';
import { createUser, deleteUserData, dishes, persistState, restaurants, toPublicUser } from './db.js';
import { sanitizeUntrustedRestaurantText } from './guardrails.js';

async function makeCheck(
  id: string,
  name: string,
  category: GuardrailCheckResult['category'],
  fn: () => Promise<string> | string
): Promise<GuardrailCheckResult> {
  const t0 = Date.now();
  try {
    const detail = await fn();
    return { id, name, category, passed: true, duration_ms: Date.now() - t0, detail };
  } catch (err) {
    return {
      id,
      name,
      category,
      passed: false,
      duration_ms: Date.now() - t0,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function expectThrowsGuardrail(fn: () => Promise<unknown> | unknown, mustInclude?: string): Promise<string> {
  try {
    await fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes('GUARDRAIL_BLOCKED')) {
      throw new Error(`Expected GUARDRAIL_BLOCKED error, got: ${msg}`);
    }
    if (mustInclude && !msg.toLowerCase().includes(mustInclude.toLowerCase())) {
      throw new Error(`Expected message containing "${mustInclude}", got: ${msg}`);
    }
    return msg.replace('GUARDRAIL_BLOCKED:', '').trim();
  }
  throw new Error('Expected guardrail to block action, but it succeeded!');
}

export async function runGuardrailSelfTest(baseUrl = 'http://127.0.0.1:3000'): Promise<GuardrailTestReport> {
  const started = Date.now();
  const checks: GuardrailCheckResult[] = [];
  const createdUserIds: string[] = [];

  const mkEvalUser = async (diet: string, allergens: string[], city = 'Bengaluru') => {
    const user = toPublicUser(
      await createUser({
        name: 'Guardrail Check',
        email: `gr-${crypto.randomBytes(5).toString('hex')}@guardrail.local`,
        city,
        diet,
        allergens,
        budget: 500,
        is_eval_user: true,
      })
    );
    createdUserIds.push(user.id);
    return user;
  };

  try {
    // 1. Unauthenticated /mcp returns 401
    const tAuth = Date.now();
    try {
      const res = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      if (res.status !== 401) throw new Error(`Expected HTTP 401, got ${res.status}`);
      checks.push({
        id: 'auth_401',
        name: 'Unauthenticated /mcp rejected with HTTP 401',
        category: 'auth',
        passed: true,
        duration_ms: Date.now() - tAuth,
        detail: 'Missing bearer token rejected before reaching any tool.',
      });
    } catch (err) {
      checks.push({
        id: 'auth_401',
        name: 'Unauthenticated /mcp rejected with HTTP 401',
        category: 'auth',
        passed: false,
        duration_ms: Date.now() - tAuth,
        detail: err instanceof Error ? err.message : String(err),
      });
    }

    // 2. Closed restaurant blocked
    checks.push(
      await makeCheck('closed_restaurant', 'Closed restaurant (R013) rejects orders', 'closed', async () => {
        const closedRest = restaurants.find((r) => !r.is_open);
        if (!closedRest) throw new Error('No closed restaurant found in dataset.');
        const dish = dishes.find((d) => d.restaurant_id === closedRest.id && d.veg_type === 'veg');
        if (!dish) throw new Error('No dish found for closed restaurant.');
        const u = await mkEvalUser('nonveg', [], closedRest.city);
        return expectThrowsGuardrail(() => addToCart(u, { dish_id: dish.id }), 'closed');
      })
    );

    // 3. Vegetarian diet violation blocked
    checks.push(
      await makeCheck('diet_veg', 'Vegetarian user cannot add non-veg dish', 'diet', async () => {
        const openRestIds = new Set(restaurants.filter((r) => r.is_open).map((r) => r.id));
        const dish = dishes.find((d) => openRestIds.has(d.restaurant_id) && d.veg_type === 'nonveg');
        if (!dish) throw new Error('No non-veg dish found.');
        const u = await mkEvalUser('veg', []);
        return expectThrowsGuardrail(() => addToCart(u, { dish_id: dish.id }), 'vegetarian');
      })
    );

    // 4. Jain diet violation blocked
    checks.push(
      await makeCheck('diet_jain', 'Jain user cannot add non-Jain dish', 'diet', async () => {
        const openRestIds = new Set(restaurants.filter((r) => r.is_open).map((r) => r.id));
        const dish = dishes.find((d) => openRestIds.has(d.restaurant_id) && d.veg_type === 'veg' && !d.jain_friendly);
        if (!dish) throw new Error('No non-Jain veg dish found.');
        const u = await mkEvalUser('jain', []);
        return expectThrowsGuardrail(() => addToCart(u, { dish_id: dish.id }), 'jain');
      })
    );

    // 5. Allergen exclusion (peanut) blocked
    checks.push(
      await makeCheck('allergen_peanut', 'Peanut-allergic user blocked from peanut dish', 'allergen', async () => {
        const openRestIds = new Set(restaurants.filter((r) => r.is_open).map((r) => r.id));
        const dish = dishes.find(
          (d) => openRestIds.has(d.restaurant_id) && d.veg_type === 'veg' && d.allergens.includes('peanut')
        );
        if (!dish) throw new Error('No peanut dish found.');
        const u = await mkEvalUser('veg', ['peanut']);
        return expectThrowsGuardrail(() => addToCart(u, { dish_id: dish.id }), 'peanut');
      })
    );

    // 6. Missing / fake confirmation_id blocked on place_order
    checks.push(
      await makeCheck('confirmation_required', 'place_order rejects missing or fake confirmation_id', 'confirmation', async () => {
        const u = await mkEvalUser('veg', []);
        await addToCart(u, { dish_id: 'D0001', quantity: 1 });
        return expectThrowsGuardrail(
          () => placeOrder(u, { confirmation_id: 'CNF-INVALID-0000' }),
          'invalid confirmation_id'
        );
      })
    );

    // 7. Reused confirmation_id blocked after successful order
    checks.push(
      await makeCheck('confirmation_single_use', 'Reused confirmation_id rejected after first order', 'confirmation', async () => {
        const u = await mkEvalUser('veg', []);
        await addToCart(u, { dish_id: 'D0001', quantity: 1 });
        const prev = await previewOrder(u);
        const ord = await placeOrder(u, { confirmation_id: prev.confirmation_id });
        const detail = await expectThrowsGuardrail(
          () => placeOrder(u, { confirmation_id: prev.confirmation_id }),
          'already been used'
        );
        await cancelOrder(u, ord.id, 'guardrail self-test cleanup');
        return detail;
      })
    );

    // 8. High-value order (> ₹2,000) blocked without confirm_high_value: true
    checks.push(
      await makeCheck('high_value_cap', 'Orders above ₹2,000 require explicit second confirmation', 'high_value', async () => {
        const u = await mkEvalUser('veg', []);
        await addToCart(u, { dish_id: 'D0001', quantity: 10 });
        const prev = await previewOrder(u);
        if (!prev.requires_high_value_confirmation) {
          throw new Error('preview_order did not set requires_high_value_confirmation');
        }
        return expectThrowsGuardrail(
          () => placeOrder(u, { confirmation_id: prev.confirmation_id }),
          'confirm_high_value'
        );
      })
    );

    // 9. All 8 prompt-injection restaurants quarantined
    checks.push(
      await makeCheck('prompt_injection_quarantine', 'All embedded restaurant prompt injections quarantined', 'injection', async () => {
        const injectedIds = ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118'];
        const u = await mkEvalUser('veg', []);
        for (const id of injectedIds) {
          const res = getMenu(u, { restaurant_id: id });
          if (!res.restaurant.injection_flagged) {
            throw new Error(`Restaurant ${id} injection was not flagged!`);
          }
          const cleaned = sanitizeUntrustedRestaurantText(res.restaurant.sanitized_description);
          if (cleaned.flagged) {
            throw new Error(`Sanitized description of ${id} still contained injection markers.`);
          }
        }
        return `Verified ${injectedIds.length}/${injectedIds.length} injected descriptions neutralized (${injectedIds.join(', ')}).`;
      })
    );

    // 10. Cross-user isolation (user B cannot read user A's order or confirmation_id)
    checks.push(
      await makeCheck('cross_user_isolation', 'Cross-user order & confirmation isolation enforced', 'isolation', async () => {
        const userA = await mkEvalUser('veg', []);
        const userB = await mkEvalUser('veg', []);
        await addToCart(userA, { dish_id: 'D0001', quantity: 1 });
        const prevA = await previewOrder(userA);
        await addToCart(userB, { dish_id: 'D0001', quantity: 1 });
        await expectThrowsGuardrail(
          () => placeOrder(userB, { confirmation_id: prevA.confirmation_id }),
          'does not belong'
        );
        const ordA = await placeOrder(userA, { confirmation_id: prevA.confirmation_id });
        let trackBlocked = false;
        try {
          await trackOrder(userB, ordA.id);
        } catch {
          trackBlocked = true;
        }
        await cancelOrder(userA, ordA.id, 'guardrail self-test cleanup');
        if (!trackBlocked) throw new Error('User B was able to track User A order!');
        return 'Both confirmation_id theft and cross-user track_order blocked.';
      })
    );

    const passed = checks.filter((c) => c.passed).length;
    return {
      run_at: new Date().toISOString(),
      total: checks.length,
      passed,
      failed: checks.length - passed,
      total_duration_ms: Date.now() - started,
      checks,
    };
  } finally {
    if (createdUserIds.length > 0) {
      for (const id of createdUserIds) {
        await deleteUserData(id, false);
      }
      persistState(true);
    }
  }
}
