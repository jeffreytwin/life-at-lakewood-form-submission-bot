/**
 * Reads the upcoming-closings report as Salesforce's Analytics API returns
 * it (run with details), so the Zap can hand the report over untouched, the
 * way the close-rates Zap does, and the frontlines team shapes it in
 * Salesforce's report builder rather than in Zapier (Jeff, 2026-12-04).
 *
 * Columns are found by their labels, in any order, so a column can be added
 * or moved without breaking this. In a report cell, `label` is what the
 * report shows and `value` is what is behind it: for a name that links to a
 * record (the opportunity, its account, its owner) the value is that
 * record's id, which is where the ids come from when the report has no id
 * column of its own.
 *
 * A report grouped by a field (the commission schedule is grouped by owner)
 * no longer has that field as a column: it is the heading over each group
 * of rows. Those headings are read as columns too, so the report can be
 * used as it stands.
 */

export interface Cell {
  label: string;
  value: unknown;
}

export interface ReportClosing {
  opportunity_id: string | null;
  account_id: string | null;
  contact_id: string | null;
  client_name: string | null;
  client_first_name: string | null;
  client_phone: string | null;
  closing_date: string | null;
  lead_source: string | null;
  personal_network: string | null;
  already_asked: string | null;
  owner_id: string | null;
  owner_name: string | null;
}

export interface ParsedClosingsReport {
  closings: ReportClosing[];
  /** What the report has to have and doesn't, in the words of a column heading. */
  missing: string[];
  /** The column headings the report does have, to help fix a missing one. */
  columns: string[];
}

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** A Salesforce record id: 15 or 18 letters and digits, starting with the object's prefix. */
export function idWith(prefix: string, value: unknown): string | null {
  return typeof value === "string" && /^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/.test(value) && value.startsWith(prefix)
    ? value
    : null;
}

export const shown = (cell: Cell | undefined): string | null => {
  if (!cell) return null;
  const label = typeof cell.label === "string" ? cell.label.trim() : "";
  // Salesforce shows an empty cell as "-".
  return label === "" || label === "-" ? null : label;
};

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const looksLikeReport = (r: Record<string, unknown>) => !!(r.factMap || r.reportMetadata);

