import mongoose, { Schema, Document } from 'mongoose';

export type OtpPurpose = 'ACCOUNT_ACTIVATION' | 'LOGIN_VERIFICATION' | 'PASSWORD_RESET';

export interface IOtpVerification extends Document {
  userId: mongoose.Types.ObjectId;
  purpose: OtpPurpose;
  otpHash: string;
  expiresAt: Date;
  attempts: number;
  resendCount: number;
  lastSentAt: Date;
  verifiedAt?: Date;
  invalidated: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const OtpVerificationSchema = new Schema<IOtpVerification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    purpose: {
      type: String,
      enum: ['ACCOUNT_ACTIVATION', 'LOGIN_VERIFICATION', 'PASSWORD_RESET'],
      required: true,
      index: true,
    },
    otpHash: { type: String, required: true },
    expiresAt: { type: Date, required: true, index: true },
    attempts: { type: Number, default: 0 },
    resendCount: { type: Number, default: 0 },
    lastSentAt: { type: Date, required: true, default: Date.now },
    verifiedAt: { type: Date },
    invalidated: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

OtpVerificationSchema.index({ userId: 1, purpose: 1, invalidated: 1 });

export const OtpVerification = mongoose.model<IOtpVerification>('OtpVerification', OtpVerificationSchema);
