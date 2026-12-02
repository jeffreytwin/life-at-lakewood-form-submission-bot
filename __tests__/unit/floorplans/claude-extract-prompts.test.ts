import { describe, it, expect } from "vitest";
import { readingPrompts } from "@/lib/floorplans/extractors/claude-extract";

// What Claude is told when it reads a page, pinned. A saved read is kept
// under a version, not under the words of the prompt (page-reads.ts), so a
// change to the words would otherwise go out without any page being read
// the new way. When this fails, decide which pages the change needs read
// again, then pin the new digest:
//  - a change made for one builder: raise that builder in
//    BUILDER_READ_VERSIONS (page-reads.ts), and only its pages are read
//    again, a few dollars;
//  - a change every builder's pages need: raise READ_VERSION, and every
//    page is read again on the next run, some $20–25 a sync;
//  - a change no saved read needs (it only helps pages read from now on):
//    raise neither;
//  - a change of model (PLAN_READ_MODEL, LIST_READ_MODEL): raise
//    neither, the model is part of the variant a read is kept under, so
//    its pages are read again once anyway (2026-10-08: plan pages from
//    Sonnet 5 to Haiku 5.5).
// 2026-10-13: a description is copied word for word, not reworded or
// shortened. Neither version raised: a page read from now on is read the
// new way, and one that reads the same keeps its read until it changes,
// so the queue does not get every description at once.
// 2026-10-14: without the heading above the prose. Neither version raised:
// a read kept with one has it taken off (diff.ts, withoutHeadline).
// 2026-12-02: a list entry says which builder its card names, for a
// community's own site that lists several builders' homes (ofThisBuilder).
// "Privada Homes" raised, whose list at Gracewater is such a page; no other
// builder's saved list needs it, a builder's own site names no builder per
// entry.
const PINNED = "77c2b8e72c4f7f4e93ae533255ee845e65637858450e7366fe8cb3b87a0b7471";

describe("what Claude is told when it reads a page (2026-10-07)", () => {
  it("is pinned, so a change to it is a choice of which pages to read again", () => {
    expect(
      readingPrompts(),
      "The reading prompt changed. Raise the builder it was made for in BUILDER_READ_VERSIONS, or READ_VERSION if every page needs reading again (page-reads.ts), then pin the new digest here."
    ).toBe(PINNED);
  });
});
