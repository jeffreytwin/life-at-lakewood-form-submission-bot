// Generic Claude-extraction engine (extraction_method: fetch_claude).
//
// Fetches a builder's community page, strips it to readable text plus image
// URLs, and has Claude extract the floor plans as structured data via a
// forced tool call. Far more durable against site redesigns than selectors:
// this one engine covers the 24 server-rendered builders.
//
// A community page is a list, so it carries what a list carries: name,
// beds, baths, size, price, one picture. Each plan's own page is read
// after it for what only that page holds — the garages, the builder's
// description, the virtual tour and the interior pictures (Jeff,
// 2026-09-21, Stock Luxury Homes). A plan whose page cannot be read keeps
// what the list gave it.

import Anthropic from "@anthropic-ai/sdk";
import { logger } from "@/lib/shared/logger";
import { recordUsage } from "@/lib/floorplans/ai-usage";
import { createHash } from "node:crypto";
import { digestOf, readVersion, rememberRead, rememberedRead, variantOf } from "@/lib/floorplans/page-reads";
import { runContext } from "@/lib/floorplans/run-context";
import { isWeekleyPage, weekleyCards, weekleyDrawingsFor, weekleyFacts, weekleyPictures, weekleyTour } from "@/lib/floorplans/extractors/weekley";
import { captionedCarousel, documentBase, drawingsMarked, drawingsNamed, elevationPictures, firstGallery, picturesNamedFor, fullSize, imageAddress, lightboxGallery, namedGallery, onePerPicture, payloadGallery, pictureFallbacks, pictureKey } from "@/lib/floorplans/extractors/plan-page";
import { standingDrawings } from "@/lib/floorplans/extractors/standing-pictures";
import { classifyRoom, fileNameWords, orderGallery } from "@/lib/floorplans/gallery-order";
import { pageLooksUnrendered } from "@/lib/floorplans/extractors/rendered";
import { planViewerExtras, type PlanViewerExtras } from "@/lib/floorplans/extractors/planviewer";
import { asTour, bathsStated, namesAnAddress, planInHomeLabel, streetAlone, weekleyCounts } from "@/lib/floorplans/standardize";
import { looksLikeHighlights, looksLikeSpecList, looksLikeTagline, writtenInSentences } from "@/lib/floorplans/description";
import { seriesOf as seriesOfPage } from "@/lib/floorplans/series-labels";
import { ashtonPictures, ashtonTour, isAshtonPage } from "@/lib/floorplans/extractors/ashton";
import { isMedallionPage, medallionTour } from "@/lib/floorplans/extractors/medallion";
import { isPerryPage, perryHomePicture } from "@/lib/floorplans/extractors/perry";
import { isRichmondPage, richmondHeroPictures, richmondHomeGallery, richmondTour } from "@/lib/floorplans/extractors/richmond";
import { isWilliamRyanPage, williamRyanPictures } from "@/lib/floorplans/extractors/william-ryan";
import { relatedNameFromPage } from "@/lib/floorplans/quick-move-ins";
import { type GalleryMeta, type NormalizedPlan, type Room, normKey } from "@/lib/floorplans/types";

/**
 * The model that reads a plan's own page: Haiku 5.5, not Sonnet 5. Those
 * reads were some 80% of what a sync spent (Jeff, 2026-10-08: about $16
 * a day at $2/$10 a million tokens, where Haiku 5.5 asks $0.10/$0.50).
 * Set beside what Sonnet had read off 40 of the same pages, Haiku thinking
 * at medium effort gave the same price and size on every one, and the same
 * beds and garages on all but one or two (scripts/floorplan-model-compare.ts);
 * and what a plan's page gives only fills what its list left blank.
 * The model is part of what a saved read is kept under (variantOf), so the
 * first run after a change of model reads every plan's page again, once.
 */
export const PLAN_READ_MODEL = "claude-haiku-5-5";
/**
 * The model that reads a list. Still Sonnet 5: a list says which plans and
 * homes there are and what they are called, and Haiku named some of them
 * otherwise ("Sea Mist 8" for Sonnet's "Sea Mist", an address without its
 * town), which the review queue would have shown as one plan gone and
 * another come. Lists are a fifth of the spend.
 */
export const LIST_READ_MODEL = "claude-sonnet-5";
/**
 * How a plan's page is asked. Not with the tool forced: on Haiku 5.5 a
 * forced tool call skips thinking, and asked so it read David Weekley's
 * label-then-figure specs wrongly and gave an M/I home 2 bedrooms for 4.
 * Let it think first, at medium effort, and ask for the tool in words.
 */
export const PLAN_READ_EFFORT = "medium";
export const PLAN_READ_SYSTEM = "Answer by calling the report_plan_page tool once.";
/** Room for the answer about one plan's page, the thinking before it included. */
const PLAN_TOKENS = 16_000;
/**
 * How long a rendering run may spend in the browser. Under the function's
 * own ceiling with room for the reads and the diff that follow, so a slow
 * community finishes with what it has rather than being killed mid-run.
 */
const RENDER_RUN_MS = 190_000;
/**
 * Room for the answer about one listing page. A community with a dozen
 * plans, each with a dozen pictures whose URLs run long, needs more than
 * the 8k this used to have — that ceiling is what cut Ryan's and Pulte's
 * answers in half. The second figure is the retry, for the rare page that
 * needs more still. Ashton Woods' Oakfield Trails, both its series and
 * their homes on one page, outgrew 16k (2026-10-09). Room is not paid for
 * until it is written, and the read is streamed, so it is generous.
 */
const LIST_TOKENS = 32_768;
const LIST_TOKENS_AGAIN = 65_536;
/**
 * How much of a page is read. Pulte's community pages are 7MB and distill
 * to 370,000 characters — the plans start a third of the way in and run
 * most of the rest — so the old 90,000 cut the list in half and handed the
 * model an entry chopped in two (Jeff, 2026-09-22). This holds such a page
 * whole; the model's context is far larger still, and a page that has to
 * be cut at all now says so.
 */
const MAX_CONTENT_CHARS = 400_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!client) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("Missing ANTHROPIC_API_KEY");
    client = new Anthropic({ apiKey });
  }
  return client;
}

/** A tool answer with its blanks taken out, so "" and 0 read as the page saying nothing. Exported for tests. */
export function withoutBlanks<T extends object>(value: T): T {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== 0 && !(typeof v === "string" && !v.trim()))
  ) as T;
}

export const EXTRACT_TOOL: Anthropic.Tool = {
  name: "report_floor_plans",
  description: "Report every floor plan / home model found on the page.",
  input_schema: {
    type: "object" as const,
    properties: {
      plans: {
        type: "array",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "Plan/model name exactly as shown" },
            price: { type: "number", description: "Base price in dollars; omit if not shown, or if the page gives only a range such as 'Low $500s' or 'High $400s' rather than a price" },
            beds: { type: "string", description: "Bedrooms, e.g. '3' or '3 - 4'" },
            baths: { type: "string", description: "Bathrooms, e.g. '2' or '2.5 - 3'" },
            sqft: { type: "number", description: "Living (heated) square footage, never a total or under-roof figure given beside it; where the living area itself is a range such as '2719 - 2740', the larger figure" },
            garages: { type: "string", description: "Garage count, e.g. '2 car'" },
            homeType: { type: "string", description: "e.g. 'Single Family Home', 'Townhome'" },
            quickMoveIn: { type: "boolean", description: "True if this is a quick move-in / inventory home (often has a street address)" },
            seriesOfPlans: { type: "boolean", description: "True when this entry is not one plan but a group of plans with a page of its own — a series, collection or lot width (\"Seaire 40'\", \"The Townhomes\"), usually showing its own counts of plans and homes (\"3 Plans\", \"9 Homes\") and ranges of sizes and prices. Report it once, with its page link in sourceUrl; its plans are read from that page" },
            relatedPlanName: { type: "string", description: "For a quick move-in: the name of the floor plan it is built from, where the page gives one — an inventory listing usually prints it above the address. Where the page gives a plan both a code and a name (\"Plan B929 The Waterway\"), the name (\"The Waterway\")" },
            builder: { type: "string", description: "The builder this entry's own card names, where the page labels each entry with its builder — a community's own site listing several builders' homes (\"Builder: David Weekley Homes\"); omit if the page gives none" },
            sourceUrl: { type: "string", description: "Absolute URL of the plan's detail page if linked" },
            description: { type: "string", description: "The builder's own description of the plan, copied exactly as the page writes it, word for word, nothing reworded or shortened, without a heading or title above it; omit if the page gives none" },
            virtualTourUrl: { type: "string", description: "Absolute URL of a virtual tour / 3D walkthrough for this plan; omit if none" },
            photoImages: { type: "array", items: { type: "string" }, description: "Absolute URLs of photo/rendering images for this plan, in display order" },
            blueprintImages: { type: "array", items: { type: "string" }, description: "Absolute URLs of floor plan DRAWINGS/blueprints for this plan (not photos)" },
          },
          required: ["name"],
        },
      },
    },
    required: ["plans"],
  },
};

/**
 * The same tool held to its schema, for the page whose list came back as
 * one string of text that would not parse — Perry's and KB's did, at
 * both ceilings (2026-09-23). Strict is the second ask, not the first: a
 * strict schema with a dozen optional fields is refused as "too complex",
 * so every field is required and a blank ("" or 0) says the page gave
 * none (withoutBlanks) — and asked that way, Claude left out the plans'
 * own page links that the loose ask gives (Homes by Towne), which is what
 * the rest of the run reads each plan's pictures and facts from.
 */
export const EXTRACT_TOOL_STRICT: Anthropic.Tool = (() => {
  const loose = EXTRACT_TOOL.input_schema as { properties: { plans: { items: { properties: Record<string, { description?: string }> } } } };
  const fields = loose.properties.plans.items.properties;
  const properties = Object.fromEntries(
    Object.entries(fields).map(([key, field]) => [
      key,
      { ...field, description: (field.description ?? "").replace(/;?\s*omit if (?:not shown|none|the page gives none)/i, "; 0 or empty if the page gives none") },
    ])
  );
  return {
    ...EXTRACT_TOOL,
    strict: true,
    input_schema: {
      type: "object" as const,
      properties: {
        plans: {
          type: "array",
          items: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
        },
      },
      required: ["plans"],
      additionalProperties: false,
    },
  };
})();

export interface ExtractedPlan {
  name: string;
  price?: number;
  beds?: string;
  baths?: string;
  sqft?: number;
  garages?: string;
  homeType?: string;
  quickMoveIn?: boolean;
  relatedPlanName?: string;
  sourceUrl?: string;
  description?: string;
  virtualTourUrl?: string;
  photoImages?: string[];
  blueprintImages?: string[];
  seriesOfPlans?: boolean;
  builder?: string;
}

/**
 * A builder's name down to what tells it from another's: "David Weekley
 * Homes" and "David Weekley" are one builder, "Homes by WestBay" and "West
 * Bay" too, and a card's own label ("Builder: Privada Homes") is the name.
 */
function builderWords(name: string | null | undefined): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(?:builders?|homes?|by|the|inc|llc)\b/g, " ")
    .replace(/\s+/g, "");
}

/**
 * A page's entries without the ones it gives to another builder. A
 * community's own site lists every builder's homes on one page and labels
 * each: gracewatersrq.com sends all sixteen of Gracewater's, ten "Builder:
 * Privada Homes" and six "Builder: David Weekley Homes", whatever its
 * builder filter is set to, and read for Privada the six came through as
 * Privada's — three David Weekley homes went on the site under the wrong
 * builder, one of them beside David Weekley's own listing of it at another
 * price (Jeff, 2026-12-02).
 *
 * Only a page that gives some entries to this builder and others to
 * another is taken for such a page. Where no entry carries this builder's
 * name, nothing is left out: a name a builder sells under (Del Webb, for
 * Pulte) is not another builder, and a page emptied by it would read as
 * every plan gone. An entry with no builder named stays. Pure; exported
 * for tests.
 */
export function ofThisBuilder<T extends { builder?: string }>(entries: T[], builder: string | null | undefined): T[] {
  const own = builderWords(builder);
  if (!own) return entries;
  const named = entries.map((entry) => builderWords(entry.builder));
  if (!named.some((n) => n === own) || !named.some((n) => n && n !== own)) return entries;
  return entries.filter((_, i) => !named[i] || named[i] === own);
}

/** Strip HTML to visible text; keep img/link URLs as annotations. */
/**
 * The model answers with a list, all but always. When it does not — a
 * string, an object, a half-written answer that ran out of room — a spread
 * or a .filter turns into a crash a page further on, and the run's error
 * reads like a bug in the Hub rather than a page that could not be read.
 * So every list off a tool call comes through here.
 */
/**
 * A list, including one the model handed back as text. Asked for an array
 * it occasionally returns the array serialised — Pulte's community page
 * did it twice running, at both ceilings, so it is the answer the page
 * draws rather than an answer cut short. The list is what matters, not how
 * it was spelled; anything that will not parse into one is still nothing.
 */
export function asList<T>(value: unknown): T[] | null {
  if (Array.isArray(value)) return value as T[];
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch {
    return null;
  }
}

function listOf<T>(value: unknown): T[] {
  return asList<T>(value) ?? [];
}

/**
 * The picture addresses in a list Claude gave, and nothing else. Asked for
 * the pictures of a page whose images carry their names but not yet their
 * addresses, Claude handed back the names — "Exterior CO2", "Elevation
 * FM1" — as if they were pictures (Pulte, 2026-09-23), and a name is not
 * something a site can show. Only an absolute web address is kept.
 * Nor is a document a picture: SimplyDwell links each plan's
 * "SimplyDwell_OakFloorplan_R3.pdf" beside its drawing, it came back as
 * one of Oak's and Pine's drawings, and since Wix takes no PDF for a
 * picture nothing of either plan was written, twice (Jeff, 2026-12-03).
 * Exported for tests.
 */
export function pictureAddresses(value: unknown): string[] {
  return listOf<unknown>(value)
    .filter((u): u is string => typeof u === "string" && /^https?:\/\/[^\s]+$/i.test(u.trim()))
    .map((u) => u.trim())
    .filter((u) => !isDocument(u));
}

