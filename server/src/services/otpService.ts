import crypto from 'crypto';
import mongoose from 'mongoose';
import { ENV } from '../config/env.js';
import { OtpVerification, OtpPurpose } from '../models/OtpVerification.js';
import { sendVerificationOtpEmail } from './emailService.js';

const OTP_EXPIRY_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;
const RESEND_COOLDOWN_SECONDS = 60;

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***@***';
  if (local.length <= 2) return `${local[0] || '*'}***@${domain}`;
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(5, local.length - 2))}@${domain}`;
}

export function hashOtp(otp: string, userId: string): string {
  return crypto
    .createHmac('sha256', ENV.JWT_SECRET)
    .update(`${userId}:${otp.trim()}`)
    .digest('hex');
}

export function generateSecureSixDigitOtp(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export async function issueEmailOtp(params: {
  userId: mongoose.Types.ObjectId;
  email: string;
  employeeName: string;
  purpose: OtpPurpose;
  enforceCooldown?: boolean;
}): Promise<{
  success: boolean;
  delivered: boolean;
  message: string;
  maskedEmail: string;
  cooldownRemainingSeconds?: number;
  devOtp?: string;
}> {
  const latest = await OtpVerification.findOne({
    userId: params.userId,
    purpose: params.purpose,
    invalidated: false,
  }).sort({ createdAt: -1 });

  if (params.enforceCooldown && latest && latest.lastSentAt) {
    const elapsedSec = Math.floor((Date.now() - latest.lastSentAt.getTime()) / 1000);
    if (elapsedSec < RESEND_COOLDOWN_SECONDS) {
      return {
        success: false,
        delivered: false,
        message: 'Please wait before requesting another OTP.',
        maskedEmail: maskEmail(params.email),
        cooldownRemainingSeconds: RESEND_COOLDOWN_SECONDS - elapsedSec,
      };
    }
  }

  // Invalidate any previous active OTPs for this user & purpose
  await OtpVerification.updateMany(
    { userId: params.userId, purpose: params.purpose, invalidated: false },
    { $set: { invalidated: true } }
  );

  const otp = generateSecureSixDigitOtp();
  const otpHash = hashOtp(otp, params.userId.toString());
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000);

  await OtpVerification.create({
    userId: params.userId,
    purpose: params.purpose,
    otpHash,
    expiresAt,
    attempts: 0,
    resendCount: latest ? latest.resendCount + 1 : 0,
    lastSentAt: new Date(),
    invalidated: false,
  });

  const emailRes = await sendVerificationOtpEmail({
    to: params.email,
    userId: params.userId,
    employeeName: params.employeeName,
    otp,
    expiryMinutes: OTP_EXPIRY_MINUTES,
  });

  // Never expose OTP in production responses
  const isDevTest = ENV.NODE_ENV !== 'production' && emailRes.testMode;
  if (isDevTest) {
    console.log(`🔐 [DEV OTP] ${params.email} (${params.purpose}): ${otp}`);
  }

  return {
    success: true,
    delivered: emailRes.delivered,
    message: emailRes.delivered
      ? `Verification OTP sent to ${maskEmail(params.email)}.`
      : `OTP generated, but email delivery failed (${emailRes.error || 'SMTP error'}).`,
    maskedEmail: maskEmail(params.email),
    ...(isDevTest ? { devOtp: otp } : {}),
  };
}

export async function verifyEmailOtp(params: {
  userId: mongoose.Types.ObjectId;
  purpose: OtpPurpose;
  otp: string;
}): Promise<{ success: boolean; message: string }> {
  const record = await OtpVerification.findOne({
    userId: params.userId,
    purpose: params.purpose,
    invalidated: false,
  }).sort({ createdAt: -1 });

  if (!record || record.verifiedAt) {
    return { success: false, message: 'Invalid OTP.' };
  }

  if (record.expiresAt.getTime() < Date.now()) {
    record.invalidated = true;
    await record.save();
    return { success: false, message: 'OTP expired.' };
  }

  if (record.attempts >= MAX_OTP_ATTEMPTS) {
    record.invalidated = true;
    await record.save();
    return { success: false, message: 'Too many attempts.' };
  }

  const expectedHash = hashOtp(params.otp, params.userId.toString());
  const isMatch = crypto.timingSafeEqual(
    Buffer.from(expectedHash, 'hex'),
    Buffer.from(record.otpHash, 'hex')
  );

  if (!isMatch) {
    record.attempts += 1;
    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      record.invalidated = true;
      await record.save();
      return { success: false, message: 'Too many attempts.' };
    }
    await record.save();
    return { success: false, message: 'Invalid OTP.' };
  }

  // Mark verified & invalidate so it cannot be reused
  record.verifiedAt = new Date();
  record.invalidated = true;
  await record.save();

  return { success: true, message: 'Email verification successful.' };
}
