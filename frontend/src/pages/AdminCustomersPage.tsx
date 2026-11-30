import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  grantCustomerFreeProAccess,
  revokeCustomerFreeProAccess,
  searchAdminCustomers,
  type AdminCustomer,
  type AdminCustomerPage
} from "../services/adminCustomers";

const PLATFORM_OWNER_SUB = import.meta.env.VITE_COGNITO_OWNER_SUB;

function formatDate(value?: string | null) {
  if (!value) return "Lifetime";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown expiry" : date.toLocaleString();
}

function isAdminFreeEntitlement(customer: AdminCustomer) {
  return customer.entitlement?.type === "admin_free" && customer.entitlement.status === "active";
}

export default function AdminCustomersPage() {
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState<AdminCustomerPage>({ customers: [], nextCursor: null });
  const [cursor, setCursor] = useState<string | undefined>();
  const [cursorHistory, setCursorHistory] = useState<(string | undefined)[]>([]);
  const [selected, setSelected] = useState<AdminCustomer | null>(null);
  const [lifetime, setLifetime] = useState(true);
  const [expiresAt, setExpiresAt] = useState("");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadPage(query: string, pageCursor?: string) {
    setLoading(true);
    setError("");
    try {
      const result = await searchAdminCustomers(query, pageCursor);
      setPage(result);
      setSelected((current) => result.customers.find((entry) => entry.customer.tenantId === current?.customer.tenantId) || null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Customers could not be loaded.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!PLATFORM_OWNER_SUB || user?.uid !== PLATFORM_OWNER_SUB) return;
    void loadPage("", undefined);
  }, [user?.uid]);

  if (!PLATFORM_OWNER_SUB || user?.uid !== PLATFORM_OWNER_SUB) return <Navigate to="/" replace />;

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = search.trim();
    setAppliedSearch(query);
    setCursor(undefined);
    setCursorHistory([]);
    setSelected(null);
    setNotice("");
    void loadPage(query, undefined);
  }

  async function submitGrant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    if (!lifetime && (!expiresAt || new Date(expiresAt).getTime() <= Date.now())) {
      setError("Choose a future expiry date and time.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await grantCustomerFreeProAccess({
        tenantId: selected.customer.tenantId,
        lifetime,
        ...(!lifetime ? { expiresAt: new Date(expiresAt).toISOString() } : {}),
        reason
      });
      setNotice(`Free Pro access updated for ${selected.customer.name || selected.customer.ownerEmail || selected.customer.tenantId}.`);
      await loadPage(appliedSearch, cursor);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Free Pro access could not be granted.");
    } finally {
      setSaving(false);
    }
  }

  async function revokeAccess() {
    if (!selected) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await revokeCustomerFreeProAccess(selected.customer.tenantId, reason);
      setNotice(`Admin-granted Free Pro access revoked for ${selected.customer.name || selected.customer.ownerEmail || selected.customer.tenantId}.`);
      await loadPage(appliedSearch, cursor);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Free Pro access could not be revoked.");
    } finally {
      setSaving(false);
    }
  }

  function goNextPage() {
    if (!page.nextCursor) return;
    setCursorHistory((history) => [...history, cursor]);
    setCursor(page.nextCursor || undefined);
    void loadPage(appliedSearch, page.nextCursor);
    setSelected(null);
  }

  function goPreviousPage() {
    if (!cursorHistory.length) return;
    const previous = cursorHistory[cursorHistory.length - 1];
    setCursorHistory((history) => history.slice(0, -1));
    setCursor(previous);
    void loadPage(appliedSearch, previous);
    setSelected(null);
  }

  return (
    <main className="admin-page">
      <header className="admin-header">
        <div>
          <Link className="admin-back-link" to="/">Back to inbox</Link>
          <h1>Customer access</h1>
          <p>Search customer workspaces and manage owner-granted Free Pro access.</p>
        </div>
      </header>

      <form className="admin-search" onSubmit={submitSearch}>
        <label htmlFor="admin-customer-search">Search by name, email, or tenant ID</label>
        <div>
          <input
            id="admin-customer-search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            maxLength={128}
            placeholder="Search customers"
          />
          <button type="submit" disabled={loading}>Search</button>
        </div>
      </form>

      {notice && <p className="admin-notice" role="status">{notice}</p>}
      {error && <p className="admin-error" role="alert">{error}</p>}

      <div className="admin-content">
        <section className="admin-customer-list" aria-label="Customer workspaces">
          <div className="admin-section-heading">
            <h2>Workspaces</h2>
            <span>{loading ? "Loading…" : `${page.customers.length} on this page`}</span>
          </div>
          {page.customers.length === 0 && !loading ? (
            <p className="admin-empty">No matching workspaces on this page.</p>
          ) : page.customers.map((entry) => (
            <button
              type="button"
              className={`admin-customer-row ${selected?.customer.tenantId === entry.customer.tenantId ? "selected" : ""}`}
              key={entry.customer.tenantId}
              onClick={() => {
                setSelected(entry);
                setReason("");
                setError("");
                setNotice("");
              }}
            >
              <span>
                <strong>{entry.customer.name || entry.customer.ownerEmail || "Unnamed workspace"}</strong>
                <small>{entry.customer.ownerEmail || entry.customer.tenantId}</small>
              </span>
              <span className="admin-customer-status">
                {entry.entitlement?.type === "admin_free" && entry.entitlement.status === "active"
                  ? `Free Pro · ${formatDate(entry.entitlement.expiresAt)}`
                  : entry.subscription?.status || "No subscription"}
              </span>
            </button>
          ))}
          <div className="admin-pagination">
            <button type="button" onClick={goPreviousPage} disabled={!cursorHistory.length || loading}>Previous</button>
            <button type="button" onClick={goNextPage} disabled={!page.nextCursor || loading}>Next</button>
          </div>
        </section>

        <section className="admin-access-panel" aria-label="Manage customer access">
          {!selected ? (
            <div className="admin-empty">Select a workspace to manage its access.</div>
          ) : (
            <>
              <div className="admin-section-heading">
                <div>
                  <h2>{selected.customer.name || "Customer workspace"}</h2>
                  <p>{selected.customer.ownerEmail || selected.customer.tenantId}</p>
                </div>
              </div>
              <dl className="admin-entitlement">
                <div><dt>Tenant ID</dt><dd>{selected.customer.tenantId}</dd></div>
                <div><dt>Subscription</dt><dd>{selected.subscription?.planId || "None"} · {selected.subscription?.status || "not started"}</dd></div>
                <div><dt>Admin Free Pro</dt><dd>{isAdminFreeEntitlement(selected) ? `Active · ${formatDate(selected.entitlement?.expiresAt)}` : "Not active"}</dd></div>
              </dl>
              <form className="admin-grant-form" onSubmit={(event) => void submitGrant(event)}>
                <h3>Grant or update Free Pro</h3>
                <label className="admin-choice">
                  <input type="radio" name="free-pro-duration" checked={lifetime} onChange={() => setLifetime(true)} />
                  Lifetime
                </label>
                <label className="admin-choice">
                  <input type="radio" name="free-pro-duration" checked={!lifetime} onChange={() => setLifetime(false)} />
                  Time-limited
                </label>
                {!lifetime && (
                  <label>
                    Access expires
                    <input type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} required />
                  </label>
                )}
                <label>
                  Reason (optional)
                  <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} rows={3} />
                </label>
                <button type="submit" disabled={saving}>{saving ? "Saving…" : "Grant Free Pro"}</button>
                {isAdminFreeEntitlement(selected) && (
                  <button type="button" className="admin-revoke-button" onClick={() => void revokeAccess()} disabled={saving}>
                    Revoke admin-granted access
                  </button>
                )}
              </form>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
