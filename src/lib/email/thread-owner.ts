/**
 * Whether the lead behind an email thread already belongs to someone.
 *
 * Two independent signals say it does, and neither implies the other:
 *
 * - Salesforce naming a non-frontlines owner.
 * - The offboarding marker, which outlives ownership: when an agent leaves,
 *   their leads are moved onto the frontlines account, so the owner field
 *   alone reads as unowned from that day forward.
 *
 * Either one means the relationship is spoken for, and the lead is not ours
 * to hand to a new agent — an automatic handoff rewrites the Salesforce
 * owner, which is how one lead ends up with two agents believing it is
 * theirs. The only agent a reply may bring in is the owner themselves.
 */
export interface ThreadOwnership {
  salesforce_owner_id?: string | null;
  salesforce_owner_name?: string | null;
  is_master_agent_owned?: boolean | null;
  previous_agent_offboarded?: string | null;
}

/** The owner's name, or null when the lead is genuinely unowned. */
export function threadOwnerName(source: ThreadOwnership): string | null {
  if (source.previous_agent_offboarded) return source.previous_agent_offboarded;
  if (source.salesforce_owner_name && source.is_master_agent_owned === false) {
    return source.salesforce_owner_name;
  }
  return null;
}

/** As much of an agents row as matching an owner needs. */
export interface OwnerCandidate {
  id: string;
  name: string | null;
  email: string | null;
  salesforce_user_id?: string | null;
}

/**
 * The roster agent who owns the lead — the one teammate a reply may CC.
 *
 * Null when the lead is unowned, when the owner was offboarded (the lead sits
 * on the frontlines account and there is nobody to CC), and when Salesforce
 * names someone who is not on the roster handed in or has no email.
 */
export function findOwnerAgent<T extends OwnerCandidate>(
  source: ThreadOwnership,
  roster: T[]
): T | null {
  if (source.previous_agent_offboarded) return null;
  if (!source.salesforce_owner_name || source.is_master_agent_owned !== false) {
    return null;
  }

  const ownerId = source.salesforce_owner_id?.trim();
  const ownerName = source.salesforce_owner_name.trim().toLowerCase();
  const reachable = roster.filter((a) => a.email?.trim());

  return (
    (ownerId && reachable.find((a) => a.salesforce_user_id === ownerId)) ||
    reachable.find((a) => a.name?.trim().toLowerCase() === ownerName) ||
    null
  );
}
