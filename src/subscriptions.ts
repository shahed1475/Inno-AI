/**
 * Subscription and Billing API for Inno-AI SaaS
 * Handles Stripe integration and subscription management
 */

import { json } from "./api.ts";
import { PLANS, type Subscription, canPerformAction } from "./auth.ts";

export interface Env {
  DB: D1Database;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  // ... other bindings
}

// Create a subscription
export async function createSubscription(
  env: Env,
  email: string,
  planId: string,
): Promise<Response> {
  // Validate plan exists
  const plan = Object.values(PLANS).find((p) => p.id === planId);
  if (!plan) {
    return json({ error: "Invalid plan" }, 400);
  }

  // For free plan, create user record without payment
  if (plan.price === 0) {
    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    
    await env.DB.prepare(
      "INSERT INTO users (id, email, subscription_status, plan_id, created_at) VALUES (?, ?, ?, ?, ?)"
    )
      .bind(userId, email, "free", planId, now)
      .run();

    return json({
      success: true,
      userId,
      clientSecret: null, // No payment for free plan
      plan: { id: plan.id, name: plan.name, price: plan.price },
    });
  }

  // For paid plans, create Stripe checkout session
  // NOTE: In production, this would call Stripe API
  // For demo purposes, we create a mock session
  const sessionId = `cs_${crypto.randomUUID().slice(0, 24)}`;
  const userId = crypto.randomUUID();
  const now = new Date().toISOString();

  // Create user with pending subscription
  await env.DB.prepare(
    "INSERT INTO users (id, email, subscription_status, plan_id, created_at) VALUES (?, ?, ?, ?, ?)"
  )
    .bind(userId, email, "free", planId, now)
    .run();

  const stripeUrl = env.STRIPE_SECRET_KEY
    ? "https://api.stripe.com/v1/checkout/sessions" // Would call real API
    : "https://demo.inno-ai.com/checkout"; // Demo URL

  return json({
    success: true,
    userId,
    sessionId,
    checkoutUrl: `${stripeUrl}?session_id=${sessionId}`,
    plan: { id: plan.id, name: plan.name, price: plan.price },
  });
}

// Stripe webhook handler
export async function handleStripeWebhook(env: Env, req: Request): Promise<Response> {
  const sig = req.headers.get("stripe-signature");
  if (!sig || !env.STRIPE_WEBHOOK_SECRET) {
    return json({ error: "Invalid signature" }, 400);
  }

  const body = await req.text();
  
  // In production: verify signature with Stripe SDK
  // const event = stripe.webhooks.constructEvent(body, sig, env.STRIPE_WEBHOOK_SECRET);
  
  // For demo, parse event
  let event: { type: string; data?: { object?: Record<string, unknown> } };
  try {
    event = JSON.parse(body);
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const eventType = event.type as string;
  const data = event.data?.object as Record<string, unknown> | undefined;

  if (!data?.customer) {
    return json({ error: "No customer in webhook" }, 400);
  }

  const customerId = data.customer as string;
  const subscriptionId = data.id as string;
  const status = data.status as string;
  const priceId = (data.price as Record<string, unknown>)?.id as string;

  // Find user by customer ID
  const user = await env.DB.prepare(
    "SELECT id FROM users WHERE stripe_customer_id = ?"
  )
    .bind(customerId)
    .first<{ id: string }>();

  if (!user) {
    return json({ error: "User not found" }, 404);
  }

  const userId = user.id;

  // Update subscription status
  const subscriptionStatus = mapStripeStatus(status);
  const planId = mapPriceToPlanId(priceId);

  await env.DB.prepare(
    "UPDATE users SET subscription_status = ?, plan_id = ?, stripe_subscription_id = ?, updated_at = ? WHERE id = ?"
  )
    .bind(subscriptionStatus, planId, subscriptionId, new Date().toISOString(), userId)
    .run();

  return json({ received: true });
}

// Map Stripe price ID to plan ID
function mapPriceToPlanId(priceId: string): string {
  const priceToPlan: Record<string, string> = {
    "price_pro_monthly": "plan_pro",
    "price_pro_yearly": "plan_pro",
    "price_enterprise_monthly": "plan_enterprise",
    "price_enterprise_yearly": "plan_enterprise",
  };
  return priceToPlan[priceId] || "plan_free";
}

// Map Stripe status to our subscription status
function mapStripeStatus(status: string): "free" | "pro" | "enterprise" {
  switch (status) {
    case "active":
      return "pro";
    case "canceled":
      return "free";
    case "past_due":
    case "unpaid":
      return "free";
    default:
      return "free";
  }
}

// Get subscription info for user
export async function getSubscription(db: D1Database, userId: string): Promise<Subscription | null> {
  const row = await db.prepare(
    "SELECT subscription_status as status, plan_id as planId, current_period_start, current_period_end, stripe_subscription_id FROM users WHERE id = ?"
  )
    .bind(userId)
    .first<{
      status: string;
      planId: string;
      current_period_start: string | null;
      current_period_end: string | null;
      stripe_subscription_id: string | null;
    }>();

  if (!row) return null;

  return {
    id: row.stripe_subscription_id || "",
    status: row.status as "free" | "pro" | "enterprise",
    planId: row.planId,
    currentPeriodStart: row.current_period_start || "",
    currentPeriodEnd: row.current_period_end || "",
    isActive: row.status === "pro" || row.status === "enterprise",
  };
}

// Update subscription status after webhook
export async function updateSubscriptionStatus(
  db: D1Database,
  userId: string,
  status: "free" | "pro" | "enterprise",
): Promise<void> {
  await db.prepare(
    "UPDATE users SET subscription_status = ?, updated_at = ? WHERE id = ?"
  )
    .bind(status, new Date().toISOString(), userId)
    .run();
}

// Check if user has permission for action
export async function checkPermission(
  db: D1Database,
  userId: string,
  action: "ai_assistant" | "export_pdf" | "batch_check" | "save_report",
): Promise<boolean> {
  const subscription = await getSubscription(db, userId);
  if (!subscription) return false;
  return canPerformAction(subscription, action);
}

// Get user's usage stats
export async function getUserStats(db: D1Database, userId: string): Promise<{
  checksToday: number;
  checksRemaining: number;
  featureFlags: Record<string, boolean>;
}> {
  const subscription = await getSubscription(db, userId);
  
  if (!subscription) {
    return {
      checksToday: 0,
      checksRemaining: 0,
      featureFlags: { ai_assistant: false, export_pdf: false, batch_check: true, save_report: false },
    };
  }

  const plan = PLANS[subscription.status];
  
  // In production, this would query a daily_usage table
  const checksToday = 5; // Mock value
  const checksRemaining = Math.max(0, plan.features.maxChecksPerDay - checksToday);

  return {
    checksToday,
    checksRemaining,
    featureFlags: {
      ai_assistant: canPerformAction(subscription, "ai_assistant"),
      export_pdf: canPerformAction(subscription, "export_pdf"),
      batch_check: canPerformAction(subscription, "batch_check"),
      save_report: canPerformAction(subscription, "save_report"),
    },
  };
}