const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  routing: "Routing",
  accepted: "Accepted",
  owned_by_other: "Already Owned",
  failed: "Failed",
  manual: "Manual",
  bad_data: "Bad Data",
  test: "Test",
};

export function formatStatus(status: string): string {
  return STATUS_LABELS[status] ?? status.replace(/_/g, " ");
}
