// Emits the SQL that seeds Life At Sarasota's neighborhoods and subdivision
// terms into ls_villages / ls_village_terms. Run once to produce the data
// block of supabase/migrations/094_sarasota_villages.sql; afterwards the
// Hub's Neighborhoods page is the place to change terms.
//
//   node scripts/listings-sarasota-villages.mjs > /tmp/sarasota-villages.sql
//
// Unlike Parrish, Wellen Park and Lakewood there is no dashboard page code
// to transcribe: the site is new. The source is Jeff's draft of 2026-11-30
// (sarasota-neighborhoods-draft.csv), whose terms were tested against the
// Active Sarasota listings the engine already holds for Life At Lakewood.
// They are kept exactly as written there.
//
// Three things about this list that the next reader should know:
//
//  - Skye Ranch is ONE neighborhood at launch (Jeff, 2026-11-30). It takes
//    Esplanade at Skye Ranch, Cassia, the townhomes and the rest: all 18 MLS
//    spellings contain "skye ranch". If it is ever split, use full phrases,
//    because a bare "cassia" loses to "skye ranch" (the longer term wins).
//
//  - Never add the bare term "esplanade": it would also take Esplanade at
//    Skye Ranch and Esplanade by Siesta Key. Esplanade on Palmer Ranch is
//    matched by "esplanade on palmer" and its spellings, each longer than
//    "palmer ranch", so it wins over the Palmer Ranch catch-all.
//
//  - Two known gaps. Palmer Ranch's term list is incomplete (the master
//    community has more subdivisions than these six terms name). Talon
//    Preserve's term is untested: its address is Nokomis, which no site
//    pulled before this one, so there were no listings to test against.
//
// No Wix item ids and no tag icons: the site's Wix copy still holds
// Parrish's neighborhood items, so there is nothing of Sarasota's to point
// at yet. wix_item_id is NULL and display is {} until those items exist.

const SITE_DOMAIN = "lifeatsarasota.com";
const PAGE = (slug) => `https://www.lifeatsarasota.com/neighborhood/${slug}`;

// name -> [page slug, subdivision terms]
const VILLAGES = {
  "Skye Ranch": ["skye-ranch", ["skye ranch"]],
  "Grand Park": ["grand-park", ["grand park", "lt ranch"]],
  "Lakeview Crossing": ["lakeview-crossing", ["lakeview crossing"]],
  "Sageleaf": ["sageleaf", ["sageleaf"]],
  "Hawkstone": ["hawkstone", ["hawkstone"]],
  "Artistry": ["artistry", ["artistry"]],
  "Palmer Ranch": ["palmer-ranch", ["palmer ranch", "stoneybrook", "turtle rock", "prestancia", "silver oak", "sandhill preserve"]],
  "Promenade Estates": ["promenade-estates", ["promenade estates", "promenade/palmer"]],
  "Esplanade on Palmer Ranch": ["esplanade-on-palmer-ranch", ["esplanade on palmer", "esplanade palmer", "esplanade/palmer", "legacy estates"]],
  "Hammock Preserve": ["hammock-preserve", ["hammock preserve"]],
  "Sunrise Preserve": ["sunrise-preserve", ["sunrise preserve"]],
  "Talon Preserve": ["talon-preserve", ["talon preserve"]],
};

export function sarasotaVillages() {
  const seen = new Map();
  const out = [];
  for (const [name, [slug, terms]] of Object.entries(VILLAGES)) {
    if (!terms.length) throw new Error(`village ${name} has no term`);
    for (const term of terms) {
      if (term !== term.trim().toLowerCase()) throw new Error(`term "${term}" must be lowercase and trimmed`);
      if (seen.has(term)) throw new Error(`term "${term}" is on both ${seen.get(term)} and ${name}`);
      seen.set(term, name);
    }
    out.push({ name, slug, itemId: null, pageUrl: PAGE(slug), display: {}, terms: [...terms] });
  }
  return out;
}

const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

export function sarasotaVillagesSql() {
  const villages = sarasotaVillages();
  const rows = villages.map((v) => `    (${q(v.name)}, ${q(v.slug)}, NULL::text, ${q(v.pageUrl)}, ${q(JSON.stringify(v.display))}::jsonb)`);
  const termRows = villages.flatMap((v) => v.terms.map((t) => `    (${q(v.name)}, ${q(t)})`));
  return [
    `-- ${villages.length} neighborhoods, ${termRows.length} subdivision terms (scripts/listings-sarasota-villages.mjs).`,
    `WITH site AS (SELECT id FROM ls_sites WHERE domain = ${q(SITE_DOMAIN)}),`,
    `village_rows(name, wix_slug, wix_item_id, page_url, display) AS (VALUES`,
    rows.join(",\n"),
    `)`,
    `INSERT INTO ls_villages (site_id, name, wix_slug, wix_item_id, page_url, display)`,
    `SELECT site.id, v.name, v.wix_slug, v.wix_item_id, v.page_url, v.display FROM village_rows v, site`,
    `ON CONFLICT (site_id, name) DO UPDATE SET wix_slug = EXCLUDED.wix_slug, wix_item_id = EXCLUDED.wix_item_id, page_url = EXCLUDED.page_url, display = EXCLUDED.display, updated_at = now();`,
    ``,
    `WITH site AS (SELECT id FROM ls_sites WHERE domain = ${q(SITE_DOMAIN)}),`,
    `term_rows(village_name, term) AS (VALUES`,
    termRows.join(",\n"),
    `)`,
    `INSERT INTO ls_village_terms (site_id, village_id, term)`,
    `SELECT site.id, v.id, t.term FROM term_rows t JOIN site ON true JOIN ls_villages v ON v.site_id = site.id AND v.name = t.village_name`,
    `ON CONFLICT DO NOTHING;`,
  ].join("\n");
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  process.stdout.write(sarasotaVillagesSql() + "\n");
}
