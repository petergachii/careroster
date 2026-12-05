import { PLATFORM_RANK, type PlatformRole } from "@/lib/platform-roles";

export function atLeastRole(role: PlatformRole, min: PlatformRole) {
  return PLATFORM_RANK[role] >= PLATFORM_RANK[min];
}
