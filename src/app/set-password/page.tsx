"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

/** Kept in step with lib/auth/passwords.ts, which is what refuses a short one. */
const MIN_LENGTH = 10;

/**
 * Where a one-time set-password link lands (Jeff, 2026-12-19): the person
 * chooses their own password for the Frontlines Hub and is signed in. The
 * same page serves a first password and a forgotten one. It is outside the
 * dashboard, so it opens without a session; the link's token is checked by
 * /api/internal/set-password.
 */
export default function SetPasswordPage() {
  // Read from the link once, then taken out of the address bar.
  const token = useRef<string | null>(null);
  const [who, setWho] = useState<{ name: string; email: string } | null>(null);
  // Why the page can't go on: a link that is wrong, used or has run out.
  const [dead, setDead] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (token.current === null) {
      token.current = new URLSearchParams(window.location.search).get("token") ?? "";
      // The token stays out of the address bar and the browser's history from here on.
      window.history.replaceState(null, "", window.location.pathname);
    }
    fetch(`/api/internal/set-password?token=${encodeURIComponent(token.current)}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (r.ok) setWho(data);
        else setDead(data?.error ?? "This link can't be used.");
      })
      .catch(() => setDead("Couldn't check this link. Reload the page to try again."));
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < MIN_LENGTH) return setError(`Use at least ${MIN_LENGTH} characters.`);
    if (password !== again) return setError("The two passwords don't match.");
    setError("");
    setSaving(true);
    try {
      const r = await fetch("/api/internal/set-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: token.current, password }),
      });
      const data = await r.json().catch(() => ({}));
      if (r.ok) {
        window.location.assign("/dashboard");
        return;
      }
      if (r.status === 410) setDead(data?.error ?? "This link can't be used.");
      else setError(data?.error ?? "Something went wrong. Please try again.");
    } catch {
      setError("Something went wrong. Please try again.");
    }
    setSaving(false);
  }

  return (
    <div style={styles.page}>
      <div style={styles.container}>
        <div style={styles.logoSection}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Logo" style={styles.logo} />
          <div style={styles.brandText}>FRONTLINES HUB</div>
        </div>

        <div style={styles.card}>
          {dead ? (
            <>
              <p style={styles.heading}>This link can&apos;t be used</p>
              <p style={styles.subtitle}>{dead}</p>
              <a href="/login" style={styles.link}>
                Go to the login page
              </a>
            </>
          ) : !who ? (
            <p style={styles.subtitle}>Checking your link…</p>
          ) : (
            <form onSubmit={submit}>
              <p style={styles.heading}>Welcome, {who.name.split(" ")[0]}</p>
              <p style={styles.subtitle}>
                Choose a password for the Frontlines Hub. You&apos;ll sign in with <strong style={styles.strong}>{who.email}</strong>.
              </p>
              {/* For the browser's password manager, which saves the pair. */}
              <input type="email" value={who.email} autoComplete="username" readOnly hidden />
              <div style={styles.fieldGroup}>
                <label style={styles.label} htmlFor="new-password">
                  Password
                </label>
                <input
                  id="new-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  style={styles.input}
                  autoComplete="new-password"
                  autoFocus
                />
                <div style={styles.hint}>At least {MIN_LENGTH} characters. A few words strung together works well.</div>
              </div>
              <div style={styles.fieldGroup}>
                <label style={styles.label} htmlFor="new-password-again">
                  Password again
                </label>
                <input
                  id="new-password-again"
                  type="password"
                  value={again}
                  onChange={(e) => setAgain(e.target.value)}
                  style={styles.input}
                  autoComplete="new-password"
                />
              </div>
              {error && <p style={styles.error}>{error}</p>}
              <button type="submit" style={styles.button} disabled={saving}>
                {saving ? "Saving..." : "Set Password and Log In"}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

// As the login page looks.
const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: "100vh",
    background: "#0f1117",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  },
  container: { display: "flex", flexDirection: "column", alignItems: "center", width: "100%", maxWidth: 480, padding: "0 24px" },
  logoSection: { textAlign: "center", marginBottom: 32 },
  logo: { width: 80, height: 80, marginBottom: 12 },
  brandText: { fontSize: 18, fontWeight: 700, letterSpacing: 3, color: "#4f8ff7" },
  card: { width: "100%", background: "#1a1d27", border: "1px solid #2a2e3a", borderRadius: 8, padding: "28px 32px 24px" },
  heading: { fontSize: 18, fontWeight: 700, color: "#f0f2f7", marginBottom: 6 },
  subtitle: { fontSize: 14, color: "#8b8fa3", marginBottom: 20, lineHeight: 1.5 },
  strong: { color: "#e4e6ed", fontWeight: 600 },
  fieldGroup: { marginBottom: 16 },
  label: { display: "block", fontSize: 13, fontWeight: 600, color: "#8b8fa3", marginBottom: 6 },
  // 16px or more: iOS Safari zooms the page in when a smaller field is focused.
  input: {
    width: "100%",
    padding: "10px 12px",
    fontSize: 16,
    border: "1px solid #2a2e3a",
    borderRadius: 8,
    outline: "none",
    color: "#e4e6ed",
    background: "#141620",
    boxSizing: "border-box",
  },
  hint: { fontSize: 12, color: "#8b8fa3", marginTop: 6 },
  error: { fontSize: 13, color: "#f87171", marginBottom: 12 },
  button: {
    width: "100%",
    padding: "12px",
    fontSize: 15,
    fontWeight: 600,
    color: "#fff",
    background: "#4f8ff7",
    border: "none",
    borderRadius: 8,
    cursor: "pointer",
  },
  link: { fontSize: 14, color: "#4f8ff7" },
};
