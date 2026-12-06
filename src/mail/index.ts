import type { Logger } from "@dmitra088/nextshop-service-kit";
import type { Env } from "../config/env.js";
import { createConsoleMailer } from "./console.js";
import { createSesMailer } from "./ses.js";
import type { Mailer } from "./types.js";

export type { MailMessage, Mailer } from "./types.js";
export { createConsoleMailer } from "./console.js";
export { createSesMailer } from "./ses.js";
export { resetPasswordEmail } from "./templates.js";

/** The transport MAIL_TRANSPORT asks for: `console` locally and on the Oracle VM, `ses` on the AWS host. */
export function createMailer(
  env: Pick<Env, "MAIL_TRANSPORT" | "MAIL_FROM" | "MAIL_OUTBOX_FILE" | "AWS_REGION">,
  logger: Pick<Logger, "info">
): Mailer {
  if (env.MAIL_TRANSPORT === "ses") {
    // The env schema already requires AWS_REGION for SES; this guards direct callers.
    if (!env.AWS_REGION) throw new Error("AWS_REGION is required when MAIL_TRANSPORT=ses");
    return createSesMailer({ region: env.AWS_REGION, from: env.MAIL_FROM, logger });
  }
  return createConsoleMailer({ from: env.MAIL_FROM, logger, outboxFile: env.MAIL_OUTBOX_FILE });
}
