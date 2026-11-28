/**
 * Authentication and Authorization for Inno-AI SaaS
 * Uses Better Auth pattern adapted for Cloudflare Workers
 */

// User types and permissions
export type User = {
  id: string;
  email: string;
  createdAt: string;
  subscription: Subscription;
};

export type Subscription = {
  id: string;
  status: "free" | "pro" | "enterprise";
  planId: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  isActive: boolean;
};

// Plan definitions
export const PLANS = {
  free: {
    id: "plan_free",
    name: "Free",
    price: 0,
    currency: "USD",
    features: {
      maxChecksPerDay: 50,
      maxBatchSize: 10,
      saveReports: true,
      aiAssistant: false,
      exportPdf: false,
    },
  },
  pro: {
    id: "plan_pro",
    name: "Pro",
    price: 999, // $9.99 in cents
    currency: "USD",
    features: {
      maxChecksPerDay: 500,
      maxBatchSize: 50,
      saveReports: true,
      aiAssistant: true,
      exportPdf: true,
    },
  },
  enterprise: {
    id: "plan_enterprise",
    name: "Enterprise",
    price: 2999, // $29.99 in cents
    currency: "USD",
    features: {
      maxChecksPerDay: 5000,
      maxBatchSize: 200,
      saveReports: true,
      aiAssistant: true,
      exportPdf: true,
      customBranding: true,
      apiAccess: true,
    },
  },
} as const;

// Session management
export type Session = {
  id: string;
  userId: string;
  expiresAt: string;
};

// Permission check
export function canPerformAction(
  subscription: Subscription,
  action: "ai_assistant" | "export_pdf" | "batch_check" | "save_report",
): boolean {
  const plan = PLANS[subscription.status] as typeof PLANS.free;
  
  switch (action) {
    case "ai_assistant":
      return subscription.status === "pro" || subscription.status === "enterprise";
    case "export_pdf":
      return subscription.status === "pro" || subscription.status === "enterprise";
    case "batch_check":
      return plan.features.maxBatchSize >= 50;
    case "save_report":
      return plan.features.saveReports;
    default:
      return true;
  }
}

// Rate limiting
export class UsageTracker {
  private checksToday = 0;
  private lastReset = new Date().toISOString().split("T")[0]; // YYYY-MM-DD

  async checkQuota(userId: string, db: D1Database): Promise<{ allowed: boolean; remaining: number }> {
    const today = new Date().toISOString().split("T")[0];
    
    if (this.lastReset !== today) {
      this.checksToday = 0;
      this.lastReset = today;
    }
    
    const user = await db.prepare(
      "SELECT subscriptionStatus FROM users WHERE id = ?"
    ).bind(userId).first<{ subscriptionStatus: string }>();
    
    if (!user) {
      return { allowed: false, remaining: 0 };
    }
    
    const status = user.subscriptionStatus as keyof typeof PLANS;
    const limit = PLANS[status]?.features.maxChecksPerDay || 50;
    
    const allowed = this.checksToday < limit;
    return { allowed, remaining: limit - this.checksToday };
  }

  async incrementCheck(userId: string, db: D1Database): Promise<void> {
    // In a real implementation, this would update a daily_counter table
    // For now, we just track in memory
    this.checksToday++;
  }
}

// Create session token
export function createSessionToken(userId: string): string {
  const payload = {
    sub: userId,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600, // 1 hour
  };
  
  // In production, use proper JWT signing
  // For Cloudflare Workers, use: 
  // return await new JWSSigner(privateKey).sign(payload);
  const b = crypto.getRandomValues(new Uint8Array(32));
  const random = [...b].map((x) => (x % 36).toString(36)).join("");
  
  return `${userId}.${random}`;
}

// Verify session
export function verifySession(token: string): string | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    
    // In production, verify JWT signature
    // For now, just return the user ID
    return parts[0];
  } catch {
    return null;
  }
}

// Stripe webhook handler for subscription events
export type StripeWebhookEvent = {
  type:
    | "customer.subscription.created"
    | "customer.subscription.updated"
    | "customer.subscription.deleted";
  data: {
    object: {
      id: string;
      customer: string;
      status: string;
      current_period_start: number;
      current_period_end: number;
      price: {
        id: string;
        product: string;
      };
    };
  };
};

// Map Stripe status to our subscription status
export function mapStripeStatus(stripeStatus: string): "free" | "pro" | "enterprise" {
  switch (stripeStatus) {
    case "active":
      return "pro";
    case "cancelled":
    case "unpaid":
    case "past_due":
      return "free";
    default:
      return "free";
  }
}