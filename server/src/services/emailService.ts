import nodemailer from 'nodemailer';
import { ENV } from '../config/env.js';
import { EmailLog, IEmailLog } from '../models/EmailLog.js';
import { SystemSetting } from '../models/SystemSetting.js';
import mongoose from 'mongoose';

export interface SmtpRuntimeConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
  testMode: boolean;
}

export async function getSmtpConfig(): Promise<SmtpRuntimeConfig> {
  let dbConfig: any = null;
  try {
    const setting = await SystemSetting.findOne({ key: 'SMTP_CONFIG' }).lean();
    if (setting?.value) dbConfig = setting.value;
  } catch {
    // Fallback to env if DB setting unavailable
  }

  const host = (dbConfig?.host || ENV.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(dbConfig?.port || ENV.SMTP_PORT || 587);
  const secure = port === 465 ? true : typeof dbConfig?.secure === 'boolean' ? dbConfig.secure : ENV.SMTP_SECURE;
  const user = (dbConfig?.user || ENV.SMTP_USER || '').trim();
  const rawPass = (dbConfig?.password || ENV.SMTP_PASSWORD || '').trim();
  const password = host.includes('gmail.com') ? rawPass.replace(/\s+/g, '') : rawPass;
  const from = (dbConfig?.from || ENV.EMAIL_FROM || user || 'noreply@ctuniversity.in').trim();
  const testMode =
    typeof dbConfig?.testMode === 'boolean'
      ? dbConfig.testMode
      : ENV.SMTP_TEST_MODE || !user || !password;

  return { host, port, secure, user, password, from, testMode };
}

function formatSafeSmtpError(err: any): string {
  const code = err?.code || '';
  const responseCode = err?.responseCode || '';
  const msg = String(err?.message || 'SMTP connection/delivery failed');
  if (code === 'EAUTH' || responseCode === 535 || msg.includes('535') || msg.includes('BadCredentials')) {
    return 'SMTP authentication failed (535 5.7.8 BadCredentials). Ensure SMTP_USER is valid and SMTP_PASSWORD is a 16-character Google App Password (with 2-Step Verification enabled), not your regular Gmail password.';
  }
  if (code === 'ECONNECTION' || code === 'ETIMEDOUT' || code === 'ESOCKET') {
    return `Unable to reach SMTP server (${code}). Check host/port and outbound network access.`;
  }
  return msg;
}

async function createVerifiedTransporter(cfg: SmtpRuntimeConfig) {
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: !cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.password,
    },
    tls: {
      minVersion: 'TLSv1.2',
    },
  });

  await transporter.verify();
  return transporter;
}

export async function testSmtpConnection(): Promise<{
  ok: boolean;
  testMode: boolean;
  host: string;
  port: number;
  secure: boolean;
  userMasked: string;
  hasPassword: boolean;
  message: string;
}> {
  const cfg = await getSmtpConfig();
  const [local, domain] = cfg.user.split('@');
  const userMasked = cfg.user
    ? `${(local || '').slice(0, 2)}***@${domain || '***'}`
    : '(not set)';

  if (cfg.testMode) {
    return {
      ok: true,
      testMode: true,
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      userMasked,
      hasPassword: Boolean(cfg.password),
      message: 'SMTP is currently running in local test mode (no external SMTP handshake performed).',
    };
  }

  try {
    await createVerifiedTransporter(cfg);
    return {
      ok: true,
      testMode: false,
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      userMasked,
      hasPassword: Boolean(cfg.password),
      message: `SMTP connection and authentication verified successfully (${cfg.host}:${cfg.port}, STARTTLS=${!cfg.secure}).`,
    };
  } catch (err: any) {
    return {
      ok: false,
      testMode: false,
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      userMasked,
      hasPassword: Boolean(cfg.password),
      message: formatSafeSmtpError(err),
    };
  }
}

function wrapUniversityTemplate(title: string, bodyHtml: string): string {
  return `
  <!DOCTYPE html>
  <html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f1f5f9;font-family:'Segoe UI',Arial,sans-serif;color:#1e293b;">
    <table width="100%" cellpadding="0" cellspacing="0" style="padding:28px 12px;">
      <tr>
        <td align="center">
          <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 4px 20px rgba(15,23,42,0.06);">
            <tr>
              <td style="background:linear-gradient(135deg,#1e3a8a,#2563eb);padding:24px 28px;color:#ffffff;">
                <p style="margin:0;font-size:11px;letter-spacing:1.4px;text-transform:uppercase;opacity:0.85;font-weight:700;">CT University • Ludhiana, Punjab</p>
                <h1 style="margin:6px 0 0;font-size:20px;font-weight:700;">CTU Proposal &amp; Competition Hub</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;">
                ${bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="background:#f8fafc;padding:18px 28px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
                <p style="margin:0;">This is an automated message from CT University Proposal &amp; Competition Management System.</p>
                <p style="margin:4px 0 0;">Please do not reply directly to this email.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>`;
}

