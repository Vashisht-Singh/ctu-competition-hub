import mongoose, { Schema, Document } from 'mongoose';

export interface IRateLimitBucket extends Document {
  key: string;
  count: number;
  expiresAt: Date;
}

const RateLimitBucketSchema = new Schema<IRateLimitBucket>({
  key: { type: String, required: true, unique: true, index: true },
  count: { type: Number, required: true, default: 1 },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
});

export const RateLimitBucket = mongoose.model<IRateLimitBucket>('RateLimitBucket', RateLimitBucketSchema);
