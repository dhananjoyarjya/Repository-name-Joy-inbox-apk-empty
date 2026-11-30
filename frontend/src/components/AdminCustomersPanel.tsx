import { useEffect, useRef, useState } from "react";
import { Loader2, Search, ShieldCheck } from "lucide-react";
import {
  grantAdminFreeProAccess,
  revokeAdminFreeProAccess,
  searchAdminCustomers,
  type AdminCustomer
} from "../services/admin";

function isEntitlementActive(customer: AdminCustomer): boolean {
  const entitlement = customer.entitlement;
  return Boolean(
    entitlement?.status === "active" &&
    (!entitlement.expiresAt || new Date(entitlement.expiresAt).getTime() > Date.now())
  );
}

function formatExpiry(value?: string | null): string {
  if (!value) return "Lifetime";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Invalid expiry" : date.toLocaleString();
}

export default function AdminCustomersPanel() {
  const [query, setQuery] = useState("");
  const [customers, setCustomers] = useState<AdminCustomer[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<AdminCustomer | null>(null);
  const [duration, setDuration] = useState<"lifetime" | "limited">("lifetime");
  const [expiresAt, setExpiresAt] = useState("");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const searchVersion = useRef(0);

  useEffect(() => {
    const version = ++searchVersion.current;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      setNotice("");
      void searchAdminCustomers(query.trim())
        .then((page) => {
          if (version !== searchVersion.current) return;
          setCustomers(page.customers);
          setNextCursor(page.nextCursor);
          setSelected(null);
        })
        .catch((requestError: unknown) => {
          if (version !== searchVersion.current) return;
          setError(requestError instanceof Error ? requestError.message : "Customers could not be loaded.");
          setCustomers([]);
          setNextCursor(null);
          setSelected(null);
        })
        .finally(() => {
          if (version === searchVersion.current) setLoading(false);
        });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError("");
    try {
      const page = await searchAdminCustomers(query.trim(), nextCursor);
      setCustomers((current) => {
        const byId = new Map(current.map((item) => [item.customer.tenantId, item]));
        for (const item of page.customers) byId.set(item.customer.tenantId, item);
        return [...byId.values()];
      });
      setNextCursor(page.nextCursor);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "More customers could not be loaded.");
    } finally {
      setLoadingMore(false);
    }
  }

  async function refreshSelectedCustomer(tenantId: string) {
    const page = await searchAdminCustomers(tenantId);
    const refreshed = page.customers.find((item) => item.customer.tenantId === tenantId) || null;
    if (refreshed) {
      setCustomers((current) => current.map((item) => item.customer.tenantId === tenantId ? refreshed : item));
    }
    setSelected(refreshed);
  }

  async function grantAccess() {
    if (!selected) return;
    if (duration === "limited" && !expiresAt) {
      setError("Choose when the time-limited Free Pro access should expire.");
      return;
    }
    let expiresAtIso: string | undefined;
    if (duration === "limited") {
      const parsedExpiry = new Date(expiresAt);
      if (Number.isNaN(parsedExpiry.getTime()) || parsedExpiry.getTime() <= Date.now()) {
        setError("Expiry must be a valid future date and time.");
        return;
      }
      expiresAtIso = parsedExpiry.toISOString();
    }
    if (!window.confirm(`Grant ${duration === "lifetime" ? "lifetime" : "time-limited"} Free Pro access to ${selected.customer.ownerEmail || selected.customer.tenantId}?`)) return;

    setSaving(true);
    setError("");
    setNotice("");
    try {
      const tenantId = selected.customer.tenantId;
      await grantAdminFreeProAccess({
        tenantId,
        lifetime: duration === "lifetime",
        ...(expiresAtIso ? { expiresAt: expiresAtIso } : {}),
        reason: reason.trim()
      });
      setNotice(`Free Pro access granted to ${selected.customer.ownerEmail || tenantId}.`);
      setReason("");
      setExpiresAt("");
      await refreshSelectedCustomer(tenantId);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Free Pro access could not be granted.");
    } finally {
      setSaving(false);
    }
  }

  async function revokeAccess() {
    if (!selected || !window.confirm(`Revoke Free Pro access for ${selected.customer.ownerEmail || selected.customer.tenantId}?`)) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const tenantId = selected.customer.tenantId;
      await revokeAdminFreeProAccess(tenantId, reason.trim());
      setNotice(`Free Pro access revoked for ${selected.customer.ownerEmail || tenantId}.`);
      setReason("");
      await refreshSelectedCustomer(tenantId);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Free Pro access could not be revoked.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5 p-4 md:p-6">
      <header className="flex items-start gap-3">
        <ShieldCheck className="mt-1 text-[#075e54]" size={25} />
        <div>
          <h2 className="text-xl font-bold text-gray-900">Customer access</h2>
          <p className="mt-1 text-sm text-gray-600">Search customer workspaces and manage Free Pro entitlements. Grant and revoke actions are restricted by the backend to the authenticated platform owner.</p>
        </div>
      </header>

      <label className="flex max-w-2xl items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2">
        <Search size={17} className="text-gray-500" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search customer email, name, or workspace ID"
          aria-label="Search customers"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </label>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,0.8fr)]">
        <section className="space-y-2" aria-label="Customer search results">
          {loading ? (
            <p className="flex items-center gap-2 p-4 text-sm text-gray-600"><Loader2 className="animate-spin" size={17} />Searching customers…</p>
          ) : customers.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-300 p-5 text-sm text-gray-600">No customer workspaces matched this search.</p>
          ) : (
            customers.map((item) => {
              const { customer, subscription, entitlement } = item;
              const active = isEntitlementActive(item);
              return (
                <button
                  type="button"
                  key={customer.tenantId}
                  onClick={() => { setSelected(item); setError(""); setNotice(""); }}
                  className={`block w-full rounded-lg border p-4 text-left transition ${selected?.customer.tenantId === customer.tenantId ? "border-[#075e54] bg-[#eff8f6] ring-1 ring-[#075e54]" : "border-gray-200 bg-white hover:border-gray-400"}`}
                >
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-sm text-gray-900">{customer.name || customer.ownerEmail || customer.tenantId}</strong>
                    <span className={`rounded-full px-2 py-1 text-xs font-medium ${active ? "bg-green-100 text-green-800" : "bg-gray-100 text-gray-700"}`}>
                      {active ? `Free Pro · ${formatExpiry(entitlement?.expiresAt)}` : subscription?.status || customer.status || "No active plan"}
                    </span>
                  </span>
                  <span className="mt-1 block text-sm text-gray-600">{customer.ownerEmail || "Email unavailable"}</span>
                  <span className="mt-1 block break-all font-mono text-xs text-gray-500">{customer.tenantId}</span>
                  {customer.onboardingStatus && <span className="mt-2 block text-xs text-gray-500">Onboarding: {customer.onboardingStatus}</span>}
                </button>
              );
            })
          )}
          {nextCursor && (
            <button type="button" onClick={() => void loadMore()} disabled={loadingMore || loading} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-60">
              {loadingMore ? "Loading…" : "Load more customers"}
            </button>
          )}
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm" aria-label="Customer Free Pro access controls">
          {!selected ? (
            <p className="text-sm text-gray-600">Select a customer workspace to manage access.</p>
          ) : (
            <div className="space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Selected workspace</p>
                <h3 className="mt-1 break-all font-semibold text-gray-900">{selected.customer.ownerEmail || selected.customer.name || selected.customer.tenantId}</h3>
                <p className="mt-1 break-all font-mono text-xs text-gray-500">{selected.customer.tenantId}</p>
              </div>
              <div className="rounded-lg bg-gray-50 p-3 text-sm">
                <p className="font-medium text-gray-800">Current entitlement</p>
                {selected.entitlement ? (
                  <p className="mt-1 text-gray-600">
                    {selected.entitlement.status || "unknown"} · {selected.entitlement.planId || "Free Pro"} · {formatExpiry(selected.entitlement.expiresAt)}
                  </p>
                ) : <p className="mt-1 text-gray-600">No admin Free Pro entitlement.</p>}
                {selected.entitlement?.reason && <p className="mt-1 text-gray-500">Reason: {selected.entitlement.reason}</p>}
              </div>

              <fieldset className="space-y-3">
                <legend className="font-semibold text-gray-900">Grant Free Pro access</legend>
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input type="radio" name="access-duration" checked={duration === "lifetime"} onChange={() => setDuration("lifetime")} />
                  Lifetime
                </label>
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input type="radio" name="access-duration" checked={duration === "limited"} onChange={() => setDuration("limited")} />
                  Time-limited
                </label>
                {duration === "limited" && (
                  <label className="block text-sm font-medium text-gray-700">
                    Expires at
                    <input type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2" />
                  </label>
                )}
                <label className="block text-sm font-medium text-gray-700">
                  Reason (optional)
                  <textarea value={reason} onChange={(event) => setReason(event.target.value.slice(0, 1000))} maxLength={1000} rows={2} className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2" />
                </label>
                <button type="button" onClick={() => void grantAccess()} disabled={saving} className="rounded-lg bg-[#075e54] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
                  {saving ? "Saving…" : "Grant Free Pro"}
                </button>
                {isEntitlementActive(selected) && (
                  <button type="button" onClick={() => void revokeAccess()} disabled={saving} className="ml-2 rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-60">
                    Revoke access
                  </button>
                )}
              </fieldset>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
