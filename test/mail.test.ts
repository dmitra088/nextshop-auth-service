import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createConsoleMailer, createMailer, createSesMailer, resetPasswordEmail } from "../src/mail/index.js";
import { testEnv } from "./helpers.js";

const RESET_URL = "http://localhost:3000/api/auth/reset-password/tok_123?callbackURL=%2Freset-password";

describe("console mailer", () => {
  const dirs: string[] = [];
  const tempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "nextshop-mail-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("logs a clear line with the link", async () => {
    const info = vi.fn();
    const mailer = createConsoleMailer({ from: "NextShop <no-reply@nextshop.local>", logger: { info } });
    await mailer.send(resetPasswordEmail({ to: "priya@example.com", name: "Priya Nair", url: RESET_URL }));

    expect(mailer.transport).toBe("console");
    expect(info).toHaveBeenCalledOnce();
    const [fields, message] = info.mock.calls[0] as [{ mail: Record<string, string> }, string];
    expect(message).toBe(`[mail] "Reset your NextShop password" for priya@example.com → ${RESET_URL}`);
    expect(fields.mail).toMatchObject({ kind: "reset-password", to: "priya@example.com", url: RESET_URL });
  });

  it("appends one JSON line per email to the outbox, creating its folder", async () => {
    const outboxFile = join(tempDir(), "nested", ".mail", "outbox.jsonl");
    const mailer = createConsoleMailer({ from: "NextShop <no-reply@nextshop.local>", logger: { info: vi.fn() }, outboxFile });

    await mailer.send(resetPasswordEmail({ to: "priya@example.com", name: "Priya", url: RESET_URL }));
    await mailer.send(resetPasswordEmail({ to: "sam@example.org", name: null, url: `${RESET_URL}2` }));

    const lines = readFileSync(outboxFile, "utf8").trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]!) as Record<string, string>;
    expect(first).toMatchObject({
      from: "NextShop <no-reply@nextshop.local>",
      kind: "reset-password",
      to: "priya@example.com",
      subject: "Reset your NextShop password",
      url: RESET_URL,
    });
    expect(new Date(first.at!).toString()).not.toBe("Invalid Date");
    expect(first.text).toContain(RESET_URL);
    expect((JSON.parse(lines[1]!) as Record<string, string>).to).toBe("sam@example.org");
  });

  it("has written the outbox line before send() even returns", () => {
    const outboxFile = join(tempDir(), "outbox.jsonl");
    const mailer = createConsoleMailer({ from: "x <x@x.test>", logger: { info: vi.fn() }, outboxFile });
    void mailer.send(resetPasswordEmail({ to: "priya@example.com", url: RESET_URL }));
    expect(readFileSync(outboxFile, "utf8")).toContain(RESET_URL);
  });

  it("is what createMailer returns for MAIL_TRANSPORT=console", () => {
    expect(createMailer(testEnv(), { info: vi.fn() }).transport).toBe("console");
  });
});

describe("SES mailer", () => {
  it("sends a text + HTML message from MAIL_FROM", async () => {
    const send = vi.fn().mockResolvedValue({ MessageId: "m-1" });
    const info = vi.fn();
    const mailer = createSesMailer({
      region: "ap-south-1",
      from: "NextShop <shop@example.com>",
      logger: { info },
      client: { send },
    });
    await mailer.send(resetPasswordEmail({ to: "priya@example.com", name: "Priya", url: RESET_URL }));

    const command = send.mock.calls[0]?.[0] as { input: Record<string, unknown> };
    expect(command.input).toMatchObject({
      FromEmailAddress: "NextShop <shop@example.com>",
      Destination: { ToAddresses: ["priya@example.com"] },
      Content: {
        Simple: {
          Subject: { Data: "Reset your NextShop password", Charset: "UTF-8" },
          Body: { Text: { Charset: "UTF-8" }, Html: { Charset: "UTF-8" } },
        },
      },
    });
    expect(JSON.stringify(info.mock.calls[0])).not.toContain("priya@example.com");
  });

  it("propagates SES failures to the caller", async () => {
    const mailer = createSesMailer({
      region: "ap-south-1",
      from: "NextShop <shop@example.com>",
      logger: { info: vi.fn() },
      client: { send: vi.fn().mockRejectedValue(new Error("MessageRejected")) },
    });
    await expect(mailer.send(resetPasswordEmail({ to: "a@b.co", url: RESET_URL }))).rejects.toThrow("MessageRejected");
  });

  it("is what createMailer returns for MAIL_TRANSPORT=ses", () => {
    const env = testEnv({ MAIL_TRANSPORT: "ses", AWS_REGION: "ap-south-1", MAIL_FROM: "NextShop <shop@example.com>" });
    expect(createMailer(env, { info: vi.fn() }).transport).toBe("ses");
  });
});

describe("reset password email", () => {
  it("uses the design's copy: subject, one-hour expiry, first name", () => {
    const mail = resetPasswordEmail({ to: "priya@example.com", name: "Priya Nair", url: RESET_URL });
    expect(mail.subject).toBe("Reset your NextShop password");
    expect(mail.text).toMatch(/^Hi Priya,/);
    expect(mail.text).toContain("expires in one hour");
    expect(mail.html).toContain("expires in one hour");
    expect(mail.url).toBe(RESET_URL);
  });

  it("escapes the user's name and the URL in the HTML", () => {
    const mail = resetPasswordEmail({
      to: "x@example.com",
      name: '<img src=x onerror="alert(1)">',
      url: 'https://example.com/?a=1&b="2"',
    });
    expect(mail.html).not.toContain("<img");
    expect(mail.html).toContain("&lt;img");
    expect(mail.html).toContain('href="https://example.com/?a=1&amp;b=&quot;2&quot;"');
  });

  it("falls back to a plain greeting without a name", () => {
    expect(resetPasswordEmail({ to: "x@example.com", name: "  ", url: RESET_URL }).text).toMatch(/^Hi,\n/);
  });
});
