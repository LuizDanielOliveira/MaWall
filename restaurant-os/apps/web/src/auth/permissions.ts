import type { AuthUser } from "../lib/api";
import { useAuth } from "./auth-context";

export function hasPermission(
  user: AuthUser | null,
  permission: string,
): boolean {
  if (!user) return false;
  return user.permissions.includes(permission);
}

export function hasAnyPermission(
  user: AuthUser | null,
  permissions: string[],
): boolean {
  if (!user) return false;
  if (permissions.length === 0) return true;
  return permissions.some((permission) => user.permissions.includes(permission));
}

export function hasAllPermissions(
  user: AuthUser | null,
  permissions: string[],
): boolean {
  if (!user) return false;
  return permissions.every((permission) => user.permissions.includes(permission));
}

export function usePermissions() {
  const { user } = useAuth();
  return {
    user,
    can: (permission: string) => hasPermission(user, permission),
    canAny: (permissions: string[]) => hasAnyPermission(user, permissions),
    canAll: (permissions: string[]) => hasAllPermissions(user, permissions),
  };
}
