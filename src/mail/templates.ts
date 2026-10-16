import type { MailMessage } from "./types.js";

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const firstName = (name: string | null | undefined) => (name ?? "").trim().split(/\s+/)[0] ?? "";

export const RESET_PASSWORD_SUBJECT = "Reset your NextShop password";

/**
 * The password-reset email. Copy follows the design's forgot-password screen: the link expires in one hour
 * (Better Auth's resetPasswordTokenExpiresIn is 3600 s).
 */
export function resetPasswordEmail({ to, name, url }: { to: string; name?: string | null; url: string }): MailMessage {
  const first = firstName(name);
  const greeting = first ? `Hi ${first},` : "Hi,";

  const text = [
    greeting,
    "",
    "We got a request to reset the password for your NextShop account. Use this link to choose a new password:",
    "",
    url,
    "",
    "The link expires in one hour. If you didn't ask for a reset, you can ignore this email; your password stays the same.",
    "",
    "NextShop",
  ].join("\n");

  // Inline styles only: mail clients strip <style> blocks. Colours are the design's light-theme ink, muted and canvas.
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(RESET_PASSWORD_SUBJECT)}</title>
  </head>
  <body style="margin:0;padding:24px 16px;background:#fafaf9;color:#171717;font-family:Geist,system-ui,-apple-system,'Segoe UI',sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #f2f1f0;border-radius:8px">
      <tr>
        <td style="padding:32px 28px">
          <p style="margin:0 0 24px;font-size:18px;font-weight:600;letter-spacing:-0.01em">NextShop</p>
          <h1 style="margin:0 0 12px;font-size:22px;font-weight:600;letter-spacing:-0.02em">Reset your password</h1>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.6">${escapeHtml(greeting)}</p>
          <p style="margin:0 0 24px;font-size:15px;line-height:1.6">We got a request to reset the password for your NextShop account. Use the button below to choose a new password.</p>
          <p style="margin:0 0 24px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#171717;color:#ffffff;text-decoration:none;font-size:15px;font-weight:500;padding:12px 20px;border-radius:6px">Choose a new password</a></p>
          <p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#5c5c58">The link expires in one hour. If you didn't ask for a reset, you can ignore this email; your password stays the same.</p>
          <p style="margin:0;font-size:13px;line-height:1.6;color:#5c5c58;word-break:break-all">If the button doesn't work, paste this link into your browser:<br>${escapeHtml(url)}</p>
        </td>
      </tr>
    </table>
  </body>
</html>
`;

  return { kind: "reset-password", to, subject: RESET_PASSWORD_SUBJECT, text, html, url };
}
