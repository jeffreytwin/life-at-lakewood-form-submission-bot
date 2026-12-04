import type { BotCharacter } from "./types";
import { holidayGifs } from "./holidays";
import type { LeadEvent } from "@/lib/lead-events";

function pronoun(gender: "male" | "female" | null | undefined, form: "subject" | "object" | "possessive"): string {
  if (gender === "female") return form === "subject" ? "she" : form === "object" ? "her" : "her";
  if (gender === "male") return form === "subject" ? "he" : form === "object" ? "him" : "his";
  return form === "subject" ? "they" : form === "object" ? "them" : "their";
}

function getMessage(event: LeadEvent): string {
  const g = event.agentGender;
  switch (event.type) {
    case "accepted":
      return `Got 'em, Colonel. ${event.leadName} is with ${event.agentName ?? "an agent"}. That's one in the bag.`;
    case "failed":
      return `Colonel — they slipped past me. ${event.leadName} got away. We'll catch the next one.`;
    case "new":
      return "New form submission on the line, Colonel. Fresh contact in the area.";
    case "manual":
      return "Going in solo on this one, Colonel? Roger that — I'll cover your six.";
    case "routing":
      return `Reaching out to ${event.agentName ?? "an agent"} now, Colonel. Should be the right operator for this.`;
    case "followup":
      return `${event.agentName ?? "The agent"} hasn't checked in yet. I'll signal again, Colonel — sometimes you've gotta wait out the brush.`;
    case "reroute":
      // agentName is the agent the lead is moving TO; the one who let it go
      // is previousAgentName. Naming them the other way round had Big Boss
      // blaming the fresh hand for the last one's silence.
      return `${event.previousAgentName ?? "The last operator"} didn't bite, Colonel. Switching to ${event.agentName ?? "a fresh hand"}. Plenty of wildlife out here.`;
    case "owned_by_other":
      return `${event.agentName ?? "An agent"} already has eyes on this one, Colonel. I'll let ${pronoun(g, "object")} know we noticed.`;
    case "unavailable_owner":
      return event.agentName
        ? `Colonel — ${event.leadName} is ${event.agentName}'s contact, but ${pronoun(g, "subject")}'s off the roster. I held fire. How do you want to play it?`
        : `Colonel — ${event.leadName} is already claimed, but I can't raise the owner. I held fire. How do you want to play it?`;
    case "done":
      return "Mission's a wrap, Colonel. Good work.";
    case "text_me":
      return "Sending the file to your handheld, Colonel. Read it carefully.";
    case "bad_data":
      return `That one's a decoy, Colonel. ${event.leadName} flagged. Not every track's worth following.`;
    case "email_draft_new":
      return "New email, Colonel. The drafter has a reply ready — give it a once-over.";
    case "email_draft_approved":
      return "Roger. Putting it on the wire.";
    case "email_sent":
      return "Message away, Colonel. On to the next.";
    case "listings_alert":
      return "We've got a situation in the listings, Colonel. Get eyes on the Listings area when you can.";
    case "floorplan_campaign":
      return "One of the email campaign's floor plans changed, Colonel. Head to Floor Plans → Email campaign and bring the marketing up to date.";
    case "builder_error":
      return `We lost contact with ${event.builderName ?? "a builder connection"}, Colonel. Floor Plans → Builder Connections, when you can.`;
    case "community_sold_out":
      return `${event.communityName ?? "A neighborhood"} is sold out, Colonel. Community Alerts has the checklist, when you can.`;
    case "community_new_neighborhood":
      return `There's a new neighborhood out there, Colonel: ${event.communityName ?? "unknown"}. Community Alerts, when you can.`;
    case "community_announcement":
      return `Word is ${event.communityName ?? "a new neighborhood"} is on the way, Colonel. Community Alerts has it, when you can.`;
    case "community_sold_out_done":
      return `${event.communityName ?? "The neighborhood"}'s work is done, Colonel. Every item squared away. Good work.`;
    case "community_new_neighborhood_done":
      return `${event.communityName ?? "The new neighborhood"} is up and running, Colonel. Another one on the map. Good work.`;
    case "community_school_zones":
      return `${event.communityName ?? "A neighborhood"}'s school zones need a look, Colonel. Community Alerts → School Zones, when you can.`;
    case "community_schools_done":
      return `${event.communityName ?? "The neighborhood"}'s schools are squared away, Colonel. Good work.`;
    case "community_fee_check":
      return `${event.communityName ?? "The fee check"} is due, Colonel. Community Alerts → HOA/CDD Info, when you can.`;
    case "community_fee_check_done":
      return `${event.communityName ?? "The fee check"} is squared away, Colonel. Good work.`;
    case "floorplans_cleared":
      return "That's every floor plan squared away, Colonel. Mission complete.";
    case "war_room_task_done":
      return `"${event.leadName}" — objective complete, Colonel. One step closer.`;
    case "review_yes":
      return `${event.agentName ?? "An agent"} checked in, Colonel. 5 stars for ${event.leadName}. Review request is on its way.`;
    case "review_no":
      return `${event.agentName ?? "An agent"} checked in on ${event.leadName}, Colonel. No review this time. Good to know.`;
  }
}

export const bigboss: BotCharacter = {
  id: "bigboss",
  displayName: "Big Boss",
  welcomeMessages: [
    "Colonel. Snake here.",
    "Reading you, Colonel.",
    "On the line, Colonel.",
    "Snake here. What's the situation?",
    "Colonel — I'm in position.",
    "Standing by, Colonel.",
    "Colonel. Awaiting orders.",
    "Snake here. Eyes open.",
    "Reading you loud and clear, Colonel.",
    "Colonel — let's see what the day brings.",
  ],
  // Sharing the codec opening with the others — same MGS callsign sound works.
  welcomeSound: "/sounds/codec-opening2.mp3",
  gifs: {
    standing: "/Big Boss - Standing V3.gif",
    inBox: "/characters/bigboss/in-box.gif",
    getInBox: "/characters/bigboss/get-in-box.gif",
    gettingOutOfBox: "/characters/bigboss/getting-out-of-box.gif",
    celebrating: "/Big Boss - Celebration.gif",
    sneaking: "/Big Boss - Crawling.gif",
  },
  holidayGifs: {
    pilgrim: holidayGifs("bigboss", "pilgrim"),
    santa: holidayGifs("bigboss", "santa"),
    stpatrick: holidayGifs("bigboss", "stpatrick"),
    unclesam: holidayGifs("bigboss", "unclesam"),
  },
  // Tune size and celebration duration to taste once we see it in motion.
  gifSizeScale: 1.15,
  // Quiet-hours GIF reads small at the base scale; bumped further so it
  // has comparable visual weight to Ocelot's and Liquid's.
  sneakingSizeScale: 1.495,
  celebrationDurationMs: 11100,
  // Same nudge as Ocelot/Liquid so he lands in the same visual spot Snake
  // renders at in the routing toggle.
  avatarTransform: "translate(4px, 1px)",
  getMessage,
};
