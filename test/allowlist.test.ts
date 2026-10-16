import { describe, expect, it } from "vitest";
import { inviteDecision, isGated, maskEmail, parseAllowlist, type GateSource } from "../src/allowlist.js";

const ALLOW = new Set(["priya@example.com", "sam@example.org"]);
const EMPTY = new Set<string>();
const NOT_INVITED = { error: "not_invited", errorDescription: "NextShop is invite-only right now." };

const decide = (email: string | null | undefined, source: GateSource, allowlist: ReadonlySet<string> = ALLOW) =>
  inviteDecision({ email, source }, allowlist);

describe("inviteDecision", () => {
  it("lets an invited email sign up with a password or with Google", () => {
    expect(decide("priya@example.com", { action: "create-user", method: "email-password" })).toBeUndefined();
    expect(decide("sam@example.org", { action: "create-user", method: "oauth" })).toBeUndefined();
  });

  it("matches case-insensitively and ignores surrounding spaces", () => {
    expect(decide("  Priya@Example.COM ", { action: "create-user", method: "email-password" })).toBeUndefined();
  });

  it("refuses an uninvited sign-up, whatever the method", () => {
    for (const method of ["email-password", "oauth", "magic-link", "email-otp", "anonymous"] as const) {
      expect(decide("stranger@example.com", { action: "create-user", method })).toEqual(NOT_INVITED);
    }
  });

  it("re-checks returning Google sign-ins", () => {
    expect(decide("stranger@example.com", { action: "sign-in", method: "oauth" })).toEqual(NOT_INVITED);
    expect(decide("priya@example.com", { action: "sign-in", method: "oauth" })).toBeUndefined();
  });

  it("does not gate other actions (returning email sign-ins aren't re-validated by Better Auth anyway)", () => {
    expect(decide("stranger@example.com", { action: "sign-in", method: "email-password" })).toBeUndefined();
    expect(decide("stranger@example.com", { action: "link-account", method: "oauth" })).toBeUndefined();
  });

  it("never gates accounts the admin seeding script creates", () => {
    expect(decide("admin@nextshop.test", { action: "create-user", method: "admin" })).toBeUndefined();
    expect(decide(undefined, { action: "create-user", method: "admin" })).toBeUndefined();
  });

  it("refuses a gated identity that has no email", () => {
    expect(decide(undefined, { action: "create-user", method: "oauth" })).toEqual(NOT_INVITED);
    expect(decide(null, { action: "sign-in", method: "oauth" })).toEqual(NOT_INVITED);
    expect(decide("", { action: "create-user", method: "email-password" })).toEqual(NOT_INVITED);
  });

  it("allows everyone when the allowlist is empty", () => {
    expect(decide("stranger@example.com", { action: "create-user", method: "email-password" }, EMPTY)).toBeUndefined();
    expect(decide("stranger@example.com", { action: "sign-in", method: "oauth" }, EMPTY)).toBeUndefined();
  });

  it("returns a fresh rejection each time", () => {
    const first = decide("a@example.com", { action: "create-user", method: "oauth" });
    const second = decide("b@example.com", { action: "create-user", method: "oauth" });
    expect(first).not.toBe(second);
  });
});

describe("isGated", () => {
  it("covers exactly new accounts and OAuth sign-ins", () => {
    expect(isGated({ action: "create-user", method: "email-password" })).toBe(true);
    expect(isGated({ action: "sign-in", method: "oauth" })).toBe(true);
    expect(isGated({ action: "sign-in", method: "sso-oidc" })).toBe(false);
    expect(isGated({ action: "link-account", method: "oauth" })).toBe(false);
    expect(isGated({ action: "create-user", method: "admin" })).toBe(false);
  });
});

describe("parseAllowlist", () => {
  it("splits on commas, trims, lower-cases and de-duplicates", () => {
    expect(parseAllowlist(" Priya@Example.com, sam@example.org,,priya@example.com ,")).toEqual([
      "priya@example.com",
      "sam@example.org",
    ]);
  });

  it("treats empty and missing values as an empty list", () => {
    expect(parseAllowlist("")).toEqual([]);
    expect(parseAllowlist("  , ")).toEqual([]);
    expect(parseAllowlist(undefined)).toEqual([]);
  });
});

describe("maskEmail", () => {
  it("keeps just enough to recognise an address in logs", () => {
    expect(maskEmail("priya@example.com")).toBe("pr***@example.com");
    expect(maskEmail("p@example.com")).toBe("p***@example.com");
    expect(maskEmail(undefined)).toBe("(none)");
    expect(maskEmail("not-an-email")).toBe("***");
  });
});
