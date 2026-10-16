import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import type { Logger } from "@dmitra088/nextshop-service-kit";
import { maskEmail } from "../allowlist.js";
import type { MailMessage, Mailer } from "./types.js";

export type SesMailerOptions = {
  region: string;
  /** A sender identity verified in SES, e.g. "NextShop <shop@example.com>". */
  from: string;
  logger: Pick<Logger, "info">;
  /** Injected in tests. */
  client?: Pick<SESv2Client, "send">;
};

/**
 * Production transport: Amazon SES v2. Credentials come from the AWS SDK's default chain, which on EC2 is the instance
 * role (the container reaches IMDSv2, so the instance needs an IMDS hop limit of at least 2).
 */
export function createSesMailer({ region, from, logger, client }: SesMailerOptions): Mailer {
  const ses = client ?? new SESv2Client({ region });

  return {
    transport: "ses",
    async send(message: MailMessage) {
      const result = await ses.send(
        new SendEmailCommand({
          FromEmailAddress: from,
          Destination: { ToAddresses: [message.to] },
          Content: {
            Simple: {
              Subject: { Data: message.subject, Charset: "UTF-8" },
              Body: {
                Text: { Data: message.text, Charset: "UTF-8" },
                Html: { Data: message.html, Charset: "UTF-8" },
              },
            },
          },
        })
      );
      logger.info(
        { mail: { kind: message.kind, to: maskEmail(message.to), messageId: result.MessageId } },
        "email sent through SES"
      );
    },
  };
}
