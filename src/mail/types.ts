export type MailMessage = {
  /** What the email is for, e.g. "reset-password". Logged and written to the outbox. */
  kind: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  /** The email's main link (the reset URL, say). Logged by the console transport. */
  url?: string;
};

export interface Mailer {
  readonly transport: "console" | "ses";
  send(message: MailMessage): Promise<void>;
}
