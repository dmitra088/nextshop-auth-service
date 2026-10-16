import { describe, expect, it } from "vitest";
import { adminPasswordProblem, parseCreateAdminArgs } from "../src/scripts/create-admin-args.js";

describe("parseCreateAdminArgs", () => {
  it("parses email (lower-cased), name and --password-stdin", () => {
    expect(parseCreateAdminArgs(["--email", " Admin@NextShop.test ", "--name", "Admin User"])).toEqual({
      kind: "ok",
      args: { email: "admin@nextshop.test", name: "Admin User", passwordStdin: false },
    });
    expect(parseCreateAdminArgs(["--email=admin@nextshop.test", "--name=Admin", "--password-stdin"])).toEqual({
      kind: "ok",
      args: { email: "admin@nextshop.test", name: "Admin", passwordStdin: true },
    });
  });

  it("refuses a --password flag with an explanation", () => {
    for (const argv of [
      ["--email", "a@b.co", "--name", "A", "--password", "hunter2hunter2"],
      ["--email", "a@b.co", "--name", "A", "--password=hunter2hunter2"],
    ]) {
      const parsed = parseCreateAdminArgs(argv);
      expect(parsed.kind).toBe("error");
      expect(parsed.kind === "error" && parsed.message).toMatch(/no --password flag/);
    }
  });

  it("requires a valid email and a name", () => {
    expect(parseCreateAdminArgs(["--name", "A"])).toEqual({ kind: "error", message: "--email is required." });
    expect(parseCreateAdminArgs(["--email", "a@b.co"])).toEqual({ kind: "error", message: "--name is required." });
    expect(parseCreateAdminArgs(["--email", "a@b.co", "--name", "   "])).toEqual({
      kind: "error",
      message: "--name is required.",
    });
    expect(parseCreateAdminArgs(["--email", "not-an-email", "--name", "A"]).kind).toBe("error");
  });

  it("rejects unknown options and positionals", () => {
    expect(parseCreateAdminArgs(["--email", "a@b.co", "--name", "A", "--role", "user"]).kind).toBe("error");
    expect(parseCreateAdminArgs(["a@b.co"]).kind).toBe("error");
  });

  it("recognises --help", () => {
    expect(parseCreateAdminArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseCreateAdminArgs(["-h"])).toEqual({ kind: "help" });
  });
});

describe("adminPasswordProblem", () => {
  it("accepts 12 to 128 characters", () => {
    expect(adminPasswordProblem("LongAdminPassw0rd")).toBeNull();
    expect(adminPasswordProblem("x".repeat(12))).toBeNull();
    expect(adminPasswordProblem("x".repeat(128))).toBeNull();
  });

  it("explains what's wrong otherwise", () => {
    expect(adminPasswordProblem("short")).toBe("Use at least 12 characters (that one has 5).");
    expect(adminPasswordProblem("x".repeat(129))).toBe("Use at most 128 characters.");
    expect(adminPasswordProblem(" ".repeat(20))).toBe("The password can't be empty or only spaces.");
    expect(adminPasswordProblem("")).toBe("The password can't be empty or only spaces.");
  });

  it("counts characters, not UTF-16 code units", () => {
    expect(adminPasswordProblem("🔑".repeat(11))).toMatch(/at least 12/);
    expect(adminPasswordProblem("🔑".repeat(12))).toBeNull();
  });
});
