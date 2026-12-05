/**
 * Host-agnostic storage port & user classification helpers for Fumi CMS Admin.
 */

export type StoragePortName =
  | "Content Store"
  | "Search Port"
  | "Comments Port"
  | "Comments Index"
  | "Subscribers Port"
  | "Extension Storage"
  | "Route Store"

export function isSubscriberRole(roles: ReadonlyArray<string> | undefined): boolean {
  if (!roles || roles.length === 0) return true
  return roles.every((role) => role === "subscriber")
}

export function storagePortLabel(
  roles: ReadonlyArray<string> | undefined
): "Subscribers Port" | "Content Store" {
  return isSubscriberRole(roles) ? "Subscribers Port" : "Content Store"
}

export function totalStoreRows(rows: Record<string, number> | undefined): number {
  if (!rows) return 0
  let sum = 0
  for (const v of Object.values(rows)) {
    if (typeof v === "number" && Number.isFinite(v)) {
      sum += v
    }
  }
  return sum
}
