/** Allowlist de super-admins da plataforma (via env SUPER_ADMIN_EMAILS). */
export function parseSuperAdminEmails(raw?: string): string[] {
  return (raw ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

export function isSuperAdminEmail(
  email: string | undefined | null,
  raw?: string,
): boolean {
  if (!email) return false;
  return parseSuperAdminEmails(raw).includes(email.toLowerCase());
}
