import { z } from "zod";
import { log } from "@/lib/logger";
import type { SupabaseServer } from "@/features/orgs/queries";

/**
 * Read side of the platform-admin surface (PLAN milestone 6). Everything
 * goes through the two definer doors created in migration 010 — the app's
 * own client is RLS-scoped, so it can never assemble platform-wide numbers
 * by itself, and `platform_admins` stays unreadable to it on purpose.
 *
 * `platform_overview` answers 42501 for everyone who is not a platform
 * administrator; that specific code becomes "not an admin" (page → 404)
 * while anything else still throws, so a transient failure never renders a
 * dashboard full of zeros.
 */

const recentOrg = z.object({
  slug: z.string(),
  name: z.string(),
  created_at: z.string(),
  plan: z.string(),
});

const overviewSchema = z.object({
  organizations: z.number(),
  members: z.number(),
  active_clients: z.number(),
  invoices: z.number(),
  pro_organizations: z.number(),
  past_due_subscriptions: z.number(),
  active_share_links: z.number(),
  recent_organizations: z.array(recentOrg),
});
export type PlatformOverview = z.infer<typeof overviewSchema>;

const trailRow = z.object({
  id: z.uuid(),
  action: z.string(),
  created_at: z.string(),
  profiles: z.object({ display_name: z.string().nullable() }).nullable(),
});
export type PlatformTrailRow = z.infer<typeof trailRow>;

/** The platform counts, or null when the caller is not a platform admin. */
export async function getPlatformOverview(
  supabase: SupabaseServer,
): Promise<PlatformOverview | null> {
  const { data, error } = await supabase.rpc("platform_overview");
  if (error) {
    if (error.code === "42501") return null;
    throw new Error(`getPlatformOverview: ${error.message}`);
  }
  return overviewSchema.parse(data);
}

/**
 * Append an access row about the caller. The INSERT policy itself rejects
 * anyone who is not a platform admin or is writing about someone else, so
 * this cannot be abused even if a caller reaches it.
 */
export async function recordPlatformAccess(
  supabase: SupabaseServer,
  action: string,
  metadata: Record<string, string> = {},
): Promise<void> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  const { error } = await supabase.from("platform_audit_logs").insert({
    user_id: user.id,
    action,
    metadata,
  });
  if (error) {
    log("error", "admin.access_write_failed", { action, error: error.message });
  }
}

/** Newest-first access trail (RLS: platform admins only). */
export async function listPlatformTrail(
  supabase: SupabaseServer,
  limit = 20,
): Promise<PlatformTrailRow[]> {
  const { data, error } = await supabase
    .from("platform_audit_logs")
    .select("id, action, created_at, profiles:user_id(display_name)")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`listPlatformTrail: ${error.message}`);
  return z.array(trailRow).parse(data);
}