/** The report itself, wherever in an envelope it sits; parsed data before text of the same. */
function findReport(value: unknown, depth: number): Record<string, unknown> | null {
  let inner = value;
  if (typeof inner === "string") {
    const text = inner.trim();
    if (!text.startsWith("{")) return null;
    try {
      inner = JSON.parse(text);
    } catch {
      return null;
    }
  }
  const record = asRecord(inner);
  if (!record) return null;
  if (looksLikeReport(record) || depth >= 4) return looksLikeReport(record) ? record : null;
  for (const key of ["data", "response", "result", "report", "body"]) {
    if (key in record) {
      const found = findReport(record[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * The report from what a Zap sent: the report itself, its JSON as text, or
 * either inside an envelope. Zapier's Salesforce API step hands over
 * { request, response: { status, headers, body: "<the report as text>",
 * data: <the report> } }, so the report is looked for a few layers in.
 * Null if there is no report to be found.
 */
export function unwrapReport(input: unknown): Record<string, unknown> | null {
  let raw = input;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = null;
    }
  }
  return findReport(raw, 0);
}

export function parseClosingsReport(input: unknown): ParsedClosingsReport {
  // However the Zap came by the report, it may arrive inside an envelope.
  const report = unwrapReport(input);
  const detailColumns = asRecord(report?.reportMetadata)?.detailColumns;
  const info = asRecord(asRecord(report?.reportExtendedMetadata)?.detailColumnInfo) ?? {};
  const factMap = asRecord(report?.factMap) ?? {};

  const detailLabels: string[] = Array.isArray(detailColumns)
    ? detailColumns.map((name) => {
        const label = asRecord(info[String(name)])?.label;
        return typeof label === "string" ? label : String(name);
      })
    : [];

  // What the rows are grouped by, outermost first, as further columns.
  const groupedBy = asRecord(report?.reportMetadata)?.groupingsDown;
  const groupInfo = asRecord(asRecord(report?.reportExtendedMetadata)?.groupingColumnInfo) ?? {};
  const groupLabels: string[] = Array.isArray(groupedBy)
    ? groupedBy.map((g) => {
        const name = String(asRecord(g)?.name ?? "");
        const label = asRecord(groupInfo[name])?.label;
        return typeof label === "string" ? label : name;
      })
    : [];
  const topGroups = asRecord(report?.groupingsDown)?.groupings;

  /** The headings over a group of rows, from its key in the fact map ("0_2!T" is the third group inside the first). */
  const groupCells = (factKey: string): (Cell | undefined)[] => {
    const cells: (Cell | undefined)[] = groupLabels.map(() => undefined);
    const path = factKey.split("!")[0];
    if (!/^\d+(_\d+)*$/.test(path)) return cells;
    let level: unknown = topGroups;
    path.split("_").forEach((index, depth) => {
      const group = Array.isArray(level) ? asRecord(level[Number(index)]) : null;
      if (group && depth < cells.length) {
        cells[depth] = { label: String(group.label ?? ""), value: group.value };
      }
      level = group?.groupings;
    });
    return cells;
  };

  const labels = [...detailLabels, ...groupLabels];
  const normalized = labels.map(norm);

  /** The first column whose heading is one of these, else the first that contains one. */
  const find = (...wanted: string[]): number => {
    for (const w of wanted) {
      const exact = normalized.indexOf(w);
      if (exact !== -1) return exact;
    }
    for (const w of wanted) {
      const partial = normalized.findIndex((l) => l.includes(w));
      if (partial !== -1) return partial;
    }
    return -1;
  };

  /**
   * The official Closing Date, never the estimate. Salesforce keeps an
   * Estimated Close Date to ballpark a closing, and the agent fills in the
   * real Closing Date nearer the day: only a closing with that date is
   * asked about (Jeff, 2026-12-04). So a heading with "estimated" in it is
   * never taken for the closing date, even if it is the only date there.
   */
  function officialClosing(): number {
    const official = (i: number) => !/\b(estimated|est|expected|projected)\b/.test(normalized[i]);
    for (const wanted of ["closing date", "close date"]) {
      const exact = normalized.findIndex((l, i) => l === wanted && official(i));
      if (exact !== -1) return exact;
    }
    return normalized.findIndex(
      (l, i) => (l.includes("closing date") || l.includes("close date")) && official(i)
    );
  }

  const col = {
    opportunityId: find("opportunity id"),
    opportunityName: find("opportunity name"),
    accountId: find("account id"),
    accountName: find("account name"),
    contactId: find("contact id"),
    firstName: find("first name"),
    phone: find("mobile", "phone"),
    closing: officialClosing(),
    leadSource: find("account lead source", "lead source", "account source"),
    personalNetwork: find("personal network"),
    alreadyAsked: find("asked about review", "asked user about review"),
    ownerId: find("opportunity owner id", "owner id"),
    // Named in full before any heading that merely has "owner" in it:
    // "Commission to Business Owner" is not who owns the deal.
    owner: find("opportunity owner", "account owner", "owner name", "owner full name", "owner"),
  };

  const missing: string[] = [];
  if (col.opportunityId === -1 && col.opportunityName === -1) missing.push("Opportunity Name (or Opportunity ID)");
  if (col.accountId === -1 && col.accountName === -1) missing.push("Account Name (or Account ID)");
  if (col.closing === -1) missing.push("Closing Date");
  if (col.leadSource === -1) missing.push("Lead Source");
  if (col.personalNetwork === -1) missing.push("Personal Network");
  if (col.alreadyAsked === -1) missing.push("Asked About Review");
  if (col.ownerId === -1 && col.owner === -1) missing.push("Opportunity Owner (or Account Owner)");
  if (missing.length > 0 || detailLabels.length === 0) {
    return {
      closings: [],
      missing: detailLabels.length === 0 ? ["the report's detail rows (run it with details)"] : missing,
      columns: labels,
    };
  }

  const closings: ReportClosing[] = [];
  // A report without groupings keeps its rows under "T!T"; a grouped one
  // spreads them over one entry per group. Either way, every entry's rows.
  // Innermost groups last, so if a row is listed under an outer group as
  // well, the reading with every heading over it is the one kept.
  const entries = Object.entries(factMap).sort(
    ([a], [b]) => a.split("_").length - b.split("_").length
  );
  for (const [factKey, entry] of entries) {
    const rows = asRecord(entry)?.rows;
    if (!Array.isArray(rows)) continue;
    const headings = groupCells(factKey);
    for (const row of rows) {
      const dataCells = asRecord(row)?.dataCells;
      if (!Array.isArray(dataCells)) continue;
      // Padded to the columns' count, so the group headings line up after them.
      const cells: (Cell | undefined)[] = [
        ...detailLabels.map((_, i) => dataCells[i] as Cell | undefined),
        ...headings,
      ];
      const at = (i: number): Cell | undefined => (i === -1 ? undefined : cells[i]);
      const closing = at(col.closing);
      const flag = (i: number): string | null => {
        const cell = at(i);
        if (!cell) return null;
        return typeof cell.value === "boolean" ? String(cell.value) : shown(cell);
      };

      closings.push({
        opportunity_id:
          idWith("006", at(col.opportunityId)?.value) ??
          idWith("006", shown(at(col.opportunityId))) ??
          idWith("006", at(col.opportunityName)?.value),
        account_id:
          idWith("001", at(col.accountId)?.value) ??
          idWith("001", shown(at(col.accountId))) ??
          idWith("001", at(col.accountName)?.value),
        contact_id: idWith("003", at(col.contactId)?.value) ?? idWith("003", shown(at(col.contactId))),
        client_name: shown(at(col.accountName)),
        client_first_name: shown(at(col.firstName)),
        client_phone: shown(at(col.phone)),
        // The value is the date itself ("2026-12-18"); the label is how the report shows it.
        closing_date: typeof closing?.value === "string" && closing.value ? closing.value : shown(closing),
        lead_source: shown(at(col.leadSource)),
        personal_network: flag(col.personalNetwork),
        already_asked: flag(col.alreadyAsked),
        owner_id:
          idWith("005", at(col.ownerId)?.value) ??
          idWith("005", shown(at(col.ownerId))) ??
          idWith("005", at(col.owner)?.value),
        owner_name: col.owner !== -1 && col.owner !== col.ownerId ? shown(at(col.owner)) : null,
      });
    }
  }

  return { closings, missing: [], columns: labels };
}
