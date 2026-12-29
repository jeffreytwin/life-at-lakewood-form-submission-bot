import { describe, it, expect } from "vitest";
import { closeRateReportMarks } from "@/lib/war-room/store";

// Made-up agents and Salesforce user ids.
const agent = (id: string, salesforceUserId: string | null, onCloseRateReport: boolean | null = null) => ({ id, salesforceUserId, onCloseRateReport });

describe("who is on the close rate report", () => {
  it("marks the agents the report names as on it, and every other agent with a Salesforce id as off it", () => {
    const marks = closeRateReportMarks([agent("a", "005A"), agent("b", "005B"), agent("c", "005C")], ["005A", "005C", "005Z"]);
    // 005Z is nobody the hub has: nothing to mark.
    expect(marks).toEqual({ on: ["a", "c"], off: ["b"] });
  });

  it("leaves alone an agent with no Salesforce id, and anyone whose mark is already right", () => {
    const agents = [agent("bot", null), agent("a", "005A", true), agent("b", "005B", false), agent("c", "005C", true), agent("d", "005D", false)];
    // a stays on, b stays off; c has dropped off the report and d is back on it.
    expect(closeRateReportMarks(agents, ["005A", "005D"])).toEqual({ on: ["d"], off: ["c"] });
  });

  it("marks nobody on from a report that names nobody the hub has", () => {
    expect(closeRateReportMarks([agent("a", "005A", true)], ["005Z"])).toEqual({ on: [], off: ["a"] });
    expect(closeRateReportMarks([], ["005A"])).toEqual({ on: [], off: [] });
  });
});
