// Sends the sign-in code email through Resend's HTTP API.

export type SendCodeEmail = (to: string, code: string) => Promise<void>;

export class MailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MailError';
  }
}

export function resendMailer(apiKey: string | undefined, from: string | undefined): SendCodeEmail {
  return async (to, code) => {
    if (!apiKey || !from) throw new MailError('email sending is not configured');
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [to],
        subject: `${code} is your Codex sign-in code`,
        text: `Your Codex sign-in code is ${code}\n\nIt expires in 10 minutes. If you didn't try to sign in, you can ignore this email.`,
        html: codeHtml(code),
      }),
    });
    if (!res.ok) throw new MailError(`Resend responded ${res.status}`);
  };
}

function codeHtml(code: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f5f5f4;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:40px 16px">
<table role="presentation" width="440" cellpadding="0" cellspacing="0" style="max-width:440px;background:#ffffff;border-radius:14px;border:1px solid #e7e5e4">
<tr><td style="padding:32px 32px 8px;font-size:20px;font-weight:700;color:#0a0a0a">Codex</td></tr>
<tr><td style="padding:8px 32px 0;font-size:15px;color:#44403c">Use this code to sign in:</td></tr>
<tr><td style="padding:16px 32px"><div style="font-size:34px;letter-spacing:10px;font-weight:700;color:#0a0a0a;font-family:SFMono-Regular,Menlo,Consolas,monospace">${code}</div></td></tr>
<tr><td style="padding:0 32px 32px;font-size:13px;color:#78716c;line-height:1.5">It expires in 10 minutes. If you didn't try to sign in, you can ignore this email.</td></tr>
</table></td></tr></table></body></html>`;
}
