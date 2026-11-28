import mongoose, { Schema, Document } from 'mongoose';

export type EmailDeliveryStatus = 'SENT' | 'FAILED' | 'PENDING_RETRY' | 'TEST_MODE';

export interface IEmailLog extends Document {
  recipientEmail: string;
  recipientUser?: mongoose.Types.ObjectId;
  subject: string;
  emailType: string;
  status: EmailDeliveryStatus;
  attempts: number;
  lastError?: string;
  htmlBody?: string;
  textBody?: string;
  payloadMeta?: Record<string, any>;
  sentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const EmailLogSchema = new Schema<IEmailLog>(
  {
    recipientEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    recipientUser: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    subject: { type: String, required: true },
    emailType: { type: String, required: true, index: true },
    status: {
      type: String,
      enum: ['SENT', 'FAILED', 'PENDING_RETRY', 'TEST_MODE'],
      default: 'PENDING_RETRY',
      index: true,
    },
    attempts: { type: Number, default: 1 },
    lastError: { type: String },
    htmlBody: { type: String },
    textBody: { type: String },
    payloadMeta: { type: Schema.Types.Mixed },
    sentAt: { type: Date },
  },
  { timestamps: true }
);

export const EmailLog = mongoose.model<IEmailLog>('EmailLog', EmailLogSchema);
