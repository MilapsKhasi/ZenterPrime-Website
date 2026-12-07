export interface LicenseEmailPayload {
  toEmail: string;
  businessName: string;
  planName: string;
  billingDuration: 'monthly' | 'yearly' | 'lifetime';
  activationKey: string;
  expiresAt: string | null;
  paymentId: string;
}

export interface EmailDeliveryResult {
  sent: boolean;
  error?: string;
}

function cleanEnvValue(value: string | undefined): string {
  return (value || '').trim().replace(/^["']|["']$/g, '');
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatValidityLabel(billingDuration: string, expiresAt: string | null): string {
  if (billingDuration === 'lifetime' || !expiresAt) {
    return 'Lifetime (No Expiration)';
  }
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) {
    return expiresAt;
  }
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export async function sendLicenseIssuedEmail(
  payload: LicenseEmailPayload
): Promise<EmailDeliveryResult> {
  const apiKey = cleanEnvValue(process.env.RESEND_API_KEY);
  const fromEmail =
    cleanEnvValue(process.env.RESEND_FROM_EMAIL) || 'ZenterPrime <onboarding@resend.dev>';

  if (!apiKey) {
    return {
      sent: false,
      error: 'RESEND_API_KEY is not configured on the server.',
    };
  }

  const validityLabel = formatValidityLabel(payload.billingDuration, payload.expiresAt);
  const safeBusiness = escapeHtml(payload.businessName);
  const safePlan = escapeHtml(payload.planName);
  const safeKey = escapeHtml(payload.activationKey);
  const safeEmail = escapeHtml(payload.toEmail);
  const safePaymentId = escapeHtml(payload.paymentId);
  const safeValidity = escapeHtml(validityLabel);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; color: #0f172a; line-height: 1.6;">
      <div style="border: 1px solid #e2e8f0; border-radius: 10px; padding: 28px; background: #ffffff;">
        <h2 style="margin: 0 0 8px; color: #4338ca; font-size: 20px;">Your ZenterPrime License Key</h2>
        <p style="margin: 0 0 20px; font-size: 14px; color: #475569;">
          Thank you for purchasing ZenterPrime for <strong>${safeBusiness}</strong>. Your payment is verified and your account license is ready.
        </p>

        <div style="background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
          <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #4338ca; margin-bottom: 6px;">
            License Activation Key (Keep Secure)
          </div>
          <div style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 16px; font-weight: 700; color: #1e1b4b; word-break: break-all;">
            ${safeKey}
          </div>
        </div>

        <table style="width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 20px;">
          <tr>
            <td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">Plan</td>
            <td style="padding: 8px 0; font-weight: 600; text-align: right; border-bottom: 1px solid #f1f5f9;">${safePlan}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">Licensed Email</td>
            <td style="padding: 8px 0; font-weight: 600; text-align: right; border-bottom: 1px solid #f1f5f9;">${safeEmail}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">Validity</td>
            <td style="padding: 8px 0; font-weight: 600; text-align: right; border-bottom: 1px solid #f1f5f9;">${safeValidity}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #64748b;">Payment Reference</td>
            <td style="padding: 8px 0; font-family: monospace; text-align: right;">${safePaymentId}</td>
          </tr>
        </table>

        <p style="margin: 0; font-size: 12px; color: #64748b;">
          For security, ZenterPrime stores only a cryptographic hash of your activation key and cannot display the raw key again online. Please save this email safely.
        </p>
      </div>
    </div>
  `.trim();

  const text = [
    `Your ZenterPrime License Key`,
    ``,
    `Business: ${payload.businessName}`,
    `Plan: ${payload.planName}`,
    `Licensed Email: ${payload.toEmail}`,
    `Validity: ${validityLabel}`,
    `Payment Reference: ${payload.paymentId}`,
    ``,
    `License Activation Key: ${payload.activationKey}`,
    ``,
    `For security, ZenterPrime stores only a hash of your key and cannot show the raw key online again. Save this email safely.`,
  ].join('\n');

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [payload.toEmail],
        subject: `Your ZenterPrime ${payload.planName} License Key`,
        html,
        text,
      }),
    });

    if (!response.ok) {
      const errBody = await response.text();
      return {
        sent: false,
        error: `Resend API error (HTTP ${response.status}): ${errBody.slice(0, 200)}`,
      };
    }

    return { sent: true };
  } catch (err: unknown) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Failed to reach Resend email service.',
    };
  }
}
