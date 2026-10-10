/**
 * Empty public configuration has the same first-party default as omission.
 *
 * The leading `value ?` is not a shortcut: the build inlines the configured
 * value, and an empty one (the release profile) lets the minifier fold the
 * whole call to `"/api"` instead of shipping `"".replace(...) || "/api"`.
 */
export function publicApiRoot(value: string | undefined): string {
  return value ? value.trim().replace(/\/+$/, "") || "/api" : "/api";
}