/** An address that ends in a document's name, whatever follows its "?" or "#". */
function isDocument(url: string): boolean {
  return /\.pdf$/i.test(url.replace(/[?#].*$/, ""));
}

/**
 * How a page is got. Everything after this point is the same whichever it
 * is — the same distillation, the same reads, the same diff — so a builder
 * whose pages are empty without a browser differs from the rest in one
 * line (render.ts).
 *
 * A reader may also be asked to press something before it reads: a page
 * that keeps its homes for sale behind a tab rather than on an address of
 * its own has to be opened there first (Richmond American, Jeff
 * 2026-09-22). Only a browser can press anything, so a plain fetch
 * ignores the ask and says it pressed nothing, and the caller leaves that
 * page alone.
 */
export interface ReadOptions {
  /** Labels of the control to press, the first one the page has. */
  press?: readonly string[];
}

export type PageReader = (
  url: string,
  opts?: ReadOptions
) => Promise<{ url: string; html: string; pressed?: string | null }>;

export const fetchPage: PageReader = async (url) => {
  const res = await fetch(url, {
    headers: { "user-agent": UA, accept: "text/html" },
    redirect: "follow",
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`fetch ${url}: ${res.status}`);
  return { url: res.url || url, html: await res.text() };
};

/**
 * A tag, read whole: a quoted attribute may hold a ">" of its own. Homes by
 * Towne's pages keep their data as JSON in an attribute, and a stripper
 * that ended every tag at the first ">" left three million characters of
 * that JSON in the text Claude read — every plan came back the same size
 * (2026-09-23). A "<" that does not open a tag name is text.
 */
const TAG_BODY = `(?:"[^"]*"|'[^']*'|[^'">])*`;
const ANY_TAG = new RegExp(`<[/!]?[a-zA-Z][^\\s/>]*${TAG_BODY}>`, "g");
const IMG_TAG = new RegExp(`<img\\b${TAG_BODY}>`, "gi");
const A_TAG = new RegExp(`<a\\b${TAG_BODY}>`, "gi");

function attrOf(tag: string, name: string): string | null {
  return tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"))?.slice(1).find((v) => v != null)?.trim() || null;
}

/**
 * The address a picture shows: its own, or the one a lazy page keeps in
 * data-src behind a placeholder, or the largest of the sizes it offers.
 */
function pictureOf(tag: string): string | null {
  // Not a picture a script joins from two halves (Pulte's carousels): a
  // community page carries every plan's carousel, and handed all of them
  // Riversong's page ran past what Claude is given before its plans began
  // (2026-09-23). A plan's own carousel is read off its markup instead
  // (captionedCarousel).
  const offered = [attrOf(tag, "data-src"), attrOf(tag, "data-lazy-src"), attrOf(tag, "data-lazy"), attrOf(tag, "src"), imageAddress(tag, { joined: false })];
  return offered.find((u): u is string => Boolean(u) && !/^data:/i.test(u!)) ?? null;
}

/**
 * A picture nobody is meant to see: a tracking pixel drawn at zero or one
 * pixel a side. Kolter's pages carry one whose address ends in a fresh
 * random number on every load, so no two reads of a Kolter page distilled
 * to the same text, and not one of its pages was ever read from memory
 * (page-reads.ts; 2026-09-30, 0 of 41). A one-pixel placeholder holding
 * its real picture in data-src is a picture.
 */
function isPixel(tag: string): boolean {
  const tiny = (name: string) => /^[01](?:px)?$/.test(attrOf(tag, name) ?? "");
  if (!tiny("width") && !tiny("height")) return false;
  return !(attrOf(tag, "data-src") || attrOf(tag, "data-lazy-src") || attrOf(tag, "data-lazy"));
}

/**
 * A class or id token of a block that says nothing about the plan and
 * reads differently from one load to the next:
 * - the social feed widgets builders embed: Smash Balloon (Neal),
 *   Elfsight, Juicer, Curator, Taggbox, POWR;
 * - a form's honeypot field (Gravity Forms), whose label is picked at
 *   random on every load — "Facebook", "Instagram", "Phone", "Comments" —
 *   with the words "This field is for validation purposes and should be
 *   left unchanged" beneath it. Every Neal and Medallion page carries one
 *   (2026-09-30: what fp_page_reads.last_change showed once a read kept
 *   its text).
 */
const NOISE_BLOCK = /^(?:sb_instagram|sbi|sbi_images|instagram-feed|insta-feed|instafeed|juicer-feed|curator-feed|taggbox|tagembed|social-feed|elfsight-app(?:-[\w-]*)?|powr-instagram(?:-[\w-]*)?|gfield--type-honeypot|gform_validation_container)$/i;
const OPEN_TAG = /^<([a-zA-Z][^\s/>]*)/;

function isNoiseBlock(tag: string): boolean {
  return `${attrOf(tag, "id") ?? ""} ${attrOf(tag, "class") ?? ""}`.split(/\s+/).some((token) => NOISE_BLOCK.test(token));
}

/**
 * The page without its social feed widgets and honeypot fields
 * (NOISE_BLOCK). Neal's pages each carry their Instagram feed — the twenty
 * latest posts, pictures and words — so a new post changed the text of
 * every Neal page, and none read the same as the night before (2026-09-30:
 * 42 of Windward's 45 pages read again, nothing found changed). A feed is
 * not the plan's facts even when a post names a price, so the block goes
 * whole, nested tags and all; a block that never closes is left as it is.
 * Exported for tests.
 */
export function dropNoiseBlocks(html: string): string {
  const tags = new RegExp(ANY_TAG.source, "g");
  let out = "";
  let from = 0;
  let m: RegExpExecArray | null;
  while ((m = tags.exec(html))) {
    const tag = m[0];
    const open = tag.match(OPEN_TAG);
    if (!open || tag.endsWith("/>") || !isNoiseBlock(tag)) continue;
    const end = blockEnd(html, open[1], tags.lastIndex);
    if (end < 0) continue;
    out += html.slice(from, m.index) + " ";
    from = end;
    tags.lastIndex = end;
  }
  return out + html.slice(from);
}

/**
 * Where the block a tag opens ends: just past its closing tag, counting
 * the same tag nested inside it, from `from` (just past the opening tag).
 * -1 for a block that never closes.
 */
function blockEnd(html: string, tagName: string, from: number): number {
  const same = new RegExp(`<(/?)${tagName.toLowerCase()}(?=[\\s/>])${TAG_BODY}>`, "gi");
  same.lastIndex = from;
  let depth = 1;
  let n: RegExpExecArray | null;
  while ((n = same.exec(html))) {
    if (n[0].endsWith("/>")) continue;
    depth += n[1] ? -1 : 1;
    if (depth === 0) return n.index + n[0].length;
  }
  return -1;
}

/** A price-toggle's figure and its "/month*" after it: what a block with a total price shows. */
const TOGGLE_VALUE = new RegExp(`(<[a-zA-Z][^\\s/>]*\\s${TAG_BODY}class\\s*=\\s*"[^"]*price-value[^"]*"${TAG_BODY}>)[^<]*`, "gi");
const TOGGLE_SUFFIX = new RegExp(`(<[a-zA-Z][^\\s/>]*\\s${TAG_BODY}class\\s*=\\s*"[^"]*price-suffix[^"]*"${TAG_BODY}>)[^<]*`, "gi");

/**
 * The page with each price shown as the whole price where it shows a
 * monthly payment by default. Starlight writes "Starting at $2401/month*"
 * on every plan and keeps the price itself in the block's
 * data-total-price, which its "Total Price" switch puts in place of the
 * payment; the text Claude was given said only $2,401 a month, and seven
 * of Oakfield Lakes' eleven plans went to the queue without a price
 * (Jeff, 2026-10-06). Within such a block the figure is the total and
 * the "/month*" goes; a block with no figure to put it in is given the
 * total after its opening tag. Exported for tests.
 */
export function withTotalPrices(html: string): string {
  const tags = new RegExp(ANY_TAG.source, "g");
  let out = "";
  let from = 0;
  let m: RegExpExecArray | null;
  while ((m = tags.exec(html))) {
    const tag = m[0];
    const open = tag.match(OPEN_TAG);
    const total = Number((attrOf(tag, "data-total-price") ?? "").replace(/[$,\s]/g, ""));
    if (!open || tag.endsWith("/>") || !(total > 0)) continue;
    const end = blockEnd(html, open[1], tags.lastIndex);
    if (end < 0) continue;
    const shown = total.toLocaleString("en-US");
    const inner = html.slice(tags.lastIndex, end);
    const valued = inner.replace(TOGGLE_VALUE, (_, opening: string) => opening + shown).replace(TOGGLE_SUFFIX, (_, opening: string) => opening);
    out += html.slice(from, tags.lastIndex) + (valued !== inner ? valued : ` $${shown} ` + inner);
    from = end;
    tags.lastIndex = end;
  }
  return out + html.slice(from);
}

/** A page as Claude is given it: its text, with its pictures and links as markers. Exported for the connection check. */
export function distill(html: string, pageUrl: string): string {
  const baseUrl = documentBase(html, pageUrl);
  const abs = (u: string) => {
    try {
      return new URL(u, baseUrl).href;
    } catch {
      return u;
    }
  };
  // A picture written into the page itself ("data:image/png;base64,...")
  // is not an address anyone can use, and one of them can be longer than
  // the rest of the page: Homes by Towne's plan pages distilled to 3.4
  // million characters and every read was cut at the ceiling (2026-09-23).
  const marker = (kind: string, url: string) => (/^data:/i.test(url) ? " " : ` [${kind} ${abs(url)}] `);
  // A menu or footer is dropped unless it carries what a list of homes
  // does — a price, a size, a bed or bath count — or links to pages
  // beneath this one: Kolter keeps Woodland Preserve's plans in a <nav>
  // of names and pictures, and they came back as none once menus went
  // (2026-09-23).
  const beneath = (() => {
    try {
      const u = new URL(pageUrl);
      return `${u.origin}${u.pathname.replace(/\/+$/, "")}/`;
    } catch {
      return null;
    }
  })();
  const chromeOnly = (block: string): string => {
    const words = block.replace(/<[^>]+>/g, " ");
    if (/\$\s?\d{2,3}(?:,\d{3}|k\b)|\bsq\.?\s?ft\b|square feet|\b\d\s*(?:beds?|bedrooms?|baths?|bathrooms?)\b/i.test(words)) return block;
    const linksBeneath = [...block.matchAll(A_TAG)].some((m) => {
      const href = attrOf(m[0], "href");
      const to = href ? abs(href) : "";
      return Boolean(beneath) && to.startsWith(beneath!) && to.length > beneath!.length;
    });
    return linksBeneath ? block : " ";
  };
  const withoutScripts = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ");
  // A builder's Instagram feed says nothing about the plan and changes
  // with every post; a form's honeypot label changes with every load
  // (dropNoiseBlocks).
  // A price shown as a monthly payment is shown whole (withTotalPrices).
  const withImgs = dropNoiseBlocks(withTotalPrices(withoutScripts))
    // The site's own menus and footer say nothing about a community, and on
    // a big builder's page they are much of what there is to read. Only
    // those that say nothing about homes, though: Kolter's plans came back
    // as none once its menus went (Woodland Preserve, 2026-09-23).
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, chromeOnly)
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, chromeOnly)
    .replace(IMG_TAG, (tag) => {
      if (isPixel(tag)) return " ";
      const src = pictureOf(tag);
      return src ? marker("IMG", src) : " ";
    })
    .replace(A_TAG, (tag) => {
      const href = attrOf(tag, "href");
      return href && !href.startsWith("#") ? marker("LINK", href) : " ";
    });
  const text = withImgs
    .replace(ANY_TAG, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length > MAX_CONTENT_CHARS) {
    logger.warn("Page too long to read whole", {
      url: baseUrl,
      chars: text.length,
      read: MAX_CONTENT_CHARS,
    });
  }
  return text.slice(0, MAX_CONTENT_CHARS);
}

const money = (n: number | undefined) =>
  typeof n === "number" && n > 0 ? "$" + n.toLocaleString("en-US") : null;

/**
 * A price read off a page, or none where the page gives only a bracket.
 * Homes by Towne prices some plans as "High $400s" or "Low $500s", which
 * the reading gave back as $400,000 and $500,000 — Galley, in the high
 * $400s, went to the site at $400,000 (Shellstone, 2026-10-02). A round
 * price whose bracket the page shows ("$400s", "$400Ks", "$1.2Ms"), and
 * which the page never writes out, is the bracket. Exported for tests.
 */
export function statedPrice(price: number | null | undefined, text: string): number | null {
  if (typeof price !== "number" || !(price > 0)) return null;
  if (price % 10_000 !== 0) return price;
  const written = new RegExp(`\\$\\s?${price.toLocaleString("en-US")}(?![\\d,])|\\$\\s?${price}(?!\\d)`);
  if (written.test(text)) return price;
  const hundreds = Math.floor(price / 100_000) * 100;
  const millions = price >= 1_000_000 && price % 100_000 === 0 ? String(price / 1_000_000) : null;
  const bracket = new RegExp(
    `\\$\\s?${hundreds}(?:,000)?K?'?s\\b` + (millions ? `|\\$\\s?${millions.replace(".", "\\.")}\\s?M(?:'?s\\b|illions)` : ""),
    "i"
  );
  return bracket.test(text) ? null : price;
}

/**
 * A size read off a page, as the larger end where the page gives it as a
 * range. David Weekley's plans read "Sq Ft 2719 - 2740", and a read gave
 * one end one night and the other the next, so The Bradson went from
 * 2,719 to 2,740 and back (Jeff, 2026-10-07: the top of the range is the
 * plan's size, as with beds and baths). Only a range the plan's own name
 * heads is its size ("The Bradson From: $469,990 | Sq. Ft: 2719 - 2740"):
 * a community heads its plans with the span of all of them, and Neal
 * Signature's Waterbury Park page reads "3,138 – 4,189 Sq. Ft." over Palm
 * Bay 2, 3,138 Sq. Ft., which was proposed at 4,189 (Jeff, 2026-10-07).
 * What lies between the name and the range is a card's or a title's, not
 * a sentence about the community. Exported for tests.
 */
export function statedSqft(sqft: number | null | undefined, text: string, name: string | null | undefined): number | null {
  if (typeof sqft !== "number" || !(sqft > 0)) return null;
  const nameWords = (name ?? "").trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!nameWords.length) return sqft;
  const heading = new RegExp(`(?<![\\w])${nameWords.join("\\s+")}(?![\\w])`, "gi");
  const range = /(\d{1,2},?\d{3})\s*(?:-|–|—|to)\s*(\d{1,2},?\d{3})(?![\d,])/;
  const figure = (s: string) => Number(s.replace(/,/g, ""));
  // The words alone: a picture's or a link's address between a name and its size is no distance.
  const said = text.replace(/\[(?:IMG|LINK) [^\]]*\]/g, " ").replace(/\s+/g, " ");
  for (const named of said.matchAll(heading)) {
    // What the name heads: as far as its card or title goes.
    const after = said.slice(named.index! + named[0].length, named.index! + named[0].length + SIZE_REACH);
    const m = after.match(range);
    if (!m || figure(m[1]) !== sqft || !(figure(m[2]) > sqft)) continue;
    // A card or a title between the two, not prose: The Willows' page says
    // "Harbour, Nevis, Grenada 2, Bermuda and St. Thomas. Configurations
    // range from 1,524 to 2,327 square feet" of the whole community, and
    // Harbour, 1,524, was proposed at 2,327 (Jeff, 2026-10-07).
    const between = after.slice(0, m.index).replace(/\bSq\.\s*/gi, "Sq ");
    if (/[.;!?]\s|,\s|\s(?:and|range|ranging|between)\b/i.test(between)) continue;
    return figure(m[2]);
  }
  return sqft;
}

/**
 * The living area where a reading gave the total beside it. Kolter's
 * plan pages read "Living Area Sq. Ft. 2,586 3,405 Total Sq. Ft.", and a
 * read gave the Rachel 3,405; all seven Woodland Preserve plans were
 * proposed at their totals (Jeff, 2026-10-07: the living area, the smaller,
 * is the plan's size). A figure the page labels a total, with a living
 * area labeled beside it, is that living area. Exported for tests.
 */