async function deliverEmail(params: {
  to: string;
  recipientUser?: mongoose.Types.ObjectId;
  subject: string;
  emailType: string;
  html: string;
  text: string;
  payloadMeta?: Record<string, any>;
}): Promise<{ delivered: boolean; testMode: boolean; logId: string; error?: string }> {
  const cfg = await getSmtpConfig();

  const log = await EmailLog.create({
    recipientEmail: params.to.toLowerCase().trim(),
    recipientUser: params.recipientUser,
    subject: params.subject,
    emailType: params.emailType,
    status: cfg.testMode ? 'TEST_MODE' : 'PENDING_RETRY',
    attempts: 1,
    htmlBody: params.html,
    textBody: params.text,
    payloadMeta: params.payloadMeta,
  });

  if (cfg.testMode) {
    if (ENV.NODE_ENV !== 'production') {
      console.log(`📧 [SMTP TEST MODE] To: ${params.to} | Subject: ${params.subject}`);
    }
    log.status = 'TEST_MODE';
    log.sentAt = new Date();
    await log.save();
    return { delivered: true, testMode: true, logId: log._id.toString() };
  }

  try {
    const transporter = await createVerifiedTransporter(cfg);

    await transporter.sendMail({
      from: `"CT University Hub" <${cfg.from}>`,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });

    log.status = 'SENT';
    log.sentAt = new Date();
    log.lastError = undefined;
    await log.save();
    return { delivered: true, testMode: false, logId: log._id.toString() };
  } catch (err: any) {
    const safeError = formatSafeSmtpError(err);
    log.status = 'FAILED';
    log.lastError = safeError;
    await log.save();
    console.error(`❌ [SMTP ERROR] Type=${params.emailType} | Error=${safeError}`);
    return { delivered: false, testMode: false, logId: log._id.toString(), error: safeError };
  }
}

export async function retryEmailLog(logId: string): Promise<{ success: boolean; log: IEmailLog | null; message: string }> {
  const log = await EmailLog.findById(logId);
  if (!log) {
    return { success: false, log: null, message: 'Email log record not found.' };
  }
  const cfg = await getSmtpConfig();
  log.attempts += 1;

  if (cfg.testMode) {
    log.status = 'TEST_MODE';
    log.sentAt = new Date();
    log.lastError = undefined;
    await log.save();
    return { success: true, log, message: 'Email marked delivered in SMTP test mode.' };
  }

  try {
    const transporter = await createVerifiedTransporter(cfg);

    await transporter.sendMail({
      from: `"CT University Hub" <${cfg.from}>`,
      to: log.recipientEmail,
      subject: log.subject,
      text: log.textBody || log.subject,
      html: log.htmlBody || `<p>${log.subject}</p>`,
    });

    log.status = 'SENT';
    log.sentAt = new Date();
    log.lastError = undefined;
    await log.save();
    return { success: true, log, message: 'Email retried and delivered successfully.' };
  } catch (err: any) {
    const safeError = formatSafeSmtpError(err);
    log.status = 'FAILED';
    log.lastError = safeError;
    await log.save();
    return { success: false, log, message: `Retry failed: ${safeError}` };
  }
}

export async function sendVerificationOtpEmail(params: {
  to: string;
  userId: mongoose.Types.ObjectId;
  employeeName: string;
  otp: string;
  expiryMinutes?: number;
}) {
  const exp = params.expiryMinutes ?? 10;
  const subject = 'CT University – Email Verification';
  const html = wrapUniversityTemplate(
    subject,
    `
    <p style="margin:0 0 12px;font-size:15px;">Dear <strong>${params.employeeName}</strong>,</p>
    <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
      Please use the one-time verification code below to verify your official CT University email address and continue activating your account.
    </p>
    <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:18px;text-align:center;margin:20px 0;">
      <p style="margin:0 0 6px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:#1d4ed8;">Your 6-Digit Verification OTP</p>
      <p style="margin:0;font-size:32px;font-weight:800;letter-spacing:8px;color:#1e3a8a;font-family:monospace;">${params.otp}</p>
      <p style="margin:8px 0 0;font-size:12px;color:#475569;">Valid for <strong>${exp} minutes</strong></p>
    </div>
    <div style="background:#fef2f2;border-left:4px solid #dc2626;padding:12px 14px;border-radius:6px;margin-top:16px;">
      <p style="margin:0;font-size:12px;color:#991b1b;font-weight:600;">
        Security Warning: Never share this OTP with anyone—even university staff or IT support. If you did not request this verification, ignore this email.
      </p>
    </div>`
  );

  const text = `CT University - Email Verification\nDear ${params.employeeName},\nYour verification OTP is: ${params.otp}\nIt expires in ${exp} minutes.\nSecurity Warning: Do not share this OTP with anyone.`;

  return deliverEmail({
    to: params.to,
    recipientUser: params.userId,
    subject,
    emailType: 'EMAIL_VERIFICATION_OTP',
    html,
    text,
    payloadMeta: { purpose: 'OTP' },
  });
}

