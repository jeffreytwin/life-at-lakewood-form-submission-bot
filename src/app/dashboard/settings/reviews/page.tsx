"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { siteColors, type SiteColors } from "../../listings/format";

interface ReviewLocation {
  id: string;
  name: string;
  review_link: string | null;
}

interface ReviewSettingsData {
  settings: {
    review_instructions_text: string | null;
    review_client_text: string | null;
    review_phone_text: string | null;
    review_skip_owners: string[];
  };
  defaults: { instructions: string; client: string; phone: string };
  locations: ReviewLocation[];
}

/** A location's colour, the one its site carries everywhere else in the Hub. */
function locationColors(name: string | null | undefined): SiteColors | null {
  return name ? siteColors(`${name.toLowerCase().replace(/[^a-z]/g, "")}.com`) : null;
}

/**
 * The parts of review requests that are set once and left alone: each
 * location's review link, the owners to skip and the wording of the texts.
 * They sat at the foot of the Reviews page until Jeff moved them here
 * (2026-12-04), so that page is only the closings and the answers.
 */
export default function ReviewSettingsPage() {
  const [data, setData] = useState<ReviewSettingsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [links, setLinks] = useState<Record<string, string>>({});
  const [instructions, setInstructions] = useState("");
  const [clientText, setClientText] = useState("");
  const [phoneText, setPhoneText] = useState("");
  const [skipOwners, setSkipOwners] = useState("");
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/internal/reviews")
      .then((r) => r.json())
      .then((d) => {
        if (d.error) {
          setError(d.error);
          return;
        }
        setError(null);
        setData(d);
        setLinks(Object.fromEntries(d.locations.map((l: ReviewLocation) => [l.id, l.review_link ?? ""])));
        setInstructions(d.settings.review_instructions_text ?? d.defaults.instructions);
        setClientText(d.settings.review_client_text ?? d.defaults.client);
        setPhoneText(d.settings.review_phone_text ?? d.defaults.phone);
        setSkipOwners((d.settings.review_skip_owners ?? []).join("\n"));
      })
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function patch(url: string, body: unknown, key: string) {
    setSaving(key);
    try {
      const res = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Save failed");
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(null);
    }
  }

  if (!data) {
    return (
      <div className="page-header">
        <h2>Review settings</h2>
        <p>{error ?? "Loading..."}</p>
      </div>
    );
  }

  return (
    <>
      <div className="page-header">
        <h2>Review settings</h2>
        <p>
          Each location&apos;s review link, the owners who are never texted, and the wording of the
          texts. The closings and the agents&apos; answers are on the{" "}
          <Link href="/dashboard/reviews">Reviews</Link> page.
        </p>
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-header">
          <h3>Review link for each location</h3>
        </div>
        <p className="text-muted text-sm" style={{ marginBottom: 14 }}>
          A location without a link is skipped: its agents aren&apos;t asked and its closings show
          under Needs attention.
        </p>
        {data.locations.map((loc) => {
          const changed = (links[loc.id] ?? "").trim() !== (loc.review_link ?? "");
          return (
            <div key={loc.id} className="form-group">
              <label style={{ color: locationColors(loc.name)?.solid }}>{loc.name}</label>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  className="form-input"
                  value={links[loc.id] ?? ""}
                  placeholder="No review link yet"
                  onChange={(e) => setLinks({ ...links, [loc.id]: e.target.value })}
                />
                <button
                  className="btn btn-primary"
                  disabled={!changed || saving === loc.id}
                  onClick={() =>
                    patch(
                      "/api/internal/locations",
                      { id: loc.id, review_link: (links[loc.id] ?? "").trim() || null },
                      loc.id
                    )
                  }
                >
                  {saving === loc.id ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-header">
          <h3>Owners to skip</h3>
        </div>
        <p className="text-muted text-sm" style={{ marginBottom: 14 }}>
          People who own closings in Salesforce but should never be texted about a review. One
          name per line, written as Salesforce shows the Account Owner. Their closings are left
          out from the next daily report on.
        </p>
        <div className="form-group">
          <textarea
            className="form-input"
            style={{ fontFamily: "inherit", lineHeight: 1.5 }}
            rows={3}
            value={skipOwners}
            onChange={(e) => setSkipOwners(e.target.value)}
          />
        </div>
        <button
          className="btn btn-primary"
          disabled={
            saving === "skip" ||
            skipOwners.trim() === (data.settings.review_skip_owners ?? []).join("\n")
          }
          onClick={() =>
            patch("/api/internal/reviews", { review_skip_owners: skipOwners.split("\n") }, "skip")
          }
        >
          {saving === "skip" ? "Saving..." : "Save"}
        </button>
      </div>

      <div className="card">
        <div className="card-header">
          <h3>The three texts an agent gets the day after closing</h3>
        </div>
        <p className="text-muted text-sm" style={{ marginBottom: 14 }}>
          These fill in on their own: {"{client_first}"}, {"{client_name}"}, {"{client_phone}"}, {"{agent_first}"},{" "}
          {"{location}"}, {"{review_link}"}.
        </p>
        <div className="form-group">
          <label>1. Instructions for the agent</label>
          <textarea
            className="form-input"
            style={{ fontFamily: "inherit", lineHeight: 1.5 }}
            rows={4}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </div>
        <div className="form-group">
          <label>2. The message they copy and paste to the client</label>
          <textarea
            className="form-input"
            style={{ fontFamily: "inherit", lineHeight: 1.5 }}
            rows={7}
            value={clientText}
            onChange={(e) => setClientText(e.target.value)}
          />
          {!clientText.includes("{review_link}") && (
            <p style={{ color: "var(--warning)", marginTop: 6 }} className="text-sm">
              This message has no {"{review_link}"}, so the client won&apos;t get a link.
            </p>
          )}
        </div>
        <div className="form-group">
          <label>3. The client&apos;s phone number (skipped when Salesforce has none)</label>
          <textarea
            className="form-input"
            style={{ fontFamily: "inherit", lineHeight: 1.5 }}
            rows={3}
            value={phoneText}
            onChange={(e) => setPhoneText(e.target.value)}
          />
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            className="btn btn-primary"
            disabled={saving === "texts"}
            onClick={() =>
              patch(
                "/api/internal/reviews",
                {
                  review_instructions_text:
                    instructions === data.defaults.instructions ? null : instructions,
                  review_client_text: clientText === data.defaults.client ? null : clientText,
                  review_phone_text: phoneText === data.defaults.phone ? null : phoneText,
                },
                "texts"
              )
            }
          >
            {saving === "texts" ? "Saving..." : "Save texts"}
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => {
              setInstructions(data.defaults.instructions);
              setClientText(data.defaults.client);
              setPhoneText(data.defaults.phone);
            }}
          >
            Reset to the standard wording
          </button>
        </div>
      </div>
    </>
  );
}
