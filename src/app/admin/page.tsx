import { notFound, redirect } from "next/navigation";
import {
  getPlatformOverview,
  listPlatformTrail,
  recordPlatformAccess,
} from "@/features/admin/queries";
import { createClient } from "@/lib/supabase/server";

/**
 * Platform admin dashboard (PLAN milestone 6, brief §7.2) — read-only.
 *
 * Two gates, in order: the proxy already demands a session for /admin/*,
 * and `platform_overview` answers 42501 for anyone without a
 * `platform_admins` row, which this page turns into a plain 404 so the
 * surface is invisible rather than enticing. Every successful view appends
 * to `platform_audit_logs` — the milestone's "access audited" gate — and
 * the same trail is rendered at the bottom of the page.
 *
 * No mutation lives here: the platform admin reads the fleet, it does not
 * operate on tenants. Destructive ops stay in SQL, deliberately.
 */
export default async function PlatformAdminPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const overview = await getPlatformOverview(supabase);
  if (!overview) notFound();

  // Best-effort append about this very view (a failure is logged, never
  // fatal — the trail is evidence, not a gate on reading the dashboard).
  await recordPlatformAccess(supabase, "admin.view", { path: "/admin" });
  const trail = await listPlatformTrail(supabase);

  const stats = [
    { label: "Organizations", value: overview.organizations },
    { label: "Members", value: overview.members },
    { label: "Active clients", value: overview.active_clients },
    { label: "Invoices", value: overview.invoices },
    { label: "Pro organizations", value: overview.pro_organizations },
    { label: "Past due subscriptions", value: overview.past_due_subscriptions },
    { label: "Active share links", value: overview.active_share_links },
  ];

  return (
    <main className="mx-auto max-w-4xl space-y-8 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Platform admin</h1>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          Read-only overview across every tenant. Views of this page are
          recorded in the access trail below.
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {stats.map((stat) => (
          <div
            key={stat.label}
            className="rounded-lg border border-zinc-200 px-4 py-3 dark:border-zinc-800"
          >
            <dt className="text-xs uppercase tracking-wide text-zinc-500">
              {stat.label}
            </dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">
              {stat.value}
            </dd>
          </div>
        ))}
      </dl>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Newest organizations</h2>
        {overview.recent_organizations.length === 0 ? (
          <p className="text-sm text-zinc-500">No organizations yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {overview.recent_organizations.map((org) => (
              <li
                key={org.slug}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
              >
                <span className="min-w-0 truncate">
                  {org.name}
                  <span className="ml-2 font-mono text-xs text-zinc-500">
                    /{org.slug}
                  </span>
                </span>
                <span className="shrink-0 text-xs uppercase tracking-wide text-zinc-500">
                  {org.plan}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Access trail</h2>
        {trail.length === 0 ? (
          <p className="text-sm text-zinc-500">No recorded views yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {trail.map((row) => (
              <li
                key={row.id}
                className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
              >
                <span className="min-w-0 truncate">
                  {row.profiles?.display_name ?? "Unknown user"}
                  <span className="ml-2 font-mono text-xs text-zinc-500">
                    {row.action}
                  </span>
                </span>
                <time
                  className="shrink-0 text-xs text-zinc-500"
                  dateTime={row.created_at}
                >
                  {new Date(row.created_at).toLocaleString("en-GB")}
                </time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
