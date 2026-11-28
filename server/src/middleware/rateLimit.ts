import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { RateLimitBucket } from '../models/RateLimitBucket.js';

interface MemoryBucket {
  count: number;
  resetAt: number;
}

const memoryStores = new Map<string, Map<string, MemoryBucket>>();

/**
 * MongoDB TTL-backed rate limiter (persists across serverless cold starts & multi-instance deployments),
 * with automatic in-memory fallback if MongoDB is temporarily unavailable.
 */
export function createRateLimiter(options: {
  name: string;
  windowMs: number;
  maxRequests: number;
  message?: string;
}) {
  if (!memoryStores.has(options.name)) {
    memoryStores.set(options.name, new Map());
  }
  const memoryMap = memoryStores.get(options.name)!;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (process.env.NODE_ENV === 'test' && req.headers['x-test-bypass-ratelimit'] === 'true') {
      next();
      return;
    }

    const identity = (req.body?.identifier || req.body?.employeeId || req.body?.email || '').toString().toLowerCase().trim();
    const bucketKey = `${options.name}:${req.ip || 'unknown'}:${identity}`;
    const now = Date.now();

    if (mongoose.connection.readyState === 1) {
      try {
        const existing = await RateLimitBucket.findOne({ key: bucketKey });
        if (!existing || existing.expiresAt.getTime() <= now) {
          await RateLimitBucket.findOneAndUpdate(
            { key: bucketKey },
            { $set: { count: 1, expiresAt: new Date(now + options.windowMs) } },
            { upsert: true, new: true }
          );
          next();
          return;
        }

        if (existing.count >= options.maxRequests) {
          res.status(429).json({
            success: false,
            message: options.message || 'Too many requests. Please wait and try again later.',
          });
          return;
        }

        await RateLimitBucket.updateOne({ _id: existing._id }, { $inc: { count: 1 } });
        next();
        return;
      } catch {
        // Fall through to in-memory limiter if transient DB error occurs
      }
    }

    const mem = memoryMap.get(bucketKey);
    if (!mem || mem.resetAt <= now) {
      memoryMap.set(bucketKey, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (mem.count >= options.maxRequests) {
      res.status(429).json({
        success: false,
        message: options.message || 'Too many requests. Please wait and try again later.',
      });
      return;
    }

    mem.count += 1;
    next();
  };
}