export function livingSqft(sqft: number | null | undefined, text: string): number | null {
  if (typeof sqft !== "number" || !(sqft > 0)) return null;
  const said = text.replace(/\[(?:IMG|LINK) [^\]]*\]/g, " ").replace(/\s+/g, " ");
  const total = new RegExp(`(?<![\\d,])(?:${sqft}|${sqft.toLocaleString("en-US")})\\s*Total\\s+Sq\\.?\\s*F(?:ee)?t`, "gi");
  const living = /Living\s+(?:Area\s+)?Sq\.?\s*F(?:ee)?t\.?\s*:?\s*(\d{1,2},?\d{3})(?![\d,])|(?<![\d,])(\d{1,2},?\d{3})\s*(?:Living\s+Area\s+Sq\.?\s*F(?:ee)?t|Sq\.?\s*F(?:ee)?t\.?\s*Living)/i;
  for (const m of said.matchAll(total)) {
    const near = said.slice(Math.max(0, m.index! - 80), m.index! + m[0].length + 80);
    const l = near.match(living);
    const figure = Number((l?.[1] ?? l?.[2] ?? "").replace(/,/g, ""));
    if (figure > 0 && figure < sqft) return figure;
  }
  return sqft;
}

/**
 * A plan's name as the page prints it, where a reading took a number into
 * it that is not part of it. SimplyDwell's Deer Park cards read "Cassia 2
 * Beds 2 Bath" under a link to ".../cassia-2/", and a reading named the
 * plan "Cassia 2" — "Sabal 2" too, its card "Sabal 3 Beds" on
 * ".../sabal-2/" — so five plans on the site came up for removal and the
 * same five were offered as new, one night one way and another night back
 * (Jeff, 2026-10-28). A name ending in a number the page prints only as the
 * plan's count of beds, baths or garages after it, or never prints at all,
 * is the name before the number, where the page prints that. A number
 * that is part of the name stays: "Cedar 2 3 Beds" is Cedar 2, and Palm
 * Bay 2 is printed "Palm Bay 2, 3,138 Sq. Ft.". Exported for tests.
 */
export function statedName(name: string, counts: { beds?: string | null; baths?: string | null; garages?: string | null }, text: string): string {
  const m = name.match(/^(.*\S)\s+(\d{1,2})$/);
  if (!m) return name;
  const [, bare, number] = m;
  const pattern = (s: string) => s.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  // The words alone: a picture's or a link's address is not the page printing a name.
  const said = text.replace(/\[(?:IMG|LINK) [^\]]*\]/g, " ").replace(/\s+/g, " ");
  const whole = (s: string) => (n: number) => Math.floor(parseFloat(s)) === n;
  const counted: [RegExp, string | null | undefined][] = [
    [/^\s*(?:beds?|bedrooms?|br)\b/i, counts.beds],
    [/^\s*(?:baths?|bathrooms?|ba)\b/i, counts.baths],
    [/^\s*(?:car|cars|garages?)\b/i, counts.garages],
  ];
  // Its number heads the count the plan has after it: "Cassia 2 Beds" for two beds.
  const isCount = (after: string) => counted.some(([word, count]) => word.test(after) && Boolean(count) && whole(count!)(Number(number)));
  // A thousands comma or a decimal after the number is a figure, not the name ending.
  const printed = [...said.matchAll(new RegExp(`(?<![\\w])${pattern(name)}(?![\\w]|[.,]\\d)`, "gi"))];
  if (printed.some((p) => !isCount(said.slice(p.index! + p[0].length, p.index! + p[0].length + 20)))) return name;
  // The bare name printed as itself, not as "Willow II", which a reading may give as "Willow 2".
  return new RegExp(`(?<![\\w])${pattern(bare)}(?![\\w])(?!\\s+(?:i{1,3}|iv|vi{0,3}|ix|x)\\b)`, "i").test(said) ? bare : name;
}

/** How far after a plan's name its size is looked for: a card's price and size, not the next card's. */
const SIZE_REACH = 120;

/**
 * The tour hosts builders use. Stock keeps its Matterport links in the
 * page's React payload rather than in a link or an iframe, and every
 * script goes out with distillation, so the raw HTML is searched for one.
 */
// A slash as a payload writes it: bare, or escaped as part of a JSON
// string inside a script ("https:\\/\\/my.matterport.com\\/show").
const SLASH = "\\\\?/";
const TOUR_URL = new RegExp(
  `https?:${SLASH}${SLASH}(?:my\\.matterport\\.com${SLASH}show${SLASH}\\?m=[A-Za-z0-9]+` +
    `|(?:www\\.)?zillow\\.com${SLASH}view-imx${SLASH}[A-Za-z0-9-]+` +
    `|(?:www\\.)?(?:(?:insidemaps|cloudpano|eyespy360|truplace)\\.com|kuula\\.co)(?:${SLASH}(?:[^\\s"'<>\\\\]|\\\\/)+)?)`,
  "i"
);

/** The first virtual tour a page offers, wherever it hides. Exported for tests. */
export function tourUrlIn(html: string): string | null {
  const found = html.match(TOUR_URL)?.[0];
  return found ? found.replace(/\\/g, "") : null;
}

const IS_TOUR_URL = new RegExp(`^${TOUR_URL.source}`, "i");

/**
 * Whether an address is a tour itself rather than a page that shows one.
 * Ryan wraps its Matterports in a page of its own — ".../mayport/virtual
 * -tour/31336" — and that page is not what a visitor should be handed
 * (Jeff, 2026-09-22). Exported for tests.
 */
export function isTourUrl(url: string): boolean {
  return IS_TOUR_URL.test(url);
}

/**
 * The tour behind a builder's own tour page. One read, and a page that
 * cannot be read or holds no tour leaves the address as it was.
 */
function bestTour(found: (string | null | undefined)[]): string | null {
  const offered = found.filter((u): u is string => Boolean(u));
  return offered.find(isTourUrl) ?? offered[0] ?? null;
}

