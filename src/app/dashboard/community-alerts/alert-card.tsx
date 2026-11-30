"use client";

import { useCallback, useEffect, useState } from "react";
import type { AlertView } from "@/lib/community-alerts/alerts";
import type { SoldOutDetail } from "@/lib/community-alerts/sold-out";
import type { NewNeighborhoodDetail } from "@/lib/community-alerts/new-neighborhoods";
import type { ChecksResult } from "@/lib/community-alerts/checks";
import type { AnnouncementDetail } from "@/lib/community-alerts/announcements";
import type { SchoolZonesDetail } from "@/lib/school-zones/scan";
import type { HoaCddDetail } from "@/lib/community-alerts/hoa-cdd";
import { FEE_LABEL } from "@/lib/community-alerts/checklists";
import { LEVEL_LABEL } from "@/lib/school-zones/names";
import { applyQueued, canApplySchools } from "@/lib/school-zones/apply";
import { siteColors, wixCollectionUrl } from "@/app/dashboard/listings/format";
import type { VillageSetup } from "@/lib/villages/setup";
import { emitLeadEvent } from "@/lib/lead-events";
import { COMMUNITY_ALERT_DONE_SOUND, playSound } from "@/lib/notification-sounds";

type Item = AlertView["items"][number];

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—";

const money = (n: number | null | undefined) => (n == null ? null : `$${Math.round(n).toLocaleString("en-US")}`);

/** The place each site covers, as the alerts name it. */
const SITE_PLACE: Record<string, string> = {
  "lifeatlakewood.com": "Lakewood Ranch",
  "lifeinwellenpark.com": "Wellen Park",
  "lifeatparrish.com": "Parrish",
  "lifeatsarasota.com": "Sarasota",
  "lifeinlongboatkey.com": "Longboat Key",
};

/**
 * Each alert wears its site's colour, as Listings and Floor Plans do (Jeff,
 * 2026-10-28: "so I can tell which location it's associated with"): a
 * faint tint and a left border, for a card or a table row.
 */
export function siteStyle(domain: string | null | undefined): React.CSSProperties {
  const colors = siteColors(domain);
  return colors ? { background: colors.tint, borderLeft: `3px solid ${colors.accent}` } : {};
}

/** The site's place name in its colour, the domain on hover. */
export function SiteTag({ domain }: { domain: string | null | undefined }) {
  if (!domain) return <span className="text-muted">—</span>;
  const colors = siteColors(domain);
  return (
    <span
      className="badge"
      title={domain}
      style={colors ? { color: colors.solid, background: colors.tint, border: `1px solid ${colors.accent}` } : undefined}
    >
      {SITE_PLACE[domain.toLowerCase()] ?? domain}
    </span>
  );
}

