"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { HubUser } from "@/lib/auth/users";

/**
 * Hub Access (Jeff, 2026-12-19): the people with a login of their own. The
 * owner's shared login adds someone with a name and an email; the Hub makes
 * a one-time link to a page where they choose their own password, to send
 * them by email. No password is ever shown or sent. A link is shown once,
 * when it is made: the Hub keeps only a fingerprint of it.
 *
 * Anyone marked Admin can use this page too (Jeff, 2026-12-19), so access
 * to the Hub does not hang on one person. An admin can't take away their
 * own access or admin status here: another admin, or the owner's login, does.
 */

/** How long a link lasts, as lib/auth/users.ts has it. */
const LINK_DAYS = 7;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

const linkFor = (token: string) => `${window.location.origin}/set-password?token=${encodeURIComponent(token)}`;

/** An email, ready in the owner's own mail app, with the link in it. */
function mailto(user: HubUser, link: string, isNew: boolean): string {
  const first = user.name.split(" ")[0];
  const subject = isNew ? "Your Frontlines Hub login" : "Set a new Frontlines Hub password";
  const body = [
    `Hi ${first},`,
    "",
    isNew
      ? "You now have your own login for the Frontlines Hub. Open this link to choose your password:"
      : "Open this link to choose a new password for the Frontlines Hub:",
    "",
    link,
    "",
    `The link works once and runs out in ${LINK_DAYS} days. After that you sign in at ${window.location.origin}/login with this email address (${user.email}) and the password you chose.`,
  ].join("\n");
  return `mailto:${encodeURIComponent(user.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function status(u: HubUser): { text: string; tone: string } {
  if (!u.isActive) return { text: "Access removed", tone: "badge-danger" };
  if (u.hasPassword) return { text: "Active", tone: "badge-success" };
  if (u.setupExpiresAt) return { text: `Link sent, good until ${day(u.setupExpiresAt)}`, tone: "badge-warning" };
  return { text: "Link ran out", tone: "badge-muted" };
}

export default function HubAccessPage() {
  const [users, setUsers] = useState<HubUser[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [asAdmin, setAsAdmin] = useState(false);
  // Who is looking: the owner's login, or an admin (their own id), to mark their row and guard it.
  const [viewer, setViewer] = useState<{ owner: boolean; you: string | null }>({ owner: false, you: null });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Links made since the page opened, by person: shown once, never read back.
  const [links, setLinks] = useState<Record<string, { link: string; isNew: boolean }>>({});
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/internal/users");
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
      setUsers(data.users ?? []);
      setViewer({ owner: data.owner === true, you: typeof data.you === "string" ? data.you : null });
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function send(key: string, url: string, method: "POST" | "PATCH", body: object) {
    setBusy(key);
    setError(null);
    try {
      const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
      await load();
      return data as { user?: HubUser; token?: string };
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    const made = await send("add", "/api/internal/users", "POST", { name, email, admin: asAdmin });
    if (made?.user && made.token) {
      setLinks((l) => ({ ...l, [made.user!.id]: { link: linkFor(made.token!), isNew: true } }));
      setName("");
      setEmail("");
      setAsAdmin(false);
    }
  }

  async function newLink(u: HubUser) {
    const made = await send(u.id, `/api/internal/users/${u.id}`, "PATCH", { newLink: true });
    if (made?.token) setLinks((l) => ({ ...l, [u.id]: { link: linkFor(made.token!), isNew: !u.hasPassword } }));
  }

  async function setActive(u: HubUser, active: boolean) {
    if (!active && !window.confirm(`Remove ${u.name}'s access to the Hub? They are signed out within a minute.`)) return;
    const done = await send(u.id, `/api/internal/users/${u.id}`, "PATCH", { active });
    if (done && !active) setLinks((l) => Object.fromEntries(Object.entries(l).filter(([id]) => id !== u.id)));
  }

  async function setAdmin(u: HubUser, admin: boolean) {
    if (!admin && !window.confirm(`Take admin status away from ${u.name}? They keep their login, and can no longer open Hub Access.`)) return;
    await send(u.id, `/api/internal/users/${u.id}`, "PATCH", { admin });
  }

  async function copy(u: HubUser) {
    try {
      await navigator.clipboard.writeText(links[u.id].link);
      setCopied(u.id);
      setTimeout(() => setCopied((c) => (c === u.id ? null : c)), 2000);
    } catch {
      setError("Couldn't copy. Select the link and copy it by hand.");
    }
  }

  return (
    <>
      <div className="page-header">
        <h2>Hub Access</h2>
        <p>
          Who has a login of their own. Add someone, then send them their link: it opens a page where they choose their
          own password. Admins can open this page and do everything on it.{" "}
          {viewer.owner
            ? "The login you are using now keeps working as it always has."
            : "The original owner login keeps working as it always has."}
        </p>
      </div>

      {loadError ? (
        <div className="card" style={{ padding: 20 }}>
          <div className="text-muted">{loadError}</div>
        </div>
      ) : (
        <>
          <form className="card" style={{ padding: 20, marginBottom: 16 }} onSubmit={add}>
            <div style={{ fontWeight: 600, color: "var(--text-heading)", marginBottom: 12 }}>Add someone</div>
            <div className="form-row">
              <div className="form-group">
                <label htmlFor="user-name">Name</label>
                <input id="user-name" className="form-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
              </div>
              <div className="form-group">
                <label htmlFor="user-email">Email (what they sign in with)</label>
                <input
                  id="user-email"
                  className="form-input"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  maxLength={200}
                />
              </div>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14, cursor: "pointer" }}>
              <input type="checkbox" checked={asAdmin} onChange={(e) => setAsAdmin(e.target.checked)} />
              <span>
                Admin <span className="text-muted">(can open Hub Access: add and remove people, reset passwords)</span>
              </span>
            </label>
            <button className="btn btn-primary" type="submit" disabled={busy !== null || !name.trim() || !email.trim()}>
              {busy === "add" ? "Adding…" : "Add and make their link"}
            </button>
          </form>

          {error && (
            <div className="card" style={{ padding: "10px 16px", marginBottom: 16, color: "var(--danger)" }}>
              {error}
            </div>
          )}

          <div className="card" style={{ padding: 20 }}>
            {users === null ? (
              <div className="text-muted">Loading…</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {/* The login the Hub began with: not a row in the table, and not to be changed here. */}
                <div style={{ borderBottom: "1px solid var(--border)", paddingBottom: 16 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                    <div style={{ minWidth: 200, flex: 1 }}>
                      <div style={{ fontWeight: 600, color: "var(--text-heading)" }}>
                        Original owner login{viewer.owner && <span className="text-muted"> · you</span>}
                      </div>
                      <div className="text-muted text-sm">Kept in the server&apos;s settings. It always has access and can&apos;t be changed here.</div>
                    </div>
                    <span className="badge badge-purple">Owner</span>
                  </div>
                </div>
                {users.length === 0 && <div className="text-muted">No one has a login of their own yet.</div>}
                {users.map((u) => {
                  const s = status(u);
                  const made = links[u.id];
                  const isYou = viewer.you === u.id;
                  return (
                    <div key={u.id} style={{ borderBottom: "1px solid var(--border)", paddingBottom: 16 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                        <div style={{ minWidth: 200, flex: 1 }}>
                          <div style={{ fontWeight: 600, color: "var(--text-heading)" }}>
                            {u.name}
                            {isYou && <span className="text-muted"> · you</span>}
                          </div>
                          <div className="text-muted text-sm">
                            {u.email}
                            {u.lastLoginAt && ` · last signed in ${day(u.lastLoginAt)}`}
                          </div>
                        </div>
                        {u.isAdmin && <span className="badge badge-info">Admin</span>}
                        <span className={`badge ${s.tone}`}>{s.text}</span>
                        {u.isActive ? (
                          <>
                            <button
                              className="btn btn-secondary btn-sm"
                              onClick={() => setAdmin(u, !u.isAdmin)}
                              disabled={busy !== null || (isYou && u.isAdmin)}
                              title={isYou && u.isAdmin ? "Another admin can take your admin status away, not you" : undefined}
                            >
                              {u.isAdmin ? "Remove admin" : "Make admin"}
                            </button>
                            <button className="btn btn-secondary btn-sm" onClick={() => newLink(u)} disabled={busy !== null}>
                              {u.hasPassword ? "Reset password" : "New link"}
                            </button>
                            <button
                              className="btn btn-danger btn-sm"
                              onClick={() => setActive(u, false)}
                              disabled={busy !== null || isYou}
                              title={isYou ? "Another admin can remove your access, not you" : undefined}
                            >
                              Remove access
                            </button>
                          </>
                        ) : (
                          <button className="btn btn-secondary btn-sm" onClick={() => setActive(u, true)} disabled={busy !== null}>
                            Give access back
                          </button>
                        )}
                      </div>
                      {made && u.isActive && (
                        <div style={{ marginTop: 12, padding: 12, background: "var(--bg-input)", border: "1px solid var(--border)", borderRadius: "var(--radius)" }}>
                          <div className="text-sm" style={{ marginBottom: 8 }}>
                            {u.name.split(" ")[0]}&apos;s link, good for {LINK_DAYS} days and for one use. It is shown only now:
                            send it before leaving this page.
                          </div>
                          <input className="form-input" readOnly value={made.link} onFocus={(e) => e.target.select()} aria-label={`${u.name}'s link`} />
                          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                            <a className="btn btn-primary btn-sm" href={mailto(u, made.link, made.isNew)}>
                              Email it to {u.name.split(" ")[0]}
                            </a>
                            <button className="btn btn-secondary btn-sm" onClick={() => copy(u)}>
                              {copied === u.id ? "Copied" : "Copy link"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