async function tourBehind(url: string, read: PageReader): Promise<string | null> {
  try {
    return tourUrlIn((await read(url)).html);
  } catch (error) {
    logger.warn("Virtual tour page could not be read", {
      url,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** What a builder calls the link to a tour of the home. */
const TOUR_LABEL = /\b(virtual tour|3-? ?d tour|3-? ?d home|take a tour|tour this home|video tour|matterport)\b/i;

/**
 * The link a page labels as its tour, whatever it points at: SimplyDwell's
 * is a Zillow 3D Home behind "Take a Virtual Tour!" (Jeff, 2026-09-22), and
 * a host list will always be a step behind the builders. Exported for tests.
 */
export function tourLinkIn(html: string): string | null {
  for (const m of html.matchAll(/<a\b[^>]*?href=["']([^"']+)["'][^>]*>([\s\S]{0,400}?)<\/a>/gi)) {
    const label = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (!TOUR_LABEL.test(label)) continue;
    const href = decodeEntities(m[1]);
    if (/^https?:\/\//i.test(href)) return href;
  }
  return null;
}

/** The ampersands and quotes a page writes as entities inside an attribute ("&#038;" for "&"). */
function decodeEntities(text: string): string {
  return text
    .replace(/&(?:amp|#0*38);/gi, "&")
    .replace(/&(?:quot|#0*34);/gi, '"')
    .replace(/&(?:apos|#0*39);/gi, "'");
}

export const PLAN_PAGE_TOOL: Anthropic.Tool = {
  name: "report_plan_page",
  description: "Report what this one floor plan's own page says about it.",
  input_schema: {
    type: "object" as const,
    properties: {
      price: { type: "number", description: "The plan's price in dollars as the page shows it, e.g. 'Priced $353,999' or 'From $410,900'; omit if the page shows none, or only a range such as 'Low $500s' or 'High $400s'" },
      garages: { type: "string", description: "Garage count as the page gives it, e.g. '3 car' or 'Two 2-Car Garage'" },
      beds: { type: "string", description: "Bedrooms, if the page gives them" },
      baths: { type: "string", description: "Bathrooms, if the page gives them" },
      sqft: { type: "number", description: "Living (heated) square footage, if the page gives it, never a total or under-roof figure given beside it; where the living area itself is a range such as '2719 - 2740', the larger figure" },
      description: {
        type: "string",
        description:
          "The builder's own prose about the plan — sentences — copied exactly as the page writes it: word for word, every sentence in the page's order, nothing reworded, shortened, summarized or left out. Start at the first sentence: a heading or title above the prose, such as 'New 3-Bedroom Home for Sale in Venice, Florida', is not part of it. Omit it if the page only prints a spec line of rooms and counts",
      },
      virtualTourUrl: { type: "string", description: "Absolute URL of a virtual tour, if one is linked" },
      photoImages: {
        type: "array",
        items: { type: "string" },
        description: "Absolute URLs of photographs and renderings of this home: its exterior elevations first, then the pictures of the page's first photo gallery. A gallery titled for the community or for the designer who furnished it is still this plan's gallery",
      },
      blueprintImages: { type: "array", items: { type: "string" }, description: "Absolute URLs of the floor plan DRAWINGS on this page (not photos)" },
      planCode: { type: "string", description: "The builder's own code or number for this plan where the page shows one beside its name, e.g. 'F057' or 'B929'; omit if the page shows none" },
      address: { type: "string", description: "For a home for sale: its street address as the page titles it, e.g. '18366 Rockport Place'; omit for a floor plan's page or where the page gives none" },
      sold: {
        type: "boolean",
        description: "For a home for sale: true where the page marks THIS home Sold, Under Contract or Sale Pending (a label on the home itself, e.g. a 'SOLD' ribbon on its photo); false or omitted otherwise",
      },
    },
    required: [],
  },
};

/**
 * The same question with the photographs left out, for a page whose
 * gallery is already read off its markup: the photo addresses are most of
 * what Claude writes back for a plan page, and a run of fifty-odd pages
 * spent most of its time on them (Perry, 2026-09-23).
 */
export const PLAN_PAGE_TOOL_NO_PHOTOS: Anthropic.Tool = (() => {
  const schema = PLAN_PAGE_TOOL.input_schema as { properties: Record<string, unknown> };
  const properties = Object.fromEntries(Object.entries(schema.properties).filter(([key]) => key !== "photoImages"));
  return { ...PLAN_PAGE_TOOL, input_schema: { ...PLAN_PAGE_TOOL.input_schema, properties } };
})();

export interface ExtractedPlanPage {
  price?: number;
  garages?: string;
  beds?: string;
  baths?: string;
  sqft?: number;
  description?: string;
  virtualTourUrl?: string;
  photoImages?: string[];
  blueprintImages?: string[];
  planCode?: string;
  address?: string;
  sold?: boolean;
}

/** A media store's own id, which says nothing about the picture: "6e8cfe1d-66ee-4b88-b752-30e7579fd4bf_lg.jpg". */
/** What a page says about a picture of its outside, in the shape the gallery keeps. */
const OUTSIDE_META = { caption: null, room: "exterior" as const, kind: "exterior" as const };

const OPAQUE_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * The plan's photos in the order the sites show them (gallery-order.ts):
 * the front of the house leads, the rooms follow, the alternative
 * elevations go last. The first picture is the hero the list chose, so it
 * leads whatever its file name says, and every other picture whose name
 * calls itself an elevation is an alternative — SimplyDwell prints three
 * per plan and all three were landing in front of the interiors (Jeff,
 * 2026-09-22). A file named for nothing but an id is read as nothing, so a
 * UUID that happens to spell a room does not move the picture.
 * Exported for tests.
 */
export function orderPhotos(srcs: string[], said: Record<string, GalleryMeta> = {}) {
  // What each picture shows: what the page said outright, else what its
  // file name says, else what the page titled it. A file named for
  // nothing but a store's id says nothing, so a UUID that happens to
  // spell a room does not move the picture.
  const roomOf = (src: string): Room | null => {
    const known = said[src];
    if (known?.room) return known.room;
    const name = src.split("/").pop() ?? "";
    const fromName = OPAQUE_NAME.test(name) ? null : classifyRoom(fileNameWords(src));
    return fromName ?? (known?.caption ? classifyRoom(known.caption) : null);
  };
  const rooms = new Map(srcs.map((src) => [src, roomOf(src)] as const));
  // The lead is the first picture the page itself does not call an outside
  // view: a page that opens on the front of the house still shows a room
  // first, because exteriors go last (gallery-order.ts). A file name that
  // calls itself an elevation does not disqualify the hero — the first
  // picture is the one the list chose, and only the later ones named for
  // an elevation are the alternatives (SimplyDwell, Jeff 2026-09-22).
  const lead = srcs.find((src) => said[src]?.room !== "exterior");
  return orderGallery(
    srcs.map((src) => {
      const caption = said[src]?.caption ?? null;
      const room = rooms.get(src) ?? null;
      if (said[src]?.room === "exterior") return { src, kind: "exterior" as const, caption };
      if (src === lead) return { src, kind: "primary" as const, caption };
      if (room === "exterior") return { src, kind: "exterior" as const, caption };
      return { src, room, caption };
    })
  );
}

/** A file name that says it is a drawing: "Pearl-FP.jpg", "Haven_Floorplan.png". */
const PLAN_WORDS = /\b(fp|floor ?plans?|floorplans?|plan|plans|layout|blueprint)\b/;

/**
 * The drawings Claude reported, less the pictures the page's own markup
 * shows among its photos, unless a picture's name says it is a plan or it
 * is drawn rather than photographed (an .svg: Medallion keeps "Belize.svg"
 * in its gallery). Claude took one of the elevations in Dream Finders'
 * Pearl gallery ("Bunaglow_Walk-Pearl-B-Gen3.jpg") for its floor plan on
 * one run and not on the next (2026-09-23), and a picture in the gallery
 * is a photo on the page's word. Pure; exported for tests.
 */
export function drawingsNotShownAsPhotos(said: string[], shown: string[]): string[] {
  const photos = new Set(shown.map(pictureKey));
  return said.filter(
    (src) => !photos.has(pictureKey(src)) || /\.svg(?:[?#]|$)/i.test(src) || PLAN_WORDS.test(fileNameWords(src).toLowerCase())
  );
}

/**
 * The floor plan drawings Claude gave, with the pictures of the outside of
 * the house taken back out: asked for a plan's drawings, it has handed
 * back its elevation renderings too — SimplyDwell's
 * "Jasmine-30-2413_Elevation-A-2-scaled-1.webp", Pulte's elevations
 * (2026-09-23). A file named for an elevation, an exterior or a rendering,
 * and not for a plan, is a view of the house and goes with the photos.
 * Exported for tests.
 */
export function sortDrawings(urls: string[], photos: string[] = []): { drawings: string[]; views: string[] } {
  const drawings: string[] = [];
  const views: string[] = [];
  // The series the photos are numbered in, "…/3emb/01.jpg" to "13.jpg" or
  // "…/3975/1-oakfield-trails-torino-kitchen.jpg" on: a "drawing" numbered
  // in the same series is the next photo in it (D.R. Horton's Harper at
  // Bella Lago, Torino at Star Farms, 2026-09-26).
  const series = new Set(photos.map(seriesOf).filter((k): k is string => k !== null));
  for (const url of urls) {
    const name = fileNameWords(url).toLowerCase();
    const namesPlan = PLAN_WORDS.test(name);
    // A view names itself, its architectural style (Dream Finders'
    // "Arlington-Traditional-With-Bonus", 2026-09-23) or its colour scheme
    // (Ashton Woods' "Griffin-U-Scheme"), or sits in a folder of them
    // (KB's ".../elevations/1511_a_sch14.jpg").
    // Or its cladding, or "elev" for short (D.R. Horton's
    // "aria-c-siding-stone-gen3-elev_ind.jpg", 2026-09-26).
    const namesView =
      /\b(elevation|elevations|elev|elevs|exterior|exteriors|rendering|renderings|rend|front|rear|facade|streetscape|scheme|schemes|sch|traditional|transitional|craftsman|coastal|colonial|farmhouse|mediterranean|contemporary|modern|prairie|tuscan|spanish|siding|stone|shingle|shingles|pavers|brick|stucco)\b/.test(name) ||
      /\b(elevations?|exteriors?|renderings?)\b/.test(folderWords(url));
    // And a photo: one named for a room, or in a folder of photos — KB's
    // ".../floor-plan/interior-images/..._1707-greatroom-1.jpg" and
    // ".../floor-plan/cameos/..." were taken for drawings (2026-09-25).
    const photo =
      Boolean(classifyRoom(fileNameWords(url))) ||
      series.has(seriesOf(url) ?? "") ||
      /\b(interiors?|interior images|photos?|gallery|cameos?)\b/.test(folderWords(url).split(" ").slice(-2).join(" "));
    if ((namesView || photo) && !namesPlan) views.push(url);
    else drawings.push(url);
  }
  return { drawings, views };
}

/**
 * The numbered series a file belongs to: its folder and the first word
 * after its number — "…/3emb/" for "14.jpg", "…/3975/oakfield" for
 * "31-oakfield-trails-torino-bonus_space.jpg". Null for a file not
 * numbered so.
 */
function seriesOf(url: string): string | null {
  const bare = url.replace(/[?#].*$/, "");
  const cut = bare.lastIndexOf("/");
  const m = bare.slice(cut + 1).match(/^\d{1,3}(?:\.[a-z0-9]+$|[-_]+([a-z]+))/i);
  return m ? `${bare.slice(0, cut + 1)}${(m[1] ?? "").toLowerCase()}` : null;
}

/** The words of the folders a file sits in: ".../30ft-kb-2020-series/elevations/1511_a.jpg" gives "... series elevations". */
function folderWords(url: string): string {
  try {
    const parts = decodeURIComponent(new URL(url).pathname).split("/").filter(Boolean);
    return parts.slice(0, -1).join(" ").replace(/[^a-zA-Z]+/g, " ").toLowerCase();
  } catch {
    return "";
  }
}

/** At most `n` of the jobs handed to it running at once; the rest wait their turn. */
function slots(n: number): <T>(job: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (job) => {
    if (running >= n) await new Promise<void>((go) => waiting.push(go));
    running++;
    try {
      return await job();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}

/** Runs `fn` over the items a few at a time, keeping order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

/**
 * A home named by its address, where the list named it by something else
 * and its own page gives the address: Kolter's Cresswind list reads
 * "Casey - Move-In Ready" above each home's address, and a run that took
 * the one for the other offered five homes the site already has as five
 * new ones (Jeff, 2026-09-26). The label's plan becomes the home's base
 * plan where the list gave none. Nothing changes for a floor plan, a home
 * already named by its address, or an address the page does not give.
 * Pure; exported for tests.
 */
export function homeAddressed(plan: NormalizedPlan, address: string | null | undefined): Partial<NormalizedPlan> {
  // The street alone, without the city, state and zip after it (streetAlone).
  const street = address ? streetAlone(address.trim().replace(/\s+/g, " ")) : "";
  if (!plan.quickMoveIn || !street || !namesAnAddress(street)) return {};
  // A list's address is taken where the home's own page says the same
  // house: an address the list gave that the page does not is the
  // community's, not the home's (Homes by Towne's Shellstone lists its
  // sales center, "792 Blue Shell Loop", beside lots whose own pages say
  // "9516 Lunar Dove Drive"; Jeff, 2026-09-28).
  if (namesAnAddress(plan.name) && streetNumber(plan.name) === streetNumber(street)) return {};
  return {
    name: street,
    planKey: normKey(street),
    relatedPlanName: plan.relatedPlanName || planInHomeLabel(plan.name) || null,
  };
}

/** The house number an address leads with. */
const streetNumber = (name: string): string | null => name.trim().match(/^\d+/)?.[0] ?? null;

/**
 * A list's homes without an address several of them share: no one house
 * has it, so it is the community's — its sales center or its model — and
 * the list put it beside each lot (Homes by Towne's Shellstone read "792
 * Blue Shell Loop, Lot 656", "… Lot 658" and "… Lot 669", whose own pages
 * each give a street address of their own; Jeff, 2026-09-28). What the
 * name says besides ("Lot 656") stays, for the home's own page to name it.
 * Pure; exported for tests.
 */
export function withoutSharedAddress(plans: NormalizedPlan[]): NormalizedPlan[] {
  const parts = (name: string) => name.split(/\s*[,|\u2013\u2014]\s*|\s+-\s+/);
  // Units of one building share its address, and each is still a home of its own.
  const unit = (name: string) => /^(?:unit|apt|apartment|suite|ste|bldg|building|#)\b|^#/i.test(parts(name)[1] ?? "");
  const streetOf = (p: NormalizedPlan) => (p.quickMoveIn && namesAnAddress(p.name) && !unit(p.name) ? normKey(parts(p.name)[0]) : null);
  const count = new Map<string, number>();
  for (const p of plans) {
    const street = streetOf(p);
    if (street) count.set(street, (count.get(street) ?? 0) + 1);
  }
  return plans.map((p) => {
    const street = streetOf(p);
    if (!street || (count.get(street) ?? 0) < 2) return p;
    const rest = parts(p.name).slice(1).join(" - ").trim();
    const name = rest || [p.relatedPlanName, "home for sale"].filter(Boolean).join(" ");
    return { ...p, name, planKey: normKey(name) };
  });
}

/**
 * A plan's description once its own page is read: the list's, unless the
 * list gave none or only a card's line of facts, and then the page's
 * prose. Kolter's Cresswind cards print "Island Collection - 3,433 Total
 * Sq. Ft. 3 Bedroom (up to 4 Bedroom), Den, …", which kept out the "About
 * this floorplan" its plan pages give, and every Cresswind plan went out
 * with our sentence (Jeff, 2026-09-28). A card's tagline gives way to the
 * page's prose too: William Ryan's Charlotte went out as "Executive Series
 * 60'" (looksLikeTagline; Jeff, 2026-10-15). The line is kept beside the
 * prose (raw.featuresLine) for the baths it says in words. Pure; exported
 * for tests.
 */
export function descriptionFromPage(
  plan: NormalizedPlan,
  fromPage: string | null | undefined
): { description: string | null; raw: NormalizedPlan["raw"] } {
  const listed = plan.description?.trim() || null;
  const written = fromPage?.trim() || null;
  if (!listed) return { description: written, raw: plan.raw };
  // Nor does a card's list of the plan's highlights stand for the prose
  // its page writes (Ashton Woods' "Plan Highlights"; looksLikeHighlights).
  const outshone = looksLikeSpecList(listed) || looksLikeTagline(listed, written) || (looksLikeHighlights(listed) && writtenInSentences(written));
  if (!written || looksLikeSpecList(written) || !outshone) {
    return { description: plan.description ?? null, raw: plan.raw };
  }
  const raw = plan.raw?.featuresLine ? plan.raw : { ...(plan.raw ?? {}), featuresLine: listed };
  return { description: written, raw };
}

/** What a home's page says of the house before it describes it: that it is being built, or can be moved into. */
const STATUS_LINE =
  /((?:under\s+construction|move[\s-]*in[\s-]*ready|ready\s+now|available\s+now|coming\s+soon|quick\s+move[\s-]*in)\s*[–—-]\s*[^.!?\[\]]{3,90}?[.!]?)\s*$/i;

const typed = (text: string) =>
  text
    .replace(/&#8211;|&ndash;/gi, "–")
    .replace(/&#8212;|&mdash;/gi, "—")
    .replace(/&#8217;|&rsquo;/gi, "’")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ");

/**
 * A home's description with the line its page leads it with, where the
 * reading left the line off. Neal writes "UNDER CONSTRUCTION – Vision 2 –
 * Palmera #102" as a paragraph of its own above the prose; with no full
 * stop it reads as a heading, and a heading is not asked for, so the
 * description came back starting at the second paragraph and was put to
 * the queue that way (Vision 2 at Palmera; Jeff, 2026-11-19). The line is
 * taken from the page's own text, only where it stands right before the
 * words the description begins with. Pure; exported for tests.
 */
export function withStatusLine(description: string | null, content: string): string | null {
  const text = description?.trim();
  if (!text) return description;
  const page = typed(content);
  const opening = typed(text).slice(0, 60);
  if (opening.length < 30) return description;
  const at = page.indexOf(opening);
  if (at < 0) return description;
  const line = page.slice(Math.max(0, at - 200), at).match(STATUS_LINE)?.[1]?.trim();
  if (!line) return description;
  return `${line}${/[.!]$/.test(line) ? "" : "."} ${text}`;
}

/**
 * What Claude is asked about one plan's or home's page. A change to these
 * words reads no page again by itself: raise the version of the builder
 * it was made for, or READ_VERSION where every page needs reading again
 * (page-reads.ts; readingPrompts below).
 */
/**
 * The question asked of a plan's or a home's own page. Its beds, baths,
 * size and garages are the ones the page lists as its facts, not those its
 * prose mentions: Dream Finders' Ellington page lists "2 Car Garages" and
 * describes "a generous 3-car garage", and one read took the description's
 * and proposed 3 car for a plan built with 2 (Jeff, 2026-10-06).
 */
export function planPageAsk(home: boolean, name: string, url: string, content: string): string {
  return `This is the page of one ${home ? `home for sale, "${name}"` : `floor plan, "${name}"`}. Report only what the page itself says about it — never invent a fact. Take its beds, baths, square footage and garages from the figures the page lists as its facts (a strip or table of specs), not from numbers its description mentions; where the two disagree, the listed figures are right. Image URLs appear as [IMG url] markers and links as [LINK url] markers. Where the page shows several galleries, take the pictures of the first one only.\n\nPage URL: ${url}\n\nPAGE CONTENT:\n${content}`;
}

/**
 * A digest of everything Claude is told when it reads a page: the asks
 * around a plan's page and a list, and the tools it answers with. A test
 * pins it (claude-extract-prompts.test.ts): a change to the words fails
 * it until whoever made the change has chosen which pages need reading
 * again (page-reads.ts, readVersion). Pure.
 */
export function readingPrompts(): string {
  const said = {
    model: { plan: PLAN_READ_MODEL, list: LIST_READ_MODEL, effort: PLAN_READ_EFFORT, system: PLAN_READ_SYSTEM },
    plan: [planPageAsk(false, "", "", ""), planPageAsk(true, "", "", "")],
    list: Object.values(LIST_ASKS).map((what) => listAsk(what, undefined, "", "")),
    tools: [PLAN_PAGE_TOOL, PLAN_PAGE_TOOL_NO_PHOTOS, EXTRACT_TOOL, EXTRACT_TOOL_STRICT],
  };
  return createHash("sha256").update(JSON.stringify(said)).digest("hex");
}

/**
 * The plan with what its own page adds: the garages, the description, the
 * tour and the pictures the list had no room for. The list's picture stays
 * in front, so the hero the community page chose still leads, and a field
 * the list already filled is not overwritten — only the blanks are, and a
 * description that is only the card's spec line.
 *
 * The pictures are read off the page's headings rather than left to Claude
 * (plan-page.ts): the first gallery's are added whether or not Claude
 * noticed them, and a picture that belongs only to a later gallery or to
 * the virtual tours is taken back out.
 */
/**
 * Whether a picture the page gave is kept: not one the page shows only in
 * a later gallery or among its tours (firstGallery's `drop`), unless the
 * page heads it as the house's outside. Ashton Woods' plan pages run a
 * photo gallery, then an elevations gallery, and a later gallery's
 * pictures were all dropped, the elevations with them: Duval (Traditional)
 * came through with one exterior of four (Jeff, 2026-09-29). Pure;
 * exported for tests.
 */
export function keptFromPage(src: string, drop: Set<string>, outsides: { src: string }[]): boolean {
  return Boolean(src) && (!drop.has(src) || outsides.some((o) => o.src === src));
}

export async function readPlanPageWithClaude(
  plan: NormalizedPlan,
  read: PageReader = fetchPage,
  renderAgain?: PageReader
): Promise<NormalizedPlan> {
  if (!plan.sourceUrl) return plan;
  const page_ = await read(plan.sourceUrl);
  const html = page_.html;
  const content = distill(html, page_.url);
  if (content.length < 500) return plan;

  // Ashton Woods' pages are read off their own markup: the tiles above the
  // title and "View Photos", and nothing after them (ashton.ts). A plan's
  // tiles are its outside, but for the interior "View Photos" also shows.
  const ashton = isAshtonPage(page_.url || plan.sourceUrl) ? ashtonPictures(html, page_.url) : null;
  // Medallion's are too: the Matterport, else the YouTube video (medallion.ts);
  // and Richmond's, whose tours are the videos behind "Video" (richmond.ts).
  const ownTour = isAshtonPage(page_.url || plan.sourceUrl)
    ? ashtonTour(html)
    : isMedallionPage(page_.url || plan.sourceUrl)
      ? medallionTour(html)
      : isRichmondPage(page_.url || plan.sourceUrl)
        ? richmondTour(html, tourUrlIn(html))
        : null;
  const ashtonPhotos = ashton
    ? plan.quickMoveIn
      ? [...ashton.hero, ...ashton.photos]
      : [...ashton.photos, ...(ashton.still ? [ashton.still] : [])]
    : [];
  const ashtonOutside = ashton && !plan.quickMoveIn ? ashton.hero.filter((h) => !ashton.photos.some((p) => pictureKey(p.src) === pictureKey(h.src))) : [];
  // David Weekley's are read off the page's own data: its carousel's
  // pictures, whole, which no heading or gallery block marks (weekley.ts).
  const weekley = isWeekleyPage(page_.url || plan.sourceUrl);
  const weekleyPhotos = weekley ? weekleyPictures(html, page_.url || plan.sourceUrl) : [];
  // Richmond American's pages open on a carousel under no heading: a
  // home's own photographs, which are its gallery where it shows more than
  // one, and never a drawing (richmond.ts; Jeff, 2026-12-12).
  const richmond = isRichmondPage(page_.url || plan.sourceUrl);
  const richmondHero = richmond ? richmondHeroPictures(html, page_.url || plan.sourceUrl) : [];
  const richmondHome = richmond && plan.quickMoveIn ? richmondHomeGallery(html, page_.url || plan.sourceUrl) : null;
  // Read off the page's gallery headings, or failing those its first
  // carousel of captioned slides (Pulte).
  const headed = ashton
    ? { first: ashtonPhotos, drop: new Set<string>() }
    : weekleyPhotos.length
      ? { first: weekleyPhotos, drop: new Set<string>() }
      : (richmondHome ?? firstGallery(html, page_.url));
  const lightbox = ashton || headed.first.length ? null : lightboxGallery(html, page_.url);
  const carousel = ashton || headed.first.length || lightbox?.first.length ? null : captionedCarousel(html, page_.url, plan.quickMoveIn ? undefined : plan.name);
  const marked = lightbox?.first.length
    ? { first: lightbox.first, drop: headed.drop }
    : carousel
      ? { first: carousel.first, drop: new Set([...headed.drop, ...carousel.drop]) }
      : headed;
  // Failing all those, a block the page names a gallery (Dream Finders).
  const named = ashton || marked.first.length ? [] : namedGallery(html, page_.url);
  const gallery = named.length ? { first: named, drop: marked.drop } : marked;
  // A page whose galleries cannot be read off its headings may still be
  // carrying them: Perry draws a hero and four thumbnails and keeps
  // twenty-three photographs in its payload (Jeff, 2026-09-22). Only
  // where the headings gave nothing, so a plan never inherits the
  // community's other pictures.
  // William Ryan's draw none of theirs: every one is in the payload, filed
  // under the plan's or home's own number (william-ryan.ts).
  const williamRyan = isWilliamRyanPage(page_.url || plan.sourceUrl) ? williamRyanPictures(html, page_.url || plan.sourceUrl) : [];
  const carried = williamRyan.length
    ? williamRyan
    : ashton || gallery.first.length
      ? []
      : payloadGallery(html, page_.url, [plan.name, plan.relatedPlanName]);
  // A gallery read off the markup is the plan's pictures; Claude is not
  // asked to list them again.
  const picturesKnown = Boolean(ashton) || gallery.first.length + carried.length >= 4;
  const outsides = ashton ? ashtonOutside : elevationPictures(html, page_.url);

  const tool = picturesKnown ? PLAN_PAGE_TOOL_NO_PHOTOS : PLAN_PAGE_TOOL;
  const home = plan.quickMoveIn === true;
  // A page that distills to the same text as the last time it was read is
  // not read again: what Claude said of it then stands (page-reads.ts).
  // What the page's own markup says — its galleries, its drawings, its
  // tour — is read below every time, so a new photo is still seen.
  const digest = digestOf("plan", content);
  const variant = variantOf("plan", { model: PLAN_READ_MODEL, version: readVersion(runContext()?.builder), home, photos: !picturesKnown });
  const started = Date.now();
  let page: ExtractedPlanPage;
  const remembered = await rememberedRead<ExtractedPlanPage>(plan.sourceUrl, "plan", digest, variant, plan.planKey);
  if (remembered) {
    page = remembered.facts;
    await recordUsage({ purpose: "plan-page", model: remembered.model, cached: true, ms: Date.now() - started, url: plan.sourceUrl });
  } else {
    let response: Anthropic.Message;
    try {
      response = await getClient().messages.create(
        {
          model: PLAN_READ_MODEL,
          max_tokens: PLAN_TOKENS,
          tools: [tool],
          tool_choice: { type: "auto" },
          output_config: { effort: PLAN_READ_EFFORT },
          system: PLAN_READ_SYSTEM,
          messages: [{ role: "user", content: planPageAsk(home, plan.name, plan.sourceUrl, content) }],
        },
        // One page's read may not hold up the run: past this it is left unread.
        { timeout: 45_000, maxRetries: 1 }
      );
    } catch (error) {
      await recordUsage({
        purpose: "plan-page",
        model: PLAN_READ_MODEL,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        ms: Date.now() - started,
        url: plan.sourceUrl,
      });
      throw error;
    }
    await recordUsage({ purpose: "plan-page", model: PLAN_READ_MODEL, usage: response.usage, ms: Date.now() - started, url: plan.sourceUrl });
    const toolUse = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    // A read Claude declined (stop_reason "refusal": Haiku 5.5's safety
    // classifiers, which can misfire on ordinary pages) or that came back
    // without its answer is no read: kept, it would stand for the page as
    // a page that says nothing until the page changes. Thrown, the page is
    // left unread this run and what an earlier run found stays (readPlanPages).
    if (!toolUse) throw new Error(`Claude gave no answer about the page (${response.stop_reason ?? "no stop reason"})`);
    page = withoutBlanks((toolUse?.input ?? {}) as ExtractedPlanPage);
    await rememberRead(plan.sourceUrl, "plan", digest, variant, page, PLAN_READ_MODEL, content);
  }
  // A Perry home's own picture leads its gallery, ahead of its design's
  // other elevations (perry.ts). Where the list gave the same picture, the
  // list's spelling of it stands, as it did before.
  const perryHome = home && isPerryPage(page_.url || plan.sourceUrl);
  const own = perryHome ? perryHomePicture(html) : null;
  const ownListed = own ? plan.galleryImages.find((src) => pictureKey(src) === pictureKey(own)) : undefined;
  const ownLead = ownListed ?? own;
  // One photograph once, at the largest size any spelling asks for.
  const { photos, enlarged } = onePerPicture(
    [
      ...(ownLead ? [ownLead] : []),
      ...plan.galleryImages,
      ...pictureAddresses(page.photoImages),
      ...outsides.map((i) => i.src),
      ...gallery.first.map((i) => i.src),
      ...carried.map((i) => i.src),
    ]
      .filter((src) => keptFromPage(src, gallery.drop, outsides))
      .map((src) => fullSize(src, html))
  );
  const kept = new Set(photos.map(pictureKey));
  // A page that gave one picture may draw the rest once its scripts run:
  // Perry's elevations appear only in the browser. Where a browser is to
  // hand and the run has time, the page is drawn once more and the
  // pictures named for the plan are kept.
  // (A rendered page says what it pressed, null or not; a fetched one says nothing.)
  if (photos.length <= 1 && renderAgain && page_.pressed === undefined) {
    try {
      const drawn = await renderAgain(plan.sourceUrl);
      for (const src of picturesNamedFor(drawn.html, drawn.url, [plan.name, plan.relatedPlanName])) {
        const key = pictureKey(src);
        if (kept.has(key)) continue;
        kept.add(key);
        photos.push(src);
      }
    } catch (error) {
      logger.warn("Plan page could not be drawn again for its pictures", {
        url: plan.sourceUrl,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // What the page said about its own pictures, kept for the ordering.
  // Richmond American titles every picture in a gallery — "Bedroom of the
  // Slate floor plan", "Elevation M of the Slate floor plan" — and names
  // the files media-161663.webp, which says nothing at all (Jeff,
  // 2026-09-22). Perry instead labels its payload, which is `carried`.
  const said: Record<string, GalleryMeta> = {};
  for (const image of gallery.first) {
    const caption = image.alt.trim();
    if (!caption) continue;
    // The front a Richmond home's carousel opens on, "Exterior of the
    // Fraser floor plan", stays its main picture, as the list's does below:
    // called an outside view it would trail, and the entry hall would lead.
    if (richmondHome && photos[0] && pictureKey(fullSize(image.src, html)) === pictureKey(photos[0])) continue;
    said[fullSize(image.src, html)] = { caption, room: classifyRoom(caption), kind: "photo" };
  }
  const outside = Object.fromEntries([
    // Nor the home's own picture, which leads.
    ...carried
      .filter((i) => i.outside && !(ownLead && pictureKey(i.src) === pictureKey(ownLead)))
      .map((i) => [fullSize(i.src, html), OUTSIDE_META] as const),
    // Not the picture the list led with: it stays the plan's main picture
    // though it is also one of the elevations.
    ...outsides
      .filter((i) => !plan.galleryImages[0] || pictureKey(i.src) !== pictureKey(plan.galleryImages[0]))
      .map((i) => [fullSize(i.src, html), OUTSIDE_META] as const),
  ]);
  // The drawings Claude reported, and any the page names for this plan
  // that it passed over (a "Floor Plan" tab's picture, drawingsNamed); a
  // home is named for its address, so its plan's name is looked for too.
  // Where the page marks its drawings in its markup, those are its drawings
  // and Claude's reading is not asked for them: Stock's came and went from
  // night to night as Claude did or did not report them (2026-09-23).
  // Nor is a picture the markup puts in the page's photo gallery a drawing
  // on Claude's word alone (drawingsNotShownAsPhotos), nor one in the
  // carousel a Richmond page opens on, whose button reads "Floor plan".
  // A David Weekley plan's drawing is in its page's data or its community
  // page's, never its markup (weekley.ts); a home's page draws its own,
  // which the markup gives as for anyone's.
  const weekleyDrawings = weekley ? await weekleyDrawingsFor(html, page_.url || plan.sourceUrl, read) : [];
  const markedDrawings = weekleyDrawings.length ? weekleyDrawings : drawingsMarked(html, page_.url);
  const shownAsPhotos = [...outsides, ...gallery.first, ...carried, ...richmondHero].map((i) => fullSize(i.src, html));
  const blueprints = [
    ...plan.blueprintImages,
    ...(markedDrawings.length ? markedDrawings : drawingsNotShownAsPhotos(pictureAddresses(page.blueprintImages), shownAsPhotos)),
    ...drawingsNamed(html, page_.url, [plan.name, plan.relatedPlanName, typeof plan.raw?.relatedPlan === "string" ? plan.raw.relatedPlan : null]),
    ...(lightbox?.drawings ?? []),
  ].filter((src, i, all) => src && all.indexOf(src) === i);
  // A plan viewer in the page (CPS's, Neal Signature's "Personalize this
  // floorplan"): the page shows no drawing of its own, the viewer draws
  // each floor, and its floors are the plan's drawings, its elevations
  // views of the house, and its tour the tour where the builder gave one
  // (planviewer.ts, 2026-09-24). Only what the page itself lacks, though:
  // Neal Communities' pages show their own floor plan and elevations, and
  // the viewer's are the same plan and houses drawn again — Canoe Creek's
  // Azure carried its floor plan three times and its elevations twice
  // (Jeff, 2026-09-25).
  // The page's own outside of the house: what its markup or Claude calls
  // one, or a photo its file name calls an elevation (Neal's
  // "…Azure-60-4443-Elevation-I1.jpg"), read as orderPhotos reads it.
  const ownElevations =
    outsides.length > 0 ||
    Object.values(said).some((m) => m.room === "exterior") ||
    photos.some((src) => !OPAQUE_NAME.test(src.split("/").pop() ?? "") && classifyRoom(fileNameWords(src)) === "exterior");
  const viewer = viewerFills({ blueprints, photos, ownElevations }, await planViewerExtras(html));
  blueprints.splice(0, blueprints.length, ...viewer.blueprints);
  photos.splice(0, photos.length, ...viewer.photos);
  // A drawing the page gives a second address for is given at the one
  // that answers: Neal's image service had nothing for four of Vistera's
  // drawings, and each plan failed on it twice (standing-pictures.ts).
  const standing = await standingDrawings(blueprints, pictureFallbacks(html, page_.url || plan.sourceUrl));
  blueprints.splice(0, blueprints.length, ...standing);
  // A list gives the plans it prices; the rest carry their price on their
  // own page, in a band under the title (Jeff, 2026-09-22, SimplyDwell).
  const price = plan.price ?? statedPrice(page.price, content);
  // A plan's counts are the ones its builder's page states. Homes by
  // Towne's pages embed a viewer that gives them as ranges with every
  // option taken ("3-4 Bathrooms"), and the site showed the top of each
  // for a while (Jeff, 2026-09-26): Aviso read 4 bathrooms where its page
  // says "3 Bath" and it has 3, and on a night its page went unread the
  // list's 3 was proposed, then the viewer's 4 again the night after
  // (Jeff, 2026-12-18). The viewer is no longer asked.
  const fromPage = descriptionFromPage(plan, page.description);
  const raw = fromPage.raw;
  // A home's page leads its description with the state the house is in.
  const description = plan.quickMoveIn ? withStatusLine(fromPage.description, content) : fromPage.description;
  // David Weekley's page gives its counts in a strip the list's cards lay
  // out the other way round, and a count read off a card paired the wrong
  // numbers (standardize.ts, weekleyCounts; Jeff, 2026-10-05). Its data
  // gives them outright, and is asked first: the strip changed its order
  // when the pages were drawn anew (weekley.ts; Jeff, 2026-12-08).
  const strip = (weekley ? weekleyFacts(html) : null) ?? weekleyCounts(content);
  // And a home's data names its tour, or names none; a plan's names only
  // the community's, so a plan's tour is the one on its own card, which
  // the list gave it (weekley.ts, weekleyTour). The links the page draws
  // under "Virtual Tour" are its cards' for the community's other plans
  // and homes, so the page is not searched for one.
  const weekleyOwnTour = weekley ? weekleyTour(html) : null;
  return {
    ...plan,
    ...homeAddressed(plan, page.address),
    // A home that names its plan only by code is given the name its page
    // heads it with (quick-move-ins.ts, relatedNameFromPage).
    ...(plan.quickMoveIn ? { relatedPlanName: relatedNameFromPage(plan.relatedPlanName, content) ?? plan.relatedPlanName } : {}),
    price,
    priceDisplay: plan.priceDisplay ?? money(price ?? undefined),
    beds: strip?.beds || plan.beds || (page.beds ?? ""),
    // Where Perry's page gives full and half baths as two counts ("4 Baths
    // 3 Cars 1 Half Baths"), those counts decide, not a reading that dropped
    // the half baths or added them up (standardize.ts, bathsStated; Jeff,
    // 2026-09-24). David Weekley's strip decides its own the same way.
    baths: bathsStated(content) || strip?.baths || plan.baths || (page.baths ?? ""),
    sqft: plan.sqft ?? statedSqft(livingSqft(page.sqft, content), content, plan.name),
    // David Weekley's strip gives its garage too, and a card's garage is
    // no more to be trusted than its baths (Jeff, 2026-12-03).
    garages: strip?.garages || plan.garages || page.garages || null,
    description,
    // A tour on a host that serves tours wins outright, wherever it was
    // found: the list read may have picked up the builder's own page about
    // the tour, and that is not the tour (Jeff, 2026-09-22). Failing that,
    // the link the page labels as its tour, then one hidden in its own
    // scripts, then one Claude read off the text.
    // Where the page's markup names its own tour, or names none, that
    // decides (ashton.ts, ashtonTour; medallion.ts, medallionTour).
    virtualTourUrl: ownTour
      ? ownTour.tour
      : weekleyOwnTour
        ? bestTour([weekleyOwnTour.tour, asTour(plan.virtualTourUrl)])
        : bestTour([
            plan.virtualTourUrl,
            tourLinkIn(html),
            tourUrlIn(html),
            page.virtualTourUrl?.trim(),
            viewer.tour,
          ]),
    ...(ownTour ? { tourStated: true } : {}),
    ...(ownTour && !ownTour.tour ? { virtualTourImage: null } : {}),
    galleryImages: photos,
    // Null where the page names none, so one an earlier run read is cleared.
    ...(perryHome ? { leadPicture: ownLead ?? null } : {}),
    blueprintImages: blueprints,
    // What the list said of a picture stays with it at its larger size.
    galleryMeta: {
      ...Object.fromEntries(Object.entries(plan.galleryMeta ?? {}).map(([src, meta]) => [enlarged.get(src) ?? src, meta])),
      ...said,
      ...outside,
      ...viewer.meta,
    },
    // The code a base plan's homes may name it by (David Weekley's "F057"
    // is The Wagoner): what ties them when the home gives no name.
    // And a home its own page marks sold is no longer for sale (sold-homes.ts).
    raw:
      plan.quickMoveIn && page.sold === true
        ? { ...(raw ?? {}), sold: true }
        : !plan.quickMoveIn && page.planCode?.trim() && !raw?.planId
          ? { ...(raw ?? {}), planId: page.planCode.trim() }
          : raw,
  };
}

/**
 * Whether a list's answer needs another go: one cut off by its room,
 * whatever came of it — the cut can fall before the list starts, where
 * it reads as no plans at all, or partway through, where it reads as
 * fewer (Ashton Woods' Oakfield came back as none and was kept as none,
 * 2026-10-09) — or one written as text rather than a list. Pure.
 */
export function askAgain(answer: { reported: unknown; stop: string | null | undefined }): boolean {
  if (answer.stop === "max_tokens") return true;
  return answer.reported !== undefined && !asList(answer.reported);
}

/**
 * What a listing page is asked for: its quick move-ins alone, its floor
 * plans alone (the connection reads its homes from a page of their own,
 * extractPages), or both.
 */
export type ListMode = "homes" | "plans" | "both";

export const LIST_ASKS: Record<ListMode, string> = {
  // A page of nothing but quick move-ins is told so: every entry is a house
  // standing on a lot, named by its address, and the plan it is built from
  // is what ties it to one (Jeff, 2026-09-22, Stock's inventory page).
  homes: `Extract every quick move-in (inventory) home from this page. Every entry is a quick move-in, so set quickMoveIn=true on all of them. Name each one by its street address, and put the floor plan it is built from in relatedPlanName — an inventory listing usually prints the plan's name above the address.`,
  plans: `Extract every floor plan / home model from this new-home community page. Leave out the homes for sale — a home named by its street address or marked "Move-in Ready", "Quick Move-in" or with a move-in date — which are read from their own page. Where a page shows a price beside a crossed-out one, the crossed-out price is the old one — report the price being asked now.`,
  both: `Extract every floor plan / home model from this new-home community page. A home the page marks with a move-in date — "December Move-in", "Ready Nov 2026", "Move-in Ready" — is a quick move-in however the page words it: set quickMoveIn=true, name it by its street address where the page gives one and by its plan and the date where it does not, and put the plan or design it is built from in relatedPlanName ("DESIGN 3741F E-31" means the plan is 3741F). Where a page shows a price beside a crossed-out one, the crossed-out price is the old one — report the price being asked now.`,
};

/**
 * What Claude is asked about a listing page, around the page itself.
 * A change to these words, as to planPageAsk's, reads no page again by
 * itself (readingPrompts).
 */
export function listAsk(what: string, hint: string | undefined, url: string, content: string): string {
  return `${what} Leave out any home the page marks Sold, Under Contract or Sale Pending: it is no longer for sale. A home's street address is the one its own card or listing gives: never give a home an address the page gives for the community, its sales center or its model home, and where a home's card gives no address of its own, name it by its lot, or its plan and move-in date, instead. Only report data actually present on the page — never invent prices or specs. Image URLs appear as [IMG url] markers; page links as [LINK url] markers; associate them with the nearest plan. Distinguish photos/renderings from floor plan drawings (blueprints).${hint ? ` Hint: ${hint}` : ""}\n\nPage URL: ${url}\n\nPAGE CONTENT:\n${content}`;
}

/**
 * What one listing page holds, read the same way whichever page it is.
 * The address it answered from comes back with the plans: a list that
 * redirects is still a list, and must not be read again as a plan page.
 */
async function listPage(
  url: string,
  opts: {
    hint?: string;
    quickMoveIns?: boolean;
    /** Floor plans only: the connection names a page of its own for the homes (extractPages). */
    plansOnly?: boolean;
    press?: readonly string[];
    read?: PageReader;
  }
): Promise<{ url: string; plans: NormalizedPlan[]; pressed?: string | null; homesPage?: string | null; series?: string[] }> {
  const page = await (opts.read ?? fetchPage)(url, opts.press ? { press: opts.press } : undefined);
  // Asked to open a tab and the page has no such tab: there is nothing
  // behind it to read, and nothing to pay a model to read. Unless the page
  // never drew, and the tab was not there to press (homesBehindTab).
  if (opts.press && !page.pressed) {
    if (pageLooksUnrendered(distill(page.html, page.url))) throw new Error("the page never drew, so its tab was not there to press");
    return { url: page.url || url, plans: [], pressed: null };
  }
  const content = distill(page.html, page.url);
  if (content.length < 500) {
    throw new Error("page produced almost no text (JS-rendered? use render_claude)");
  }

  const mode: ListMode = opts.quickMoveIns ? "homes" : opts.plansOnly ? "plans" : "both";
  const what = LIST_ASKS[mode];

  const ask = listAsk(what, opts.hint, url, content);

  // Streamed, not because anything reads the stream, but because the SDK
  // refuses a plain request whose ceiling could take it past ten minutes —
  // which is what the room this read needs amounts to (Jeff, 2026-09-22:
  // Ryan and Pulte both came back "Streaming is required").
  const readList = async (maxTokens: number, tool: Anthropic.Tool = EXTRACT_TOOL) => {
    const started = Date.now();
    let response: Anthropic.Message;
    try {
      response = await getClient().messages
        .stream({
          model: LIST_READ_MODEL,
          max_tokens: maxTokens,
          tools: [tool],
          tool_choice: { type: "tool", name: tool.name },
          messages: [{ role: "user", content: ask }],
        })
        .finalMessage();
    } catch (error) {
      await recordUsage({ purpose: "list-page", model: LIST_READ_MODEL, ok: false, error: error instanceof Error ? error.message : String(error), ms: Date.now() - started, url });
      throw error;
    }
    await recordUsage({ purpose: "list-page", model: LIST_READ_MODEL, usage: response.usage, ms: Date.now() - started, url });
    const toolUse = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    return {
      answered: Boolean(toolUse),
      reported: (toolUse?.input as { plans?: unknown } | undefined)?.plans,
      stop: response.stop_reason,
    };
  };

  // A list that distills to the same text as the last time it was read is
  // not read again: the plans Claude listed then are listed now
  // (page-reads.ts). The list is read for its plans or for its homes, and
  // each is a variant of its own.
  const digest = digestOf("list", content);
  const variant = variantOf("list", { model: LIST_READ_MODEL, version: readVersion(runContext()?.builder), mode, hint: opts.hint || null });
  // A list remembered as empty is read again: a page that lists no plans
  // fails the run anyway, and an empty answer kept would fail every run
  // after it until the page changed (Ashton Woods' Oakfield, 2026-10-09).
  const remembered = await rememberedRead<ExtractedPlan[]>(url, "list", digest, variant);
  let reported: ExtractedPlan[];
  if (remembered && asList(remembered.facts)?.length) {
    reported = remembered.facts;
    await recordUsage({ purpose: "list-page", model: remembered.model, cached: true, url });
  } else {
    // An answer that runs out of room comes back half-written, and a
    // half-written list is not a list — which is how Ryan Homes and Pulte
    // both failed (Jeff, 2026-09-22): one more go with room to spare. An
    // answer that finished but wrote its list as text is asked again held
    // to the schema (EXTRACT_TOOL_STRICT).
    let answer = await readList(LIST_TOKENS);
    if (askAgain(answer)) {
      const cutShort = answer.stop === "max_tokens";
      logger.warn(cutShort ? "Plan list came back half-written; asking again with more room" : "Plan list came back as text; asking again held to the schema", {
        url,
        stop: answer.stop,
        got: typeof answer.reported,
      });
      answer = await readList(LIST_TOKENS_AGAIN, cutShort ? EXTRACT_TOOL : EXTRACT_TOOL_STRICT);
    }
    if (!answer.answered) throw new Error(`Claude returned no extraction tool call (${answer.stop ?? "no stop reason"})`);
    // Cut off again, what came back is part of a list, or none of it.
    const list = answer.stop === "max_tokens" ? null : answer.reported === undefined ? [] : asList<ExtractedPlan>(answer.reported);
    if (!list) {
      throw new Error(
        answer.stop === "max_tokens"
          ? "the page's plans did not fit in one answer, even with room to spare"
          : `plans came back as ${typeof answer.reported}, not a list — the page may not be readable without its scripts`
      );
    }
    reported = list;
    if (list.length) await rememberRead(url, "list", digest, variant, reported, LIST_READ_MODEL, content);
  }
  const named = reported.filter((p) => p?.name?.trim()).map(withoutBlanks);
  // Another builder's homes on a community's own site are not this builder's (ofThisBuilder).
  const answered = ofThisBuilder(named, runContext()?.builder);
  if (answered.length < named.length) {
    logger.info("Another builder's entries left out of a page shared by several builders", {
      url,
      builder: runContext()?.builder,
      kept: answered.length,
      leftOut: named.filter((p) => !answered.includes(p)).map((p) => `${p.name} (${p.builder})`),
    });
  }
  // A series is a page of plans, not a plan (Dream Finders' Seaire, Jeff
  // 2026-09-26): its page is read in its turn (extractPages).
  const series = [
    ...new Set(
      answered
        .filter((p) => p.seriesOfPlans === true && !opts.quickMoveIns)
        .map((p) => linkOnPage(p.sourceUrl, page.html, page.url || url))
        .filter((u): u is string => Boolean(u))
    ),
  ];
  const plans = answered
    .filter((p) => p.seriesOfPlans !== true)
    // Asked for plans only, a home that came back anyway is left to its own page.
    .filter((p) => !opts.plansOnly || (p.quickMoveIn !== true && !namesAnAddress(planName(p.name)) && !planInHomeLabel(p.name)));
  if (plans.length === 0 && pageLooksUnrendered(content)) {
    throw new Error(
      "the page carries no prices or sizes without its scripts — it draws its plans after loading, which a fetch cannot see (this builder needs a rendering engine)"
    );
  }

  // David Weekley's cards print each number after its label, and a reading
  // pairs them the wrong way round; the page's data says which is which,
  // and which tour is the card's own (weekley.ts, weekleyCards; Jeff,
  // 2026-12-08).
  const weekleyCard = isWeekleyPage(page.url || url) ? weekleyCards(page.html) : null;
  const listed = plans.map((p) => {
    // A home's address is its street alone, however much of the rest this
    // reading took in (streetAlone; Jeff, 2026-12-02).
    const read = streetAlone(planName(p.name));
    // A home named by its street address is a home, whatever this reading
    // said (namesAnAddress).
    const quickMoveIn = opts.quickMoveIns || p.quickMoveIn === true || namesAnAddress(read);
    // A plan's name as the page prints it, not with its bed count taken in (statedName).
    const name = quickMoveIn ? read : statedName(read, p, content);
    const price = statedPrice(p.price, content);
    const sourceUrl = linkOnPage(p.sourceUrl, page.html, page.url || url) ?? page.url ?? url;
    const card = weekleyCard?.(sourceUrl);
    return {
      planKey: normKey(name),
      name,
      price,
      priceDisplay: money(price ?? undefined),
      beds: card?.beds || (p.beds ?? ""),
      baths: card?.baths || (p.baths ?? ""),
      // The larger end of a size the page gives as a range (statedSqft).
      sqft: statedSqft(livingSqft(p.sqft, content), content, name),
      garages: card?.garages || (p.garages ?? null),
      homeType: p.homeType ?? null,
      quickMoveIn,
      // Only a home stands on a plan; a plan named as its own base plan is
      // Claude reading the field too eagerly, and means nothing downstream.
      relatedPlanName: (quickMoveIn ? p.relatedPlanName?.trim() || planInHomeLabel(name) : "") || null,
      comingSoon: false,
      sourceUrl,
      description: p.description?.trim() || null,
      virtualTourUrl: card ? card.tour : p.virtualTourUrl?.trim() || null,
      galleryImages: pictureAddresses(p.photoImages),
      blueprintImages: pictureAddresses(p.blueprintImages),
    };
  });
  return { url: page.url || url, plans: listed, pressed: page.pressed ?? null, homesPage: homesPageIn(page.html, page.url || url), series };
}

/** What a community calls the page of its homes for sale, as the last part of its address. */
const HOMES_PAGE = /^(move-?in-?ready(-homes)?|quick-?move-?ins?(-homes)?|available-homes|homes-ready-soon|ready-now(-homes)?|inventory(-homes)?|spec-homes|qmis?)$/i;

/**
 * The community's own page of homes for sale, where it keeps one beneath
 * its own address: Kolter's Woodland Preserve lists its plans on the
 * community page and its homes at ".../woodland-preserve/move-in-ready/",
 * and a run that did not know to read it came back with no homes at all
 * (2026-09-23). Only a page beneath the community's — the builder's page
 * of every home it has for sale anywhere is not this community's.
 * Exported for tests.
 */
export function homesPageIn(html: string, pageUrl: string): string | null {
  const baseUrl = documentBase(html, pageUrl);
  let community: URL;
  try {
    community = new URL(pageUrl);
  } catch {
    return null;
  }
  const beneath = community.pathname.replace(/\/+$/, "") + "/";
  for (const tag of html.match(A_TAG) ?? []) {
    const href = attrOf(tag, "href");
    if (!href || href.startsWith("#")) continue;
    let link: URL;
    try {
      link = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (link.host !== community.host || !link.pathname.startsWith(beneath)) continue;
    const last = link.pathname.split("/").filter(Boolean).pop() ?? "";
    if (HOMES_PAGE.test(last)) {
      link.hash = "";
      return link.href;
    }
  }
  return null;
}

/**
 * A plan's link as the page has it. Claude gives back the links it read,
 * mostly as written, but not always: Kolter's Cresswind page links a home
 * at ".../cresswind-lakewood-ranch/5804/move-in-ready/qd-556/", and one
 * run reported ".../cresswind-lakewood-ranch//5804/qd-556/", a page that
 * is not there — so the home's own page went unread and it came through
 * with no price and no picture (Jeff, 2026-09-26). A link the page does
 * not have is taken for the one page link that ends the same way and
 * holds every part of it, in order; where no one link does, it stays as
 * reported. Pure; exported for tests.
 */
export function linkOnPage(reported: string | null | undefined, html: string, pageUrl: string): string | null {
  const said = reported?.trim();
  if (!said) return null;
  const baseUrl = documentBase(html, pageUrl);
  let wanted: URL;
  try {
    wanted = new URL(said, baseUrl);
  } catch {
    return said;
  }
  const host = (u: URL) => u.host.replace(/^www\./i, "").toLowerCase();
  const parts = (u: URL) => u.pathname.split("/").filter(Boolean);
  const bare = (u: URL) => `${host(u)}/${parts(u).join("/")}`;
  const want = parts(wanted);
  const links: URL[] = [];
  for (const tag of html.match(A_TAG) ?? []) {
    const href = attrOf(tag, "href");
    if (!href || href.startsWith("#")) continue;
    try {
      links.push(new URL(href, baseUrl));
    } catch {
      continue;
    }
  }
  if (!want.length || links.some((l) => bare(l) === bare(wanted))) return said;
  const holds = (link: URL) => {
    const have = parts(link);
    if (host(link) !== host(wanted) || have[have.length - 1] !== want[want.length - 1]) return false;
    let next = 0;
    for (const part of have) if (part === want[next]) next += 1;
    return next === want.length;
  };
  const found = new Map(links.filter(holds).map((l) => [bare(l), l]));
  if (found.size !== 1) return said;
  const [link] = found.values();
  link.hash = "";
  return link.href;
}

/**
 * A plan's name as the builder files it, without the word a page puts in
 * front of a plan's code: Perry lists the same design as "3368F" on one
 * lot width's page and "Design 3368F" on the next (2026-09-23), and the
 * two would be taken for different plans. Only "Design" in front of a
 * numbered code goes — "Plan 2016" may be what a builder and the site
 * both call a plan, and "The Design House" is a name.
 * Nor the lot width a card puts in front of a name: William Ryan's card
 * for Charlotte reads "Executive Series 60' - Charlotte" and its page
 * "60' - Charlotte", and a run that read the card whole offered Charlotte
 * as a new plan beside the Charlotte on the site (Jeff, 2026-10-26).
 * Exported for tests.
 */
export function planName(name: string): string {
  return name
    .trim()
    .replace(/^design\s+(?=\d{3,5}[a-z]{0,2}\b)/i, "")
    .replace(LOT_WIDTH, "");
}

/** A lot width in front of a plan's name, its series' name with it or not: "Executive Series 60' - ", "60' - ". */
const LOT_WIDTH = /^(?:[a-z][a-z&'’ ]*?\bseries\s+)?\d{2,3}\s*(?:'|’|′|&#x27;|&#39;|ft\.?|feet|-?foot)\s*(?:[-–—|:]\s*|(?=[a-z]))(?=\S)/i;

/**
 * A key no base plan already has. A quick move-in named for the plan it is
 * built from would otherwise take that plan's key and the two would be read
 * as one; the id in its own page's address keeps them apart, and is the
 * same from one run to the next.
 */
export function distinctKey(plan: NormalizedPlan, taken: Set<string>): string {
  if (!taken.has(plan.planKey)) return plan.planKey;
  const tail = (plan.sourceUrl ?? "").split(/[?#]/)[0].split("/").filter(Boolean).pop() ?? "";
  const suffix = normKey(tail);
  let key = suffix ? `${plan.planKey}-${suffix}` : plan.planKey;
  for (let n = 2; taken.has(key); n++) key = `${plan.planKey}-${suffix || "home"}-${n}`;
  return key;
}

/**
 * One plan listed twice in a community — under two of its series. Perry
 * sells 3220F on its 75' lots and its 90' lots, at two prices and with a
 * half bath more on the larger lot, and the site carries one 3220F
 * (2026-09-23); a second row of the same name would be a duplicate there.
 * So the two are one plan: the lower price ("from"), the larger bed and
 * bath counts (the site shows the larger end of a range, standardize.ts),
 * and both listings' pictures, the first listing's leading. Pure;
 * exported for tests.
 */
export function mergeRepeatedPlan(first: NormalizedPlan, again: NormalizedPlan): NormalizedPlan {
  const priced = [first, again].filter((p) => typeof p.price === "number" && p.price > 0);
  const cheapest = priced.sort((a, b) => (a.price as number) - (b.price as number))[0];
  const larger = (a: string, b: string) => ((parseFloat(b) || 0) > (parseFloat(a) || 0) ? b : a);
  const union = (a: string[], b: string[]) => [...a, ...b.filter((u) => !a.includes(u))];
  return {
    ...first,
    price: cheapest?.price ?? first.price,
    priceDisplay: cheapest?.priceDisplay ?? money(cheapest?.price ?? undefined) ?? first.priceDisplay,
    beds: larger(first.beds, again.beds),
    baths: larger(first.baths, again.baths),
    sqft: first.sqft ?? again.sqft,
    garages: first.garages ?? again.garages,
    homeType: first.homeType ?? again.homeType,
    description: first.description ?? again.description,
    virtualTourUrl: first.virtualTourUrl ?? again.virtualTourUrl,
    comingSoon: first.comingSoon && again.comingSoon,
    // A listing that already brought a gallery keeps it: D.R. Horton's two
    // Oakfield pages carry the same plan's photographs from two folders,
    // and together they were every picture twice.
    galleryImages: first.galleryImages.length >= 4 ? first.galleryImages : union(first.galleryImages, again.galleryImages),
    galleryMeta: { ...again.galleryMeta, ...first.galleryMeta },
    blueprintImages: first.blueprintImages.length ? first.blueprintImages : again.blueprintImages,
  };
}

export interface ClaudeExtractParams {
  url?: string;
  /**
   * The pages the plans are listed on, where that is not the community
   * page itself. Perry splits a community by lot width and lists the
   * homes under each — four pages, one community (Jeff, 2026-09-22).
   * When set, these are read instead of `url`, which stays the
   * community's own address.
   */
  listUrls?: string[];
  /** A second page, where the builder lists its quick move-ins away from its plans. */
  quickMoveInUrl?: string;
  hint?: string;
  /** When the run stops opening pages (sync.ts, RUN_READ_MS); pages not started by then are left unread. */
  runDeadline?: number;
  /**
   * A plan listed in two series of the community is two plans, not one
   * listed twice (series-labels.ts): Ashton Woods' Duval in Oakfield
   * Trails' Traditional and Signature series. Set by the run for the
   * builders that sell so (SERIES_BUILDERS).
   */
  keepSeriesApart?: boolean;
  /**
   * Read through a browser (extractWithRender): a CSS selector the list
   * page is read only once it shows, for a page that fetches its plans
   * after its header has drawn (render.ts, RenderOptions.waitFor; Neal
   * Signature's Waterbury Park, ".p7-home-card").
   */
  waitFor?: string;
}

/**
 * The longest one plan's page takes: a fetch or a render, and Claude's
 * read. A page is not started with less than this left before the run's
 * deadline.
 */
const PAGE_READ_MS = 35_000;

/**
 * What a community calls the tab its homes for sale sit behind. Richmond
 * American's is a button that changes nothing in the address bar, so
 * there is no page to point the connection at — the tab has to be
 * pressed (Jeff, 2026-09-22).
 */
const HOMES_TAB = [
  "move-in ready",
  "move-in ready homes",
  "quick move-in",
  "quick move-ins",
  "quick move-in homes",
  "available homes",
  "homes for sale",
  "inventory homes",
] as const;

/** How many loads of a community's page its homes tab is given before the run goes without its homes. */
const HOMES_TAB_LOADS = 3;

/**
 * A community's homes behind its own tab, its page loaded again where a
 * load of it failed. Richmond American's site loses its own connection on
 * about half the loads of a page (probed 2026-10-24: six loads of ten
 * stopped half drawn, with no tab to press, and the night's run pressed
 * the tab on a page that then came back as 2,930 bytes), and a new load is
 * as likely to draw as any. One bad load cost Estates at Rivers Edge all
 * ten of its homes, the run came back "partial: 5 of the 15 plans", and
 * nothing read it again until a person pressed Run (Jeff, 2026-10-24). A
 * load that drew and has no such tab is the page's answer, and is not
 * tried again; nor is one the run has no time left for. Exported for
 * tests.
 */
export async function homesBehindTab<T>(read: () => Promise<T>, url: string, runDeadline?: number): Promise<T> {
  for (let load = 1; ; load++) {
    try {
      return await read();
    } catch (error) {
      if (load >= HOMES_TAB_LOADS || Date.now() + PAGE_READ_MS > (runDeadline ?? Infinity)) throw error;
      logger.warn("A community's homes tab could not be read; loading its page again", {
        url,
        load,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

/** The generic engine. Reads every page the same way; only the reader differs. */
async function extractPages(
  params: ClaudeExtractParams,
  read: PageReader,
  atOnce: number,
  can: { press?: boolean; listsFirst?: boolean; readPlanPage?: PageReader; renderAgain?: PageReader } = {}
): Promise<NormalizedPlan[]> {
  // The pages the plans are listed on: the community page, unless the
  // connection names others (a builder that splits a community by lot
  // width lists its homes under each).
  const planPages = (params.listUrls ?? []).map((u) => u.trim()).filter(Boolean);
  if (!planPages.length && params?.url) planPages.push(params.url);
  if (!planPages.length) throw new Error("this extractor requires extractor_params.url");

  const listPages = new Set<string>(planPages);
  const taken = new Set<string>();
  const listed: NormalizedPlan[] = [];
  const refused: string[] = [];
  const readPages: string[] = [];
  // The list pages at once, not one after another: Perry's Star Farms is
  // four rendered pages, each a long answer, and read in turn they took
  // most of a run before a single plan page was opened (2026-09-23). The
  // plans are still taken in the pages' order, so keys come out the same.
  // The homes behind a community's own tab (below): a page's homes, or none.
  const pressForHomes = async (pageUrl: string): Promise<NormalizedPlan[]> => {
    try {
      const homes = await homesBehindTab(
        () => listPage(pageUrl, { hint: params.hint, quickMoveIns: true, press: HOMES_TAB, read }),
        pageUrl,
        params.runDeadline
      );
      if (!homes.pressed) return [];
      logger.info("Read a community's homes from behind its own tab", { url: pageUrl, tab: homes.pressed, homes: homes.plans.length });
      return homes.plans;
    } catch (error) {
      logger.warn("A community's homes tab could not be read", {
        url: pageUrl,
        error: error instanceof Error ? error.message : String(error),
      });
      return [];
    }
  };
  // Not beside the list where the list pages must be loaded one at a time
  // (extractWithRender, waitFor): the tab is pressed once they are read.
  const pressedEarly = can.press && !can.listsFirst && planPages.length === 1 ? pressForHomes(planPages[0]) : null;
  // A homes page the connection names is read beside the plans' pages, not
  // after them: Kolter's Cresswind lists twenty plans on one page and its
  // homes on another, each a long answer, and read in turn they took the
  // run's reading time and left all twenty-nine plan pages unread (Jeff,
  // 2026-09-26).
  const namedHomes = params.quickMoveInUrl?.trim() || null;
  const homesRead = (homesUrl: string) =>
    listPage(homesUrl, { hint: params.hint, quickMoveIns: true, read }).then(
      (page) => ({ page, error: null }),
      (error: unknown) => ({ page: null, error })
    );
  const homesEarly = namedHomes && !listPages.has(namedHomes) ? homesRead(namedHomes) : null;

  const lists = await mapLimit(planPages, 4, async (pageUrl) => {
    try {
      return { pageUrl, page: await listPage(pageUrl, { hint: params.hint, read, plansOnly: homesEarly !== null }) };
    } catch (error) {
      return { pageUrl, error: error instanceof Error ? error.message : String(error) };
    }
  });
  // The series a plan is listed in, where the builder sells one plan in two (series-labels.ts).
  const seriesOfPlan = (plan: NormalizedPlan) => (params.keepSeriesApart && params.url ? seriesOfPage(plan.sourceUrl, params.url) : null);
  const take = (plan: NormalizedPlan) => {
    // A base plan another of the community's pages already listed is
    // that plan again, not a second one (mergeRepeatedPlan) — unless the
    // other listing is in another of its series.
    const series = plan.quickMoveIn ? null : seriesOfPlan(plan);
    const twin = plan.quickMoveIn
      ? -1
      : listed.findIndex((p) => !p.quickMoveIn && p.planKey === plan.planKey && seriesOfPlan(p) === series);
    if (twin >= 0) {
      listed[twin] = mergeRepeatedPlan(listed[twin], plan);
      return;
    }
    // And a home another page listed is that home again (sameHome).
    if (plan.quickMoveIn && listed.some((p) => p.quickMoveIn && sameHome(p, plan))) return;
    const inSeries = series && taken.has(plan.planKey) ? { ...plan, planKey: `${plan.planKey}-${normKey(series)}` } : plan;
    const planKey = distinctKey(inSeries, taken);
    taken.add(planKey);
    listed.push({ ...plan, planKey });
  };
  const series = new Set<string>();
  for (const { pageUrl, page, error } of lists) {
    if (!page) {
      // One page of four going down should cost the run that page, not the
      // other three — but a run that read nothing at all has failed, and
      // says which page said what.
      logger.warn("Plan list page could not be read", { url: pageUrl, error });
      refused.push(`${pageUrl}: ${error}`);
      continue;
    }
    listPages.add(page.url);
    readPages.push(page.url || pageUrl);
    for (const plan of withoutSharedAddress(page.plans)) take(plan);
    for (const u of page.series ?? []) series.add(u);
  }
  if (refused.length === planPages.length) throw new Error(refused.join("; "));

  // The pages of the series the lists pointed to, one level down, for the
  // plans each one holds: Dream Finders' Seaire lists four series and not
  // one plan, and a run that took the series for plans offered four
  // "plans" and left twenty-nine homes with nothing to file under (Jeff,
  // 2026-09-26).
  const seriesPages = [...series].filter((u) => !listPages.has(u)).slice(0, 8);
  const seriesRead = await mapLimit(seriesPages, 4, async (pageUrl) => {
    try {
      return { pageUrl, page: await listPage(pageUrl, { hint: params.hint, read, plansOnly: homesEarly !== null }) };
    } catch (error) {
      logger.warn("A series' page could not be read", { url: pageUrl, error: error instanceof Error ? error.message : String(error) });
      return { pageUrl, page: null };
    }
  });
  for (const { pageUrl, page } of seriesRead) {
    if (!page) continue;
    listPages.add(pageUrl).add(page.url);
    readPages.push(page.url || pageUrl);
    for (const plan of withoutSharedAddress(page.plans)) take(plan);
  }

  // The builder's own page of homes for sale, where it keeps one away from
  // its plans (Stock's /inventory/, Jeff 2026-09-22). A page that cannot be
  // read costs the run its homes, never its plans.
  // Named in the connection, or linked from beneath the community's own page.
  const homesUrl = namedHomes || lists.map((l) => l.page?.homesPage).find(Boolean) || undefined;
  if (homesUrl && (homesEarly || !listPages.has(homesUrl))) {
    try {
      const { page: homesPage, error } = await (homesEarly ?? homesRead(homesUrl));
      if (!homesPage) throw error;
      listPages.add(homesUrl).add(homesPage.url);
      // A home named for the plan it is built from would take that plan's key.
      for (const home of homesPage.plans) {
        // One the plans' page listed too is that home once, as this page
        // lists it (sameHome).
        const twin = listed.findIndex((p) => p.quickMoveIn && sameHome(p, home));
        if (twin >= 0) {
          taken.delete(listed[twin].planKey);
          listed.splice(twin, 1);
        }
        const planKey = distinctKey(home, taken);
        taken.add(planKey);
        listed.push({ ...home, planKey });
      }
    } catch (error) {
      logger.warn("Quick move-in page could not be read", {
        url: homesUrl,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // And the community that keeps its homes for sale behind a tab instead
  // of on a page of its own. There is no address to point at, so the tab
  // is pressed and the same page read again — which only a browser can
  // do, and which costs one read and no model call where the page has no
  // such tab (Richmond American, Jeff 2026-09-22). Only where the lists
  // showed no homes of their own: Perry lists its homes beside its plans,
  // and pressing for a tab its four pages do not have cost the run the
  // time its plan pages needed (2026-09-23). A community of one page has
  // its tab pressed while the page itself is read (started above).
  if (can.press && !listed.some((p) => p.quickMoveIn)) {
    const behindTabs = pressedEarly ? [await pressedEarly] : await mapLimit(readPages, 1, pressForHomes);
    for (const homes of behindTabs) {
      for (const home of homes) {
        const planKey = distinctKey(home, taken);
        taken.add(planKey);
        listed.push({ ...home, planKey });
      }
    }
  }

  // Every page read and not one plan on any: a page fetched without its
  // scripts often lists nothing its visitors see — Homes by WestBay's
  // Crosswind Ranch shows nineteen floor plans and fetches as seventeen
  // thousand characters without a price (2026-09-23). Said plainly, so
  // the fix is in the message rather than in a guess.
  if (!listed.length && !can.press) {
    throw new Error(
      `no plans on ${readPages.join(", ")} as fetched — if the builder's page shows plans, it draws them after loading: switch this builder to Render + Claude`
    );
  }

  return oneHomeEach(
    await readPlanPages(listed, {
      read,
      atOnce,
      runDeadline: params.runDeadline,
      readPlanPage: can.readPlanPage,
      renderAgain: can.renderAgain,
      listPages,
    })
  );
}

/** A link's host and path parts, "www." and the empty parts aside. */
function linkParts(url: string | null | undefined): { host: string; parts: string[] } | null {
  try {
    const u = new URL(String(url ?? ""));
    return { host: u.host.replace(/^www\./i, "").toLowerCase(), parts: u.pathname.split("/").filter(Boolean) };
  } catch {
    return null;
  }
}

/**
 * Whether two listings are one home: the same street address, or links to
 * the same home's page however the two pages spell them. Kolter lists each
 * Cresswind home on the community's plans page as ".../cresswind-lakewood-
 * ranch//5804/qd-556/" and on its move-in-ready page as ".../5804/move-in-
 * ready/qd-556/" — one home, whose page was read twice and offered twice
 * (Jeff, 2026-09-26). The links end in the same part, one carrying a
 * number, and one holds every part of the other in order. Pure; exported
 * for tests.
 */
export function sameHome(a: NormalizedPlan, b: NormalizedPlan): boolean {
  if (namesAnAddress(a.name) && normKey(a.name) === normKey(b.name)) return true;
  const x = linkParts(a.sourceUrl);
  const y = linkParts(b.sourceUrl);
  if (!x || !y || x.host !== y.host || !x.parts.length || !y.parts.length) return false;
  const last = x.parts[x.parts.length - 1];
  if (last !== y.parts[y.parts.length - 1] || !/\d/.test(last)) return false;
  const [short, long] = x.parts.length <= y.parts.length ? [x.parts, y.parts] : [y.parts, x.parts];
  let next = 0;
  for (const part of long) if (part === short[next]) next += 1;
  return next === short.length;
}

/**
 * Each home once, by its key: a home the list named by a label takes its
 * address from its own page (homeAddressed), and may then be a home
 * already listed under that address. The one read more fully stays: its
 * page read, then more pictures, then a price. Pure; exported for tests.
 */
export function oneHomeEach(plans: NormalizedPlan[]): NormalizedPlan[] {
  const score = (p: NormalizedPlan) => (p.pageUnread ? 0 : 1000) + p.galleryImages.length * 2 + (p.price ? 1 : 0);
  const kept = new Map<string, NormalizedPlan>();
  for (const plan of plans) {
    const had = kept.get(plan.planKey);
    if (!had || !plan.quickMoveIn || !had.quickMoveIn) {
      if (!had) kept.set(plan.planKey, plan);
      continue;
    }
    if (score(plan) > score(had)) kept.set(plan.planKey, plan);
  }
  return plans.filter((p) => kept.get(p.planKey) === p);
}


/**
 * What a plan viewer adds to a plan page: its floors where the page shows
 * no drawing of its own, and its elevations where the page shows no
 * outside of the house — never the same plan or house drawn again (Neal
 * Communities' Canoe Creek, Jeff 2026-09-25). Pure; exported for tests.
 */
export function viewerFills(
  page: { blueprints: string[]; photos: string[]; ownElevations: boolean },
  viewer: PlanViewerExtras
): { blueprints: string[]; photos: string[]; meta: Record<string, GalleryMeta>; tour: string | null } {
  const blueprints = page.blueprints.length ? page.blueprints : [...viewer.drawings];
  if (page.ownElevations) return { blueprints, photos: page.photos, meta: {}, tour: viewer.tour };
  const kept = new Set(page.photos.map(pictureKey));
  const added = viewer.elevations.filter((src) => !kept.has(pictureKey(src)));
  return { blueprints, photos: [...page.photos, ...added], meta: viewer.meta, tour: viewer.tour };
}

/**
 * A picture read both as a photograph and as a drawing is one or the
 * other. It is the photograph where it leads the gallery or its caption
 * names a room or an outside view: Richmond's Palm came back with its own
 * main picture, as .webp, for a floor plan (2026-09-23). Otherwise it is
 * the drawing: SimplyDwell's "Jasmine-2.jpg" is its floor plan, and a run
 * that also read it as a photo left the plan without one (2026-09-23).
 * And each drawing once, however it is spelled: Neal's list, its page
 * and Claude's reading gave one floor plan from two hosts, with and
 * without a query, and the queue showed it three times (2026-09-24).
 * Pure; exported for tests.
 */
export function drawingsOrPhotos(
  drawings: string[],
  photos: { urls: string[]; meta: Record<string, GalleryMeta> }
): { blueprintImages: string[]; galleryImages: string[]; galleryMeta: Record<string, GalleryMeta> } {
  const room = (u: string) => photos.meta[u]?.room;
  const photographs = new Set(photos.urls.filter((u, i) => i === 0 || (room(u) && room(u) !== "other")).map(pictureKey));
  // Each drawing once, at its largest spelling (Kolter's, 2026-09-28).
  const blueprintImages = onePerPicture(drawings).photos.filter((u) => !photographs.has(pictureKey(u)));
  const drawn = new Set(blueprintImages.map(pictureKey));
  const galleryImages = photos.urls.filter((u, i) => i === 0 || !drawn.has(pictureKey(u)));
  const galleryMeta = Object.fromEntries(Object.entries(photos.meta).filter(([u]) => galleryImages.includes(u)));
  return { blueprintImages, galleryImages, galleryMeta };
}

/**
 * Each plan's own page read for what the list left out — its gallery, its
 * drawings, its tour, its description — then the drawings sorted from the
 * views and the photos put in the order the site shows rooms in. The
 * engines here read their lists with Claude; a builder whose list is a
 * feed (WestBay, KB, Highland) reads its plans' pages the same way.
 */
export async function readPlanPages(
  listed: NormalizedPlan[],
  opts: {
    read: PageReader;
    atOnce: number;
    runDeadline?: number;
    readPlanPage?: PageReader;
    renderAgain?: PageReader;
    /** The list pages themselves, which are no plan's own page. */
    listPages?: Set<string>;
  }
): Promise<NormalizedPlan[]> {
  // Each plan's own page, where the list linked one of its own. A page
  // that cannot be read costs that plan its extras, never the run.
  // Base plans first: where a community has more pages than a run has
  // time for, it is the homes' pages that go unread, not the plans'.
  // And the homes in an order that turns with the day, so the homes a run
  // has no time for are not the same homes every night (Richmond's last
  // five, 2026-09-23); what a home's page gave before stays until then.
  // The plans take turns the same way: Kolter's Cresswind has twenty, and
  // a run with time for twelve read the same twelve every night (Jeff,
  // 2026-09-26).
  const day = Math.floor(Date.now() / 86_400_000);
  const turned = (list: number[]) => {
    const turn = list.length ? day % list.length : 0;
    return [...list.slice(turn), ...list.slice(0, turn)];
  };
  const byPlansFirst = [
    ...turned([...listed.keys()].filter((i) => !listed[i].quickMoveIn)),
    ...turned([...listed.keys()].filter((i) => listed[i].quickMoveIn)),
  ];
  const deadline = opts.runDeadline ?? Infinity;
  // A page still being read when the reading time is up is left unread,
  // not waited for. A page is started only with PAGE_READ_MS left, but one
  // of Richmond's that loses its connection takes a minute and more to
  // give up drawing: Rye Manor's re-check found all four of its homes,
  // was still drawing Darius seventy seconds past its reading time, and
  // was cut off at five minutes with nothing kept — the three homes it had
  // just read stayed queued for removal (Jeff, 2026-11-20).
  let timesUp: ReturnType<typeof setTimeout> | undefined;
  const late = Number.isFinite(deadline)
    ? new Promise<null>((resolve) => {
        timesUp = setTimeout(() => resolve(null), Math.max(0, deadline - Date.now()));
      })
    : null;
  const byDeadline = async (plan: NormalizedPlan, reading: Promise<NormalizedPlan>): Promise<NormalizedPlan> => {
    const read = late ? await Promise.race([reading, late]) : await reading;
    if (read) return read;
    logger.warn("Plan page was still being read when the run's reading time ran out", { planKey: plan.planKey, url: plan.sourceUrl });
    return { ...plan, pageUnread: true };
  };
  const readOne = async (plan: NormalizedPlan): Promise<NormalizedPlan> => {
    try {
      // Drawn again only while the run has time for it.
      const renderAgain = opts.renderAgain
        ? (url: string, readOpts?: Parameters<PageReader>[1]) => {
            if (Date.now() + PAGE_READ_MS > deadline) throw new Error("no time to draw the page again");
            return opts.renderAgain!(url, readOpts);
          }
        : undefined;
      return await readPlanPageWithClaude(plan, opts.readPlanPage ?? opts.read, renderAgain);
    } catch (error) {
      logger.warn("Plan page could not be read", {
        planKey: plan.planKey,
        url: plan.sourceUrl,
        error: error instanceof Error ? error.message : String(error),
      });
      // What that page holds is unknown this run, not gone (diff.ts).
      return { ...plan, pageUnread: true };
    }
  };
  const readInOrder = await mapLimit(byPlansFirst, opts.atOnce, async (i) => {
    const plan = listed[i];
    if (!plan.sourceUrl || opts.listPages?.has(plan.sourceUrl)) return plan;
    // Out of time: this page is left for the next run, and what an earlier
    // run found on it stays (diff.ts).
    if (Date.now() + PAGE_READ_MS > deadline) return { ...plan, pageUnread: true };
    return byDeadline(plan, readOne(plan));
  });
  clearTimeout(timesUp);
  const pages: NormalizedPlan[] = new Array(listed.length);
  byPlansFirst.forEach((i, n) => (pages[i] = readInOrder[n]));

  // What remains pointing at a builder's own page about a tour is followed
  // to the tour it shows. Only those: a plan that already has a real tour,
  // or none at all, costs nothing.
  const toured = await mapLimit(pages, opts.atOnce, async (plan) => {
    // Not one a builder only calls a tour: Perry's "3D Tour" is an
    // interactive drawing, and there is nothing behind it to follow
    // (standardize.ts, which drops it either way).
    // Nor one the page's own markup named (ashton.ts, medallion.ts): Medallion's
    // YouTube video is the tour itself, not a page about one.
    const tour = asTour(plan.virtualTourUrl);
    if (!tour || isTourUrl(tour) || plan.tourStated || Date.now() + PAGE_READ_MS > deadline) return plan;
    const deeper = await tourBehind(tour, opts.read);
    return deeper ? { ...plan, virtualTourUrl: deeper } : plan;
  });

  return toured.map((plan) => {
    const { drawings, views } = sortDrawings(plan.blueprintImages, plan.galleryImages);
    const outside = Object.fromEntries(views.map((u) => [u, OUTSIDE_META]));
    // A view already in the gallery under another spelling is not added again (pictureKey).
    const shown = new Set(plan.galleryImages.map(pictureKey));
    const photos = [...plan.galleryImages, ...views.filter((u) => !shown.has(pictureKey(u)))];
    const ordered = orderPhotos(photos, { ...outside, ...plan.galleryMeta });
    return { ...plan, ...drawingsOrPhotos(drawings, ordered) };
  });
}

/** Builders whose pages carry their plans in the HTML: a plain fetch. */
export async function extractWithClaude(params: ClaudeExtractParams): Promise<NormalizedPlan[]> {
  // Six at a time: a community of two dozen plans, each page a read and a
  // question, took 267 of its 300 seconds four at a time (Neal's Palm Grove,
  // 2026-09-23).
  return extractPages(params, fetchPage, 6);
}

/**
 * Builders whose pages are empty without a browser (Richmond American's
 * Blazor site, Jeff 2026-09-22). A browser is rented for the run and
 * given back at the end of it, whether or not the run went well; fewer
 * pages at a time, since each one is a tab rather than a request.
 *
 * Three at a time rather than two: one Richmond community is eight plans
 * and eleven homes, and every one of them has a page of its own to open
 * (Jeff, 2026-09-22). A page the budget cannot reach is not a loss of
 * what it holds — the plan says its page went unread and the diff leaves
 * that plan's gallery alone (diff.ts).
 */
export async function extractWithRender(params: ClaudeExtractParams): Promise<NormalizedPlan[]> {
  const { withRenderer, siteStopsBrowsers } = await import("@/lib/floorplans/extractors/render");
  // The browser's budget is the run's reading time, where the run has one.
  const budget = Math.max(0, params.runDeadline ? params.runDeadline - Date.now() : RENDER_RUN_MS);
  return withRenderer(budget, (renderPage) => {
    // A plan's own page is fetched first and rendered only if the fetch
    // shows no facts: Perry's community has thirty-nine plans and twenty
    // homes, and rendering every one of their pages took the whole budget
    // and more — fifty-nine pages went unread (2026-09-23). A page that
    // needs a browser, like Richmond's, still gets one.
    // Eight plan pages at a time, of which no more than three in the
    // browser: most fetch whole, and a fetch and a read cost the browser
    // nothing (Perry's fifty-four pages, 2026-09-23).
    const renderSlot = slots(3);
    const fetchThenRender: PageReader = async (url, opts) => {
      // A site whose bot check stops browsers stops a plain fetch too,
      // and every refused request counts against the next page.
      if (siteStopsBrowsers(url)) return renderSlot(() => renderPage(url, opts));
      try {
        const fetched = await fetchPage(url, opts);
        if (!pageLooksUnrendered(distill(fetched.html, fetched.url))) return fetched;
      } catch {
        // a page that will not fetch may still render
      }
      return renderSlot(() => renderPage(url, opts));
    };
    // A list page that fetches its plans after its header: read once it
    // shows them, one load of the site at a time, and loaded again as a
    // first visit when it never did. Neal Signature's Waterbury Park was
    // loaded twice at once — the plans, and the homes tab it does not have
    // — and only one load drew its four cards; the one read was the other,
    // three runs running, and each failed as "zero results" (2026-11-05).
    const waitFor = typeof params.waitFor === "string" && params.waitFor.trim() ? params.waitFor.trim() : null;
    const oneLoadAtATime = slots(1);
    const readList: PageReader = waitFor
      ? (url, opts) =>
          oneLoadAtATime(async () => {
            const first = await renderPage(url, { ...opts, waitFor });
            if (first.waited !== false || opts?.press) return first;
            logger.warn("A list page never showed its plans; loading it again as a first visit", { url, waitFor });
            return renderPage(url, { ...opts, waitFor, afresh: true }).catch(() => first);
          })
      : renderPage;
    return extractPages(params, readList, 8, {
      press: true,
      listsFirst: waitFor !== null,
      readPlanPage: fetchThenRender,
      renderAgain: (url, opts) => renderSlot(() => renderPage(url, opts)),
    });
  });
}
