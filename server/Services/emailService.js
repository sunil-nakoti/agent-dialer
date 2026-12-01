// Services/emailService.js
// ─────────────────────────────────────────────────────────────────────────────
//  Nodemailer-based email service.
//  Configure via environment variables:
//    SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, FROM_EMAIL
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const nodemailer = require('nodemailer');

// Lazy transporter — created once on first send
let _transporter = null;

function getTransporter() {
    if (_transporter) return _transporter;

    _transporter = nodemailer.createTransport({
        host:   process.env.SMTP_HOST   || 'smtp.gmail.com',
        port:   parseInt(process.env.SMTP_PORT || '587', 10),
        secure: process.env.SMTP_SECURE === 'true', // true for 465
        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS,
        },
    });

    return _transporter;
}

const PLAN_LABELS = {
    starter:      'Starter',
    professional: 'Professional',
    enterprise:   'Enterprise',
};

// ─── sendWelcomeEmail ─────────────────────────────────────────────────────────

/**
 * Sends a branded HTML welcome email with login credentials.
 *
 * @param {object} opts
 * @param {string} opts.to           - Recipient email
 * @param {string} opts.name         - Recipient name
 * @param {string} opts.loginUrl     - Full URL to the login page
 * @param {string} opts.tempPassword - Temporary plain-text password
 * @param {string} opts.planTier     - starter | professional | enterprise
 */
async function sendWelcomeEmail({ to, name, loginUrl, tempPassword, planTier = 'starter' }) {
    const fromEmail  = process.env.FROM_EMAIL  || process.env.SMTP_USER;
    // [Hydrogen 4] Original: const appName    = process.env.APP_NAME    || 'CloudDialer';
    const appName    = process.env.APP_NAME    || 'NovaDial';
    const planLabel  = PLAN_LABELS[planTier] || planTier;
    const accentColor = planTier === 'enterprise' ? '#6C63FF'
                       : planTier === 'professional' ? '#00B894'
                       : '#0984E3';

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Welcome to ${appName}</title>
</head>
<body style="margin:0;padding:0;background:#0F0F1A;font-family:'Segoe UI',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0F0F1A;padding:40px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#1A1A2E;border-radius:16px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,0.5);">

        <!-- Header -->
        <tr><td style="background:linear-gradient(135deg,#1A1A2E 0%,${accentColor}33 100%);padding:40px 40px 30px;border-bottom:1px solid #ffffff15;">
          <table width="100%"><tr>
            <td><h1 style="margin:0;font-size:28px;color:#fff;font-weight:700;letter-spacing:-0.5px;">
              ⚡ ${appName}
            </h1></td>
            <td align="right"><span style="background:${accentColor};color:#fff;padding:4px 12px;border-radius:20px;font-size:12px;font-weight:600;">
              ${planLabel} Plan
            </span></td>
          </tr></table>
        </td></tr>

        <!-- Body -->
        <tr><td style="padding:40px;">
          <h2 style="margin:0 0 16px;color:#fff;font-size:22px;">Welcome aboard, ${name}! 🎉</h2>
          <p style="color:#a0aec0;line-height:1.7;margin:0 0 24px;">
            Your <strong style="color:${accentColor};">${planLabel}</strong> account has been activated.
            Use the credentials below to log in and start building your dialing campaigns.
          </p>

          <!-- Credentials box -->
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#0F0F1A;border:1px solid ${accentColor}40;border-radius:12px;margin-bottom:32px;">
            <tr><td style="padding:24px;">
              <p style="margin:0 0 12px;color:#718096;font-size:12px;text-transform:uppercase;letter-spacing:1px;">Your Login Credentials</p>
              <table width="100%">
                <tr>
                  <td style="color:#718096;padding:8px 0;font-size:14px;width:40%;">Email</td>
                  <td style="color:#fff;font-weight:600;font-size:14px;">${to}</td>
                </tr>
                <tr>
                  <td style="color:#718096;padding:8px 0;font-size:14px;">Temp Password</td>
                  <td style="color:${accentColor};font-weight:700;font-size:16px;font-family:monospace;">${tempPassword}</td>
                </tr>
              </table>
            </td></tr>
          </table>

          <!-- CTA button -->
          <table cellpadding="0" cellspacing="0" style="margin:0 auto 32px;">
            <tr><td align="center" style="border-radius:8px;background:${accentColor};">
              <a href="${loginUrl}" style="display:inline-block;padding:14px 40px;color:#fff;text-decoration:none;font-weight:700;font-size:15px;">
                Log In Now →
              </a>
            </td></tr>
          </table>

          <p style="color:#718096;font-size:13px;line-height:1.6;border-top:1px solid #ffffff10;padding-top:24px;margin:0;">
            🔒 Please change your password immediately after logging in.<br/>
            This is an automated email — do not reply.
          </p>
        </td></tr>

        <!-- Footer -->
        <tr><td style="background:#0F0F1A;padding:20px 40px;text-align:center;">
          <p style="margin:0;color:#4a5568;font-size:12px;">© ${new Date().getFullYear()} ${appName}. All rights reserved.</p>
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;

    await getTransporter().sendMail({
        from:    `"${appName}" <${fromEmail}>`,
        to,
        subject: `Welcome to ${appName} — Your ${planLabel} Account is Ready`,
        html,
    });

    console.log(`📧 [Email] Welcome email sent to ${to}`);
}

module.exports = { sendWelcomeEmail };