async function patch(id: string, body: Record<string, unknown>): Promise<string | null> {
  const res = await fetch(`/api/internal/community-alerts/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.ok) return null;
  const data = await res.json().catch(() => null);
  return data?.error ?? `HTTP ${res.status}`;
}

/** The open alerts of one kind, loaded and reloaded. */
export function useOpenAlerts(kind: AlertView["kind"]) {
  const [alerts, setAlerts] = useState<AlertView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetch("/api/internal/community-alerts?scope=open")
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data?.alerts)) {
          setAlerts(data.alerts.filter((a: AlertView) => a.kind === kind));
          setError(null);
        } else setError(data?.error ?? "Failed to load");
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [kind]);

  useEffect(() => {
    load();
  }, [load]);

  return { alerts, loading, error, load };
}

/** What a check found, in a sentence or two. Pure. */
function describeCheck(data: ChecksResult): string {
  const parts = [
    `Checked ${data.soldOut.communities} communities. ` +
      (data.soldOut.raised.length ? `Sold out: ${data.soldOut.raised.join(", ")}.` : "Nothing new sold out."),
  ];
  const scan = data.newNeighborhoods;
  if (scan) {
    for (const s of scan.sources) {
      parts.push(
        s.error ? `${s.source} (${s.site}): could not be read — ${s.error}` : `${s.source}: ${s.homes} homes in ${s.neighborhoods} neighborhoods.`
      );
    }
    parts.push(scan.raised.length ? `New neighborhoods: ${scan.raised.join(", ")}.` : "No new neighborhoods.");
    if (scan.watchFound.length) parts.push(`Off the watch list: ${scan.watchFound.join(", ")}.`);
  }
  return parts.join(" ");
}

/** The page's heading, with the Check now button. */
export function AlertsHeader({ intro, onChecked }: { intro: React.ReactNode; onChecked: () => void }) {
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function checkNow() {
    setChecking(true);
    setNote(null);
    try {
      const res = await fetch("/api/internal/community-alerts/check", { method: "POST" });
      const data = await res.json();
      setNote(res.ok ? describeCheck(data) : (data?.error ?? `HTTP ${res.status}`));
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
      onChecked();
    }
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h2>Community Alerts</h2>
          <p className="text-muted">{intro}</p>
        </div>
        <button className="btn btn-secondary" onClick={checkNow} disabled={checking} title="Every check, the home finders included">
          {checking ? "Checking…" : "Check now"}
        </button>
      </div>
      {note && <NoteBar text={note} />}
    </>
  );
}

function NoteBar({ text }: { text: string }) {
  return (
    <div className="card text-sm" style={{ marginBottom: 12 }}>
      {text}
    </div>
  );
}

function PageLinks({ pages }: { pages: SoldOutDetail["pages"] }) {
  if (!pages) return null;
  return (
    <>
      {pages.neighborhood && (
        <a href={pages.neighborhood} target="_blank" rel="noreferrer">
          Neighborhood page ↗
        </a>
      )}
      {pages.homesForSale ? (
        <a href={pages.homesForSale} target="_blank" rel="noreferrer">
          Homes-for-sale page ↗
        </a>
      ) : (
        <span className="text-muted">Homes-for-sale page: not found automatically</span>
      )}
    </>
  );
}

function SoldOutSummary({ alert }: { alert: AlertView }) {
  const detail = alert.detail as unknown as SoldOutDetail;
  return (
    <>
      {detail.inventoryBack && (
        <div className="text-sm" style={{ marginTop: 8, color: "var(--warning)" }}>
          ⚠ Homes are listed again ({detail.livePlans} on the site). If this was a false alarm, dismiss the alert.
        </div>
      )}
      <div className="text-sm" style={{ marginTop: 8, display: "flex", gap: 14, flexWrap: "wrap" }}>
        <PageLinks pages={detail.pages} />
        {(detail.builders ?? []).map((b, i) =>
          b.url ? (
            <a key={i} href={b.url} target="_blank" rel="noreferrer">
              {b.name}&apos;s page ↗
            </a>
          ) : null
        )}
      </div>
      {detail.pages === null && (
        <div className="text-muted text-sm" style={{ marginTop: 4 }}>
          No listings neighborhood on {detail.site} matches &ldquo;{alert.name}&rdquo;, so its pages could not be linked.
          Listings → Neighborhoods is where it would be added.
        </div>
      )}
    </>
  );
}

function NewNeighborhoodSummary({ alert }: { alert: AlertView }) {
  const detail = alert.detail as unknown as NewNeighborhoodDetail;
  const low = money(detail.priceLow);
  const high = money(detail.priceHigh);
  const prices = low && high ? (low === high ? low : `${low} – ${high}`) : null;
  return (
    <>
      <div className="text-sm" style={{ marginTop: 8 }}>
        <strong>
          {detail.source?.startsWith("new-build engine")
            ? `${detail.homes} floor plan${detail.homes === 1 ? "" : "s"}, no village page`
            : `${detail.homes} home${detail.homes === 1 ? "" : "s"} for sale`}
        </strong>
        {prices && <> · {prices}</>}
        {detail.builders?.length > 0 && <> · {detail.builders.join(", ")}</>}
      </div>
      <div className="text-muted text-sm" style={{ marginTop: 2 }}>
        Found on the{" "}
        {detail.sourceUrl ? (
          <a href={detail.sourceUrl} target="_blank" rel="noreferrer">
            {detail.source} ↗
          </a>
        ) : (
          detail.source
        )}{" "}
        · first seen {when(detail.firstSeenAt)} · last seen {when(detail.lastSeenAt)}
      </div>
      {detail.pages && (
        <div className="text-sm" style={{ marginTop: 6, display: "flex", gap: 14, flexWrap: "wrap" }}>
          <PageLinks pages={detail.pages} />
        </div>
      )}
      {(detail as NewNeighborhoodDetail & { setup?: VillageSetup }).setup && (
        <VillageSetupPanel setup={(detail as NewNeighborhoodDetail & { setup?: VillageSetup }).setup!} />
      )}
    </>
  );
}

/** What Set up village wrote, row by row (villages/setup.ts). */
function VillageSetupPanel({ setup }: { setup: VillageSetup }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="text-sm" style={{ marginTop: 10, padding: "8px 10px", border: "1px solid var(--border)", borderRadius: 6 }}>
      <div>
        <strong>Set up {when(setup.at)}</strong>
        {setup.schools && (
          <span className="text-muted">
            {" "}
            · schools: {[setup.schools.elementary, setup.schools.middle, setup.schools.high].filter(Boolean).join(", ")}
          </span>
        )}
      </div>
      {setup.rows.map((r) => {
        const url = wixCollectionUrl(setup.wixSiteId, r.collectionId);
        return (
          <div key={r.collectionId} style={{ marginTop: 4 }}>
            {r.label}: {r.created ? "made as a draft" : r.draft ? "its draft row" : "its published row"}, {r.filled.length} field
            {r.filled.length === 1 ? "" : "s"} filled in
            {r.filled.length > 0 && (
              <>
                {" "}
                <button className="btn btn-sm btn-secondary" onClick={() => setOpen(open === r.collectionId ? null : r.collectionId)}>
                  {open === r.collectionId ? "Hide" : "Which"}
                </button>
              </>
            )}
            {url && (
              <>
                {" "}
                ·{" "}
                <a href={url} target="_blank" rel="noreferrer">
                  open in Wix ↗
                </a>
              </>
            )}
            {open === r.collectionId && <div className="text-muted" style={{ marginTop: 2 }}>{r.filled.join(", ")}</div>}
          </div>
        );
      })}
      {setup.photos && setup.photos.length > 0 && (
        <div style={{ marginTop: 6 }}>
          <div className="text-muted">Builder photos, standing in until the village&apos;s own:</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
            {setup.photos.map((p) => (
              <a key={`${p.where}-${p.src}`} href={p.src} target="_blank" rel="noreferrer" title={p.where}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`${p.src}/v1/fill/w_160,h_100,al_c,q_80/thumb.jpg`}
                  alt={p.where}
                  width={80}
                  height={50}
                  style={{ objectFit: "cover", borderRadius: 4, border: "1px solid var(--border)", display: "block" }}
                />
              </a>
            ))}
          </div>
        </div>
      )}
      {setup.problems.map((p) => (
        <div key={p} style={{ marginTop: 4, color: "var(--warning)" }}>
          {p}
        </div>
      ))}
      <div className="text-muted" style={{ marginTop: 4 }}>
        Left for you: {setup.leftForYou.join("; ")}.
        {setup.research?.sources?.length ? (
          <>
            {" "}
            From:{" "}
            {setup.research.sources.slice(0, 4).map((u, i) => {
              let host = u;
              try {
                host = new URL(u).hostname.replace(/^www\./, "");
              } catch {
                // Shown as given.
              }
              return (
                <span key={u}>
                  {i > 0 && ", "}
                  <a href={u} target="_blank" rel="noreferrer">
                    {host}
                  </a>
                </span>
              );
            })}
          </>
        ) : null}
      </div>
    </div>
  );
}

const KIND_BADGE: Record<AlertView["kind"], string> = {
  sold_out: "sold out",
  new_neighborhood: "new neighborhood",
  announcement: "announced",
  school_zones: "school zones",
  hoa_cdd: "HOA/CDD",
};
const KIND_BADGE_CLASS: Record<AlertView["kind"], string> = {
  sold_out: "badge-warning",
  new_neighborhood: "badge-info",
  announcement: "badge-purple",
  school_zones: "badge-success",
  hoa_cdd: "badge-muted",
};

const STATUS_LABEL: Record<AnnouncementDetail["status"], string> = {
  announced: "Announced",
  coming_soon: "Coming soon",
  selling: "Selling",
};

function AnnouncementSummary({ alert }: { alert: AlertView }) {
  const detail = alert.detail as unknown as AnnouncementDetail;
  return (
    <>
      <div className="text-sm" style={{ marginTop: 8 }}>
        <strong>{STATUS_LABEL[detail.status] ?? "Announced"}</strong>
        {detail.opening && <> · opening {detail.opening}</>}
        {detail.builders?.length > 0 && <> · {detail.builders.join(", ")}</>}
      </div>
      {detail.summary && <div style={{ marginTop: 4 }}>{detail.summary}</div>}
      {detail.sources?.length > 0 && (
        <div className="text-sm" style={{ marginTop: 6, display: "flex", gap: 14, flexWrap: "wrap" }}>
          {detail.sources.slice(0, 4).map((u, i) => {
            let host = u;
            try {
              host = new URL(u).hostname.replace(/^www\./, "");
            } catch {
              // Shown as given.
            }
            return (
              <a key={i} href={u} target="_blank" rel="noreferrer">
                {host} ↗
              </a>
            );
          })}
        </div>
      )}
      <div className="text-muted text-sm" style={{ marginTop: 4 }}>
        Found by the weekly web search on {when(detail.foundAt)}. No homes for sale yet: Watch it and the daily scan raises it
        as a new neighborhood once homes are listed.
      </div>
    </>
  );
}

const yearLabel = (year: number | undefined) => (year ? `${year}-${String((year + 1) % 100).padStart(2, "0")}` : "");

/** A school zones alert's row already says what the zones do: nothing is left to write. */
const schoolsMatch = (alert: AlertView) =>
  alert.kind === "school_zones" &&
  !((alert.detail as unknown as SchoolZonesDetail).levels ?? []).some((l) => l.proposed && l.page !== l.proposed);

/** What the site calls a collection (villages/collections.ts, kept here off the client's way to Wix). */
const collectionLabel = (site: string, collectionId?: string | null) =>
  collectionId === "AmenitiesbyVillage" ? "Village Details" : site === "lifeatlakewood.com" ? "Dynamic Village Pages" : "Neighborhoods";

/** Where Apply writes: the row, and its copy beside it. */
const writesTo = (d: SchoolZonesDetail) =>
  `${collectionLabel(d.site, d.collectionId)}${d.mirror ? ` and ${collectionLabel(d.site, d.mirror.collectionId)}` : ""}`;

const VERDICT: Record<string, { label: string; cls: string; title: string }> = {
  rezoned: { label: "rezoned", cls: "badge-warning", title: "The district zones these homes for another school" },
  renamed: { label: "name", cls: "badge-muted", title: "The same school, written as the sites write it" },
  missing: { label: "add", cls: "badge-info", title: "The page names no school here yet" },
};

function SchoolZonesSummary({ alert }: { alert: AlertView }) {
  const d = alert.detail as unknown as SchoolZonesDetail;
  const district = d.district === "manatee" ? "Manatee County Schools" : "Sarasota County Schools";
  // Sarasota publishes each level on its own schedule: name each year once, the odd level beside its own.
  const yearOf = (lv: "elementary" | "middle" | "high") => d.latestYears?.[lv] ?? d.currentYear;
  const zonesFor = [
    yearLabel(yearOf("elementary")),
    ...(["middle", "high"] as const)
      .filter((lv) => yearOf(lv) !== yearOf("elementary"))
      .map((lv) => `${LEVEL_LABEL[lv].toLowerCase()} ${yearLabel(yearOf(lv))}`),
  ].join(", ");
  return (
    <>
      <div className="table-wrapper" style={{ marginTop: 10 }}>
        <table>
          <thead>
            <tr>
              <th style={{ width: 120 }} />
              <th>The page says</th>
              <th>It should say</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {d.levels.map((l) => {
              const verdict = VERDICT[l.verdict];
              const split = l.shares.length > 1;
              return (
                <tr key={l.level}>
                  <td className="text-sm">
                    <strong>{LEVEL_LABEL[l.level]}</strong>
                  </td>
                  <td style={verdict ? { textDecoration: "line-through", color: "var(--text-muted)" } : undefined}>{l.page || "—"}</td>
                  <td>
                    {verdict ? <strong>{l.proposed}</strong> : <span className="text-muted">{l.proposed} ✓</span>}
                    {split && (
                      <div className="text-muted text-sm">
                        Homes zoned: {l.shares.map((s) => `${s.name} ${s.homes}`).join(", ")}
                      </div>
                    )}
                    {l.thisYear && (
                      <div className="text-sm" style={{ color: "var(--warning)" }}>
                        This school year ({yearLabel(d.currentYear)}): {l.thisYear}
                      </div>
                    )}
                  </td>
                  <td>
                    {verdict && (
                      <span className={`badge ${verdict.cls}`} title={verdict.title}>
                        {verdict.label}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {d.pageSource === "static" && (
        <div className="text-sm" style={{ marginTop: 8 }}>
          {alert.name}&apos;s page is built by hand: edit its Schools section in the Wix editor, then mark this complete.
        </div>
      )}
      {d.staticPage && (
        <div className="text-sm" style={{ marginTop: 8 }}>
          {d.appliedAt ? <>Written to {writesTo(d)}. </> : null}
          {alert.name}&apos;s{" "}
          <a href={d.staticPage.url} target="_blank" rel="noreferrer">
            page ↗
          </a>{" "}
          is built by hand and names{" "}
          {[d.staticPage.says.elementary, d.staticPage.says.middle, d.staticPage.says.high].filter(Boolean).join(", ")}: edit its
          Schools section in the Wix editor; the to-do ticks itself once a scan finds it right.
        </div>
      )}
      {d.pageSource === "none" && (
        <div className="text-sm" style={{ marginTop: 8 }}>
          {alert.name} has no page yet, neither built by hand nor in {collectionLabel(d.site, d.collectionId)}: Apply makes its row there as a
          draft.
        </div>
      )}
      {schoolsMatch(alert) && !d.staticPage && (
        <div className="text-sm" style={{ marginTop: 8, color: "var(--success)" }}>
          The page now names these schools. Mark it complete.
        </div>
      )}
      <div className="text-muted text-sm" style={{ marginTop: 8 }}>
        {district}&apos; zones for {zonesFor}, at {d.homes} home{d.homes === 1 ? "" : "s"} in
        the village
        {d.placedBy === "subdivision" ? " (found by its MLS subdivision name)" : d.placedBy === "address" ? " (the address given by hand)" : ""}
        {d.sampleAddress && <>, e.g. {d.sampleAddress}</>}. Check one:{" "}
        {(["elementary", "middle", "high"] as const)
          .filter((lv, i, all) => all.findIndex((x) => d.links?.[x] === d.links?.[lv]) === i)
          .map((lv, i) => (
            <span key={lv}>
              {i > 0 && " · "}
              <a href={d.links?.[lv]} target="_blank" rel="noreferrer">
                {d.district === "manatee" ? "School Locator" : LEVEL_LABEL[lv]} ↗
              </a>
            </span>
          ))}
        {d.pageUrl && (
          <>
            {" "}
            ·{" "}
            <a href={d.pageUrl} target="_blank" rel="noreferrer">
              Village page ↗
            </a>
          </>
        )}
        {d.draft && <span className="badge badge-muted" style={{ marginLeft: 6 }}>draft</span>}
      </div>
      {d.notes?.length > 0 && (
        <ul className="text-muted text-sm" style={{ margin: "6px 0 0 18px", padding: 0 }}>
          {d.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </>
  );
}

function HoaCddSummary({ alert }: { alert: AlertView }) {
  const d = alert.detail as unknown as HoaCddDetail;
  const fees = (d.fees ?? []).map((f) => FEE_LABEL[f]).join(" and ");
  return (
    <div className="text-sm" style={{ marginTop: 8 }}>
      Check the {fees} {d.pages?.length ? "each page below states" : `on ${d.siteFees?.where ?? "the site"}`}: ask Claude for the
      current figures, edit the page if they&apos;ve changed, then pick Updated or No change.
      {!d.pages?.length && " Add the pages on the HOA/CDD Info tab and each gets its own to-do from the next check."}
      <span className="text-muted">
        {" "}
        {d.trigger === "hub" ? "Started from the Hub." : "Raised by the twice-yearly schedule."}
      </span>
    </div>
  );
}

export function AlertCard({ alert, onChange }: { alert: AlertView; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState<"dismiss" | "ignore" | null>(null);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [completed, setCompleted] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const site = String(alert.detail?.site ?? "");

  /** Set up village: its rows found or made as drafts, and filled in (villages/setup.ts). */
  async function setUp() {
    const lakewood = site === "lifeatlakewood.com";
    const where = lakewood ? "Village Details and Dynamic Village Pages" : "the Neighborhoods collection";
    if (!confirm(`Find or make ${alert.name}'s draft row${lakewood ? "s" : ""} in ${where}, and fill in the blank fields?`)) return;
    setSettingUp(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/internal/community-alerts/${alert.id}/setup`, { method: "POST" });
      if (!res.ok) setProblem((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setSettingUp(false);
      onChange();
    }
  }

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    setProblem(null);
    const failed = await patch(alert.id, body);
    if (failed) setProblem(failed);
    setBusy(false);
    onChange();
  }

  /**
   * The list finished, the person says it's done (Jeff, 2026-10-28): the
   * character celebrates and says so, the fireworks go up, the victory
   * plays, and the card stays a moment to say where it went.
   */
  async function complete() {
    setBusy(true);
    setProblem(null);
    const failed = await patch(alert.id, { complete: true });
    setBusy(false);
    if (failed) {
      setProblem(failed);
      onChange();
      return;
    }
    setCompleted(true);
    playSound(COMMUNITY_ALERT_DONE_SOUND);
    emitLeadEvent({
      type:
        alert.kind === "sold_out"
          ? "community_sold_out_done"
          : alert.kind === "school_zones"
            ? "community_schools_done"
            : alert.kind === "hoa_cdd"
              ? "community_fee_check_done"
              : "community_new_neighborhood_done",
      leadName: "",
      communityName: alert.name,
    });
    setTimeout(onChange, 2500);
  }

  /** Writes the schools to the site's collection; closed as done, and celebrated, when it lands. */
  async function apply() {
    if (!confirm(`Write these schools to ${alert.name}'s page on ${site}?`)) return;
    setBusy(true);
    setProblem(null);
    const failed = await patch(alert.id, { apply: true });
    setBusy(false);
    if (failed) {
      setProblem(failed);
      onChange();
      return;
    }
    setCompleted(true);
    playSound(COMMUNITY_ALERT_DONE_SOUND);
    emitLeadEvent({ type: "community_schools_done", leadName: "", communityName: alert.name });
    setTimeout(onChange, 2500);
  }

  const { settled, total } = alert.progress;
  const schools = alert.kind === "school_zones" ? (alert.detail as unknown as SchoolZonesDetail) : null;
  const canApply = schools !== null && canApplySchools(schools);
  const queued = schools !== null && applyQueued(schools);
  const listDone = alert.progress.complete || (alert.kind === "school_zones" && total === 0 && schoolsMatch(alert));
  const canIgnore = alert.kind === "new_neighborhood" || alert.kind === "announcement";
  const canWatch = alert.kind === "announcement";

  return (
    <div className="card" style={{ marginBottom: 12, ...siteStyle(site) }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <strong style={{ fontSize: 16 }}>{alert.name}</strong>
        <SiteTag domain={site} />
        <span className={`badge ${KIND_BADGE_CLASS[alert.kind]}`}>{KIND_BADGE[alert.kind]}</span>
        <span className="text-muted text-sm">raised {when(alert.createdAt)}</span>
        {total > 0 && (
          <span className="fp-progress" title={`${settled} of ${total} done or N/A`}>
            {settled} of {total} done
            <span className="fp-progress-track">
              <span className="fp-progress-fill" style={{ width: `${Math.round((settled / total) * 100)}%` }} />
            </span>
          </span>
        )}
      </div>

      {alert.kind === "sold_out" ? (
        <SoldOutSummary alert={alert} />
      ) : alert.kind === "announcement" ? (
        <AnnouncementSummary alert={alert} />
      ) : alert.kind === "school_zones" ? (
        <SchoolZonesSummary alert={alert} />
      ) : alert.kind === "hoa_cdd" ? (
        <HoaCddSummary alert={alert} />
      ) : (
        <NewNeighborhoodSummary alert={alert} />
      )}

      {total > 0 && (
        <div style={{ marginTop: 12 }}>
          {alert.items.map((item) => (
            <ItemRow key={item.key} item={item} busy={busy} act={(body) => act({ item: item.key, ...body })} />
          ))}
        </div>
      )}

      {(problem || (schools?.applyError && !queued)) && (
        <div className="text-sm" style={{ marginTop: 8, color: "var(--danger)" }}>
          {problem ?? `Apply all could not write it: ${schools?.applyError}`}
        </div>
      )}

      {completed ? (
        <div className="text-sm" style={{ marginTop: 12, color: "var(--success)", fontWeight: 600 }}>
          🎉 Mission complete. {alert.name} is closed and kept under History.
        </div>
      ) : queued ? (
        <div className="text-sm text-muted" style={{ marginTop: 12 }}>
          ⏳ Apply all is writing these schools to the website; the card closes once they land.
        </div>
      ) : null}

      {completed || queued ? null : canApply && !closing ? (
        <div style={{ marginTop: 12, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn btn-primary" disabled={busy} onClick={apply}>
            Apply to the website
          </button>
          <span className="text-muted text-sm">
            {(alert.detail as unknown as SchoolZonesDetail).wixItemId ? (
              <>
                Writes the schools to {alert.name}&apos;s row in {writesTo(alert.detail as unknown as SchoolZonesDetail)}
                {(alert.detail as unknown as SchoolZonesDetail).draft ? " (it stays a draft)" : ""}
                {(alert.detail as unknown as SchoolZonesDetail).staticPage ? "; the static page stays yours to edit." : " and closes the alert."}
              </>
            ) : (
              <>Makes a draft row for {alert.name} in {collectionLabel(site, (alert.detail as unknown as SchoolZonesDetail).collectionId)} with these schools and closes the alert.</>
            )}
          </span>
        </div>
      ) : listDone && !closing ? (
        <div style={{ marginTop: 12, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn btn-primary" disabled={busy} onClick={complete}>
            ✓ Mark complete
          </button>
          <span className="text-sm" style={{ color: "var(--success)" }}>
            Every item is done or N/A. Mark it complete to close it.
          </span>
        </div>
      ) : null}

      {!completed && !queued && (
        <div style={{ marginTop: 12, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {closing ? (
            <>
              <input
                className="form-input"
                style={{ flex: 1, minWidth: 220 }}
                placeholder={
                  closing === "ignore"
                    ? "Why? (optional, e.g. outside the area we cover)"
                    : alert.kind === "school_zones"
                      ? "Why? (e.g. the district's map is off here)"
                      : alert.kind === "hoa_cdd"
                        ? "Why? (e.g. checked another way this time)"
                      : canIgnore
                        ? "Why? (e.g. not ready yet)"
                      : "Why? (e.g. false alarm: the builder's page changed)"
                }
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                autoFocus
              />
              <button
                className="btn btn-sm btn-danger"
                disabled={busy || (closing === "dismiss" && !reason.trim())}
                onClick={() => act(closing === "ignore" ? { ignore: reason } : { dismiss: reason })}
              >
                {closing === "ignore" ? "Ignore" : "Dismiss"}
              </button>
              <button
                className="btn btn-sm btn-secondary"
                onClick={() => {
                  setClosing(null);
                  setReason("");
                }}
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              {alert.kind === "new_neighborhood" && (
                <button
                  className="btn btn-sm btn-primary"
                  disabled={busy || settingUp}
                  onClick={setUp}
                  title="Find or make the village's draft rows and fill in their blank fields from the builder's and the community's pages"
                >
                  {settingUp ? "Setting up… (a minute or two)" : alert.detail?.setup ? "Set up again" : "Set up village"}
                </button>
              )}
              {canWatch && (
                <button
                  className="btn btn-sm btn-primary"
                  disabled={busy}
                  onClick={() => act({ watch: true })}
                  title="Put it on the watch list; the daily scan raises it once homes are for sale"
                >
                  Watch for homes
                </button>
              )}
              {canIgnore && (
                <button className="btn btn-sm btn-secondary" onClick={() => setClosing("ignore")} title="Never raise this neighborhood again">
                  Ignore…
                </button>
              )}
              <button
                className="btn btn-sm btn-secondary"
                onClick={() => setClosing("dismiss")}
                title={canIgnore ? "Close it for now: raised again in 30 days if homes are still listed" : "Close it without the list done"}
              >
                Dismiss…
              </button>
              {canIgnore && (
                <span className="text-muted text-sm">
                  Ignore never asks again; Dismiss asks again in 30 days{canWatch ? " if it turns up again" : " if homes are still listed"}.
                </span>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ItemRow({ item, busy, act }: { item: Item; busy: boolean; act: (body: Record<string, unknown>) => void }) {
  const state = item.state;
  const done = Boolean(state?.done_at);
  const na = Boolean(state?.not_applicable);
  const [note, setNote] = useState("");
  const [editingNote, setEditingNote] = useState(false);

  function editNote() {
    setNote(state?.note ?? "");
    setEditingNote(true);
  }

  const byHub = done && item.auto && !state?.by_hand;

  return (
    <div style={{ display: "flex", gap: 10, padding: "8px 0", borderTop: "1px solid var(--border)", alignItems: "flex-start" }}>
      <input
        type="checkbox"
        style={{ marginTop: 3, width: 16, height: 16 }}
        checked={done}
        disabled={busy || na || (Boolean(item.choices) && !done)}
        title={item.choices && !done ? "Pick an answer" : undefined}
        onChange={(e) => act({ done: e.target.checked })}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ textDecoration: na ? "line-through" : undefined, color: done || na ? "var(--text-muted)" : undefined }}>
          {item.label}
          {byHub && <span className="badge badge-success" style={{ marginLeft: 6 }}>checked by the Hub</span>}
          {item.auto && !done && !na && <span className="badge badge-muted" style={{ marginLeft: 6 }}>checks itself</span>}
          {na && <span className="badge badge-muted" style={{ marginLeft: 6 }}>N/A</span>}
          {item.url && (
            <>
              {" "}
              <a href={item.url} target="_blank" rel="noreferrer" className="text-sm">
                Open page ↗
              </a>
            </>
          )}
        </div>
        {item.hint && <div className="text-muted text-sm" style={{ marginTop: 2 }}>{item.hint}</div>}
        {item.choices && !na && (
          <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
            {item.choices.map((c) => {
              const picked = state?.choice === c.value && done;
              return (
                <button
                  key={c.value}
                  className={`btn btn-sm ${picked ? "btn-primary" : "btn-secondary"}`}
                  disabled={busy}
                  onClick={() => act(picked ? { done: false } : { done: true, choice: c.value })}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        )}
        {editingNote ? (
          <input
            className="form-input"
            style={{ marginTop: 6 }}
            placeholder="Note"
            value={note}
            autoFocus
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            }}
            onBlur={() => {
              setEditingNote(false);
              if (note !== (state?.note ?? "")) act({ note });
            }}
          />
        ) : (
          state?.note && (
            <div className="text-sm" style={{ marginTop: 4 }}>
              📝 {state.note}
            </div>
          )
        )}
      </div>
      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
        <button className="btn btn-sm btn-secondary" disabled={busy} onClick={editNote}>
          {state?.note ? "Edit note" : "Note"}
        </button>
        <button
          className="btn btn-sm btn-secondary"
          disabled={busy}
          title={na ? "This item applies after all" : "This item doesn't apply to this neighborhood"}
          onClick={() => act({ notApplicable: !na })}
        >
          {na ? "Applies" : "N/A"}
        </button>
      </div>
    </div>
  );
}