export async function sendAccountActivatedEmail(params: {
  to: string;
  userId: mongoose.Types.ObjectId;
  employeeName: string;
  employeeId?: string;
}) {
  const subject = 'CT University – Account Activated';
  const html = wrapUniversityTemplate(
    subject,
    `
    <p style="margin:0 0 12px;font-size:15px;">Dear <strong>${params.employeeName}</strong>,</p>
    <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
      Your CT University Proposal &amp; Competition Hub account${params.employeeId ? ` (<strong>${params.employeeId}</strong>)` : ''} has been verified and activated successfully.
    </p>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
      If this is your first login, you will be required to set a new strong personal password before accessing your dashboard.
    </p>
    <a href="${ENV.CLIENT_URL}/login" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:11px 22px;border-radius:10px;">
      Sign In to CTU Hub
    </a>`
  );

  const text = `CT University - Account Activated\nDear ${params.employeeName},\nYour account has been verified and activated. Sign in at ${ENV.CLIENT_URL}/login.`;

  return deliverEmail({
    to: params.to,
    recipientUser: params.userId,
    subject,
    emailType: 'ACCOUNT_ACTIVATION_CONFIRMATION',
    html,
    text,
  });
}

export async function sendProposalWorkflowEmail(params: {
  to: string;
  recipientUser?: mongoose.Types.ObjectId;
  recipientName?: string;
  proposalId: string;
  proposalCode: string;
  proposalTitle: string;
  currentStatus: string;
  actionRequired: string;
  remarks?: string;
  emailType: string;
}) {
  const subject = `CT University – Proposal ${params.proposalCode}: ${params.currentStatus}`;
  const portalUrl = `${ENV.CLIENT_URL}/competitions/${params.proposalId}`;
  const html = wrapUniversityTemplate(
    subject,
    `
    <p style="margin:0 0 12px;font-size:15px;">Dear <strong>${params.recipientName || 'University Authority'}</strong>,</p>
    <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
      A proposal status update requires your attention in the CT University Proposal Management System.
    </p>
    <table width="100%" cellpadding="8" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:10px;font-size:13px;background:#f8fafc;">
      <tr><td style="font-weight:700;color:#475569;width:140px;">Proposal ID</td><td style="color:#0f172a;font-weight:600;">${params.proposalCode}</td></tr>
      <tr><td style="font-weight:700;color:#475569;">Title</td><td style="color:#0f172a;font-weight:600;">${params.proposalTitle}</td></tr>
      <tr><td style="font-weight:700;color:#475569;">Current Status</td><td style="color:#1d4ed8;font-weight:700;">${params.currentStatus}</td></tr>
      <tr><td style="font-weight:700;color:#475569;">Action Required</td><td style="color:#0f172a;">${params.actionRequired}</td></tr>
      ${params.remarks ? `<tr><td style="font-weight:700;color:#475569;">Remarks</td><td style="color:#334155;">${params.remarks}</td></tr>` : ''}
    </table>
    <div style="margin-top:20px;">
      <a href="${portalUrl}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:700;font-size:13px;padding:11px 22px;border-radius:10px;">
        Open Proposal in CTU Hub
      </a>
    </div>`
  );

  const text = `${subject}\nProposal: ${params.proposalTitle} (${params.proposalCode})\nStatus: ${params.currentStatus}\nAction Required: ${params.actionRequired}${params.remarks ? `\nRemarks: ${params.remarks}` : ''}\nLink: ${portalUrl}`;

  return deliverEmail({
    to: params.to,
    recipientUser: params.recipientUser,
    subject,
    emailType: params.emailType,
    html,
    text,
    payloadMeta: { proposalId: params.proposalId, proposalCode: params.proposalCode, status: params.currentStatus },
  });
}
