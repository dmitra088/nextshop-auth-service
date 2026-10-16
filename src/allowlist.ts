import type { ValidateUserInfoResult, ValidateUserInfoSource } from "better-auth";

// Invite-only sign-up. Better Auth calls user.validateUserInfo before it creates a user (any method), links an account,
// or signs a returning OAuth/SSO user in. NextShop gates two of those: every new account, and every returning Google
// sign-in (Google could hand back a different, uninvited email for the same account). Admin-created accounts skip it.

export const NOT_INVITED_CODE = "not_invited";
export const NOT_INVITED_MESSAGE = "NextShop is invite-only right now.";

export type GateSource = Pick<ValidateUserInfoSource, "action" | "method">;

/** CUSTOMER_EMAIL_ALLOWLIST → lower-cased, trimmed, de-duplicated emails. Empty segments are ignored. */
export function parseAllowlist(value: string | undefined): string[] {
  const emails = (value ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter((email) => email.length > 0);
  return [...new Set(emails)];
}

/** Whether the invite check applies to this identity at all. */
export function isGated(source: GateSource): boolean {
  if (source.method === "admin") return false;
  if (source.action === "create-user") return true;
  return source.action === "sign-in" && source.method === "oauth";
}

/**
 * The allowlist decision, as a pure function. Returns `undefined` to allow, or the rejection Better Auth surfaces to
 * the client (a 403 with `code: "not_invited"` for API calls; `?error=not_invited` on OAuth redirects).
 *
 * An empty allowlist allows everyone (local development only: auth-service refuses to start in production without one).
 */
export function inviteDecision(
  input: { email?: string | null; source: GateSource },
  allowlist: ReadonlySet<string>
): ValidateUserInfoResult | undefined {
  if (!isGated(input.source) || allowlist.size === 0) return undefined;
  const email = input.email?.trim().toLowerCase();
  if (email && allowlist.has(email)) return undefined;
  return { error: NOT_INVITED_CODE, errorDescription: NOT_INVITED_MESSAGE };
}

/** "priya@example.com" → "pr***@example.com", for logs. */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return "(none)";
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email.slice(0, Math.min(2, at))}***${email.slice(at)}`;
}
