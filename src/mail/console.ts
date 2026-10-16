import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Logger } from "@dmitra088/nextshop-service-kit";
import type { MailMessage, Mailer } from "./types.js";

export type ConsoleMailerOptions = {
  from: string;
  logger: Pick<Logger, "info">;
  /** Dev only. Each email is appended to this file as one JSON line (relative paths resolve against the cwd). */
  outboxFile?: string;
};

/**
 * Local development transport: nothing leaves the machine. Each email becomes one log line with its link, and
 * optionally one JSON line in the outbox file, which the e2e tests read reset links from.
 *
 * `send` does its work synchronously before returning, so the outbox line exists by the time the HTTP response that
 * triggered the email goes out, even though callers don't await it.
 */
export function createConsoleMailer({ from, logger, outboxFile }: ConsoleMailerOptions): Mailer & { outbox?: string } {
  const outbox = outboxFile ? resolve(outboxFile) : undefined;
  if (outbox) mkdirSync(dirname(outbox), { recursive: true });

  return {
    transport: "console",
    outbox,
    send(message: MailMessage): Promise<void> {
      try {
        const link = message.url ? ` → ${message.url}` : "";
        logger.info(
          { mail: { kind: message.kind, to: message.to, subject: message.subject, url: message.url } },
          `[mail] "${message.subject}" for ${message.to}${link}`
        );
        if (outbox) {
          const line = { at: new Date().toISOString(), from, ...message };
          appendFileSync(outbox, `${JSON.stringify(line)}\n`, "utf8");
        }
        return Promise.resolve();
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
}
