import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { listAuditLogs, getOrgBySlug, getUserRole } from "@/features/orgs/queries";
import { createClient } from "@/lib/supabase/server";

/**
 * Audit viewer (PLAN milestone 6). Two deliberate gates:
 *
 *  - owner/admin only, and everyone else gets a 404 rather than a 403 —
 *    a plain member already learns nothing from hiding the page (RLS lets
 *    members read the trail), so the narrower product rule here is the
 *    milestone's "non-admins 404/403" and it leaks no existence either;
 *  - the trail itself is append-only in the database (no UPDATE/DELETE
 *    policies since Phase 2), so this page can only ever *read* history.
 */
export default async function AuditPage({
  params,
}: Readonly<{
  params: Promise<{ orgSlug: string }>;
}>) {
  const { orgSlug } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const org = await getOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  const role = await getUserRole(supabase, org.id);
  if (!role) redirect("/app");
  if (role !== "owner" && role !== "admin") notFound();

  const entries = await listAuditLogs(supabase, org.id);

  return (
    <main className="mx-auto max-w-2xl space-y-6">
      <nav className="text-sm text-zinc-500 dark:text-zinc-400">
        <Link href={`/app/${org.slug}`} className="hover:underline">
          ← {org.name}
        </Link>
      </nav>

      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Audit trail</h1>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          Every recorded change in {org.name}, newest first. The trail is
          append-only: rows cannot be edited or removed through the app.
        </p>
      </div>

      {entries.length === 0 ? (
        <p className="text-sm text-zinc-500">Nothing recorded yet.</p>
      ) : (
        <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
          {entries.map((entry) => {
            const detail = Object.entries(entry.metadata)
              .map(([key, value]) => `${key}: ${String(value)}`)
              .join(" · ");

            return (
              <li key={entry.id} className="px-4 py-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{entry.action}</span>
                  <time
                    className="text-xs text-zinc-500"
                    dateTime={entry.created_at}
                  >
                    {new Date(entry.created_at).toLocaleString("en-GB")}
                  </time>
                </div>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {entry.profiles?.display_name ?? "System"}
                  {entry.target_type && <> · {entry.target_type}</>}
                  {detail && <> · {detail}</>}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {entries.length === 50 && (
        <p className="text-xs text-zinc-500">
          Showing the 50 most recent events.
        </p>
      )}
    </main>
  );
}
