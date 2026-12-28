/**
 * Looks up the roster agent who owns a lead, so a reply can bring them in.
 * Kept apart from thread-owner.ts, which the dashboard imports client-side.
 */

import { supabase } from "@/lib/supabase/client";
import { findOwnerAgent, threadOwnerName, type ThreadOwnership } from "./thread-owner";

export interface OwnerAgent {
  id: string;
  name: string;
  email: string;
  gender: "male" | "female" | null;
  salesforce_user_id: string | null;
}

/** The active agent who owns the lead and can be CC'd, or null. */
export async function loadOwnerAgent(source: ThreadOwnership): Promise<OwnerAgent | null> {
  if (!threadOwnerName(source)) return null;

  const { data: agents } = await supabase
    .from("agents")
    .select("id, name, email, gender, salesforce_user_id")
    .eq("is_active", true);

  return findOwnerAgent(source, (agents ?? []) as OwnerAgent[]);
}

/** Who owns the lead behind a draft, as the draft texts and prompt need it. */
export interface DraftOwner {
  name: string;
  /** The owner left; the lead sits on the frontlines account. */
  offboarded: boolean;
  /** The owner on the active roster, when there is one to CC. */
  agent: OwnerAgent | null;
}

export async function loadDraftOwner(source: ThreadOwnership): Promise<DraftOwner | null> {
  const name = threadOwnerName(source);
  if (!name) return null;
  return {
    name,
    offboarded: !!source.previous_agent_offboarded,
    agent: await loadOwnerAgent(source),
  };
}

/** Whether the owner is among a draft's CCs. */
export function ownerIsCcd(owner: DraftOwner, ccEmails: string[] | null | undefined): boolean {
  const email = owner.agent?.email.toLowerCase();
  return !!email && (ccEmails ?? []).some((cc) => cc.toLowerCase() === email);
}

/** Owner of the lead behind a thread, read from the thread row. */
export async function loadThreadOwner(threadId: string | null): Promise<DraftOwner | null> {
  if (!threadId) return null;
  const { data: thread } = await supabase
    .from("email_threads")
    .select("salesforce_owner_id, salesforce_owner_name, is_master_agent_owned, previous_agent_offboarded")
    .eq("id", threadId)
    .single();
  return thread ? loadDraftOwner(thread as ThreadOwnership) : null;
}
