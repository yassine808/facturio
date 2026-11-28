import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { FREE_ACTIVE_CLIENT_LIMIT } from "@/features/billing/config";
import {
  getActiveClientCount,
  getSubscription,
  getUsageCounts,
} from "@/features/billing/queries";
import { getOrgBySlug, getUserRole } from "@/features/orgs/queries";
import { createClient } from "@/lib/supabase/server";

/** One hint per plan state; a helper keeps the JSX free of nested ternaries. */
function clientLimitHint(isPro: boolean, atLimit: boolean): string {
  if (atLimit) return "Free limit reached — archive a client or upgrade to Pro.";
  if (isPro) return "unlimited on Pro";
  return `Free plan allows ${FREE_ACTIVE_CLIENT_LIMIT} active clients`;
}

/**
 * Usage page (PLAN milestone 6): every meter the plan touches, in one
 * place. Like billing it reads only RLS-scoped rows, so the numbers are
 * "what this org has of its own" — and like billing it shows the client
 * limit straight from the same trigger the database enforces, so the page
 * cannot disagree with what an insert will be allowed to do.
 */
export default async function UsagePage({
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

  const [subscription, activeClients, usage] = await Promise.all([
    getSubscription(supabase, org.id),
    getActiveClientCount(supabase, org.id),
    getUsageCounts(supabase, org.id),
  ]);

  const isPro = subscription?.plan === "pro";
  const atLimit = !isPro && activeClients >= FREE_ACTIVE_CLIENT_LIMIT;
  const limitHint = clientLimitHint(isPro, atLimit);

  const meters = [
    {
      label: "Active clients",
      value: isPro
        ? `${activeClients}`
        : `${activeClients} of ${FREE_ACTIVE_CLIENT_LIMIT}`,
      hint: limitHint,
      tone: atLimit,
    },
    { label: "Members", value: String(usage.members), hint: "people in this organization" },
    { label: "Invoices", value: String(usage.invoices), hint: "all statuses, drafts included" },
    {
      label: "Active share links",
      value: String(usage.activeShareLinks),
      hint: "issued, not revoked, not expired",
    },
  ];

  return (
    <main className="mx-auto max-w-2xl space-y-6">
      <nav className="text-sm text-zinc-500 dark:text-zinc-400">
        <Link href={`/app/${org.slug}`} className="hover:underline">
          ← {org.name}
        </Link>
      </nav>

      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Usage</h1>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          {org.name} is on the{" "}
          <span className="font-medium text-zinc-700 dark:text-zinc-200">
            {isPro ? "Pro" : "Free"}
          </span>{" "}
          plan.
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-3">
        {meters.map((meter) => (
          <div
            key={meter.label}
            className="rounded-lg border border-zinc-200 px-4 py-3 dark:border-zinc-800"
          >
            <dt className="text-xs uppercase tracking-wide text-zinc-500">
              {meter.label}
            </dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">
              {meter.value}
            </dd>
            <dd
              className={
                meter.tone
                  ? "text-xs text-amber-600 dark:text-amber-400"
                  : "text-xs text-zinc-500 dark:text-zinc-400"
              }
            >
              {meter.hint}
            </dd>
          </div>
        ))}
      </dl>

      <p className="text-sm text-zinc-500">
        Counters are read live from your organization&apos;s rows and the same
        database rules decide what is allowed — nothing here is a separate
        bookkeeping number.{" "}
        <Link
          href={`/app/${org.slug}/settings/billing`}
          className="underline hover:text-zinc-700 dark:hover:text-zinc-300"
        >
          Plan and billing →
        </Link>
      </p>
    </main>
  );
}
