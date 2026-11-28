import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { ENV } from '../config/env.js';
import { User, IUser } from '../models/User.js';
import { UserRole } from '../types/enums.js';

export interface AuthRequest extends Request {
  user?: IUser;
  userId?: string;
  userRoles?: UserRole[];
}

async function verifyUserToken(req: AuthRequest): Promise<{
  ok: boolean;
  status?: number;
  message?: string;
  user?: IUser;
}> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, message: 'Authentication required. No token provided.' };
  }

  const token = authHeader.split(' ')[1];
  const decoded = jwt.verify(token, ENV.JWT_SECRET) as { id: string; roles: UserRole[]; iat?: number };

  const user = await User.findById(decoded.id).select('-password');
  if (!user || !user.isActive) {
    return { ok: false, status: 401, message: 'User account is inactive or not found.' };
  }

  // Invalidate tokens issued prior to password change
  if (user.passwordChangedAt && decoded.iat) {
    const changedAtSec = Math.floor(user.passwordChangedAt.getTime() / 1000);
    if (decoded.iat < changedAtSec) {
      return {
        ok: false,
        status: 401,
        message: 'Session invalidated after password change. Please sign in again.',
      };
    }
  }

  return { ok: true, user };
}

/**
 * Standard strict authentication middleware:
 * Blocks unverified emails, unactivated accounts, and accounts with mustChangePassword=true
 * from accessing any protected dashboard or operational API.
 */
export const authenticate = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const result = await verifyUserToken(req);
    if (!result.ok || !result.user) {
      res.status(result.status || 401).json({ success: false, message: result.message });
      return;
    }

    const user = result.user;

    if (!user.emailVerified || !user.accountActivated) {
      res.status(403).json({
        success: false,
        code: 'EMAIL_VERIFICATION_REQUIRED',
        message: 'Email verification is required before accessing this resource.',
      });
      return;
    }

    if (user.mustChangePassword) {
      res.status(403).json({
        success: false,
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: 'Mandatory first-login password change is required before accessing the dashboard.',
      });
      return;
    }

    req.user = user;
    req.userId = user._id.toString();
    req.userRoles = user.roles;
    next();
  } catch {
    res.status(401).json({ success: false, message: 'Invalid or expired authentication token.' });
  }
};

/**
 * Onboarding-safe authentication middleware used ONLY for /auth/me, /auth/change-password,
 * and OTP verification endpoints so users in onboarding can complete verification/password change.
 */
export const authenticateAllowOnboarding = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const result = await verifyUserToken(req);
    if (!result.ok || !result.user) {
      res.status(result.status || 401).json({ success: false, message: result.message });
      return;
    }

    req.user = result.user;
    req.userId = result.user._id.toString();
    req.userRoles = result.user.roles;
    next();
  } catch {
    res.status(401).json({ success: false, message: 'Invalid or expired authentication token.' });
  }
};

export const authenticateOptional = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const result = await verifyUserToken(req);
    if (result.ok && result.user && result.user.emailVerified && !result.user.mustChangePassword) {
      req.user = result.user;
      req.userId = result.user._id.toString();
      req.userRoles = result.user.roles;
    }
  } catch {
    // Ignore invalid optional token and proceed as anonymous
  }
  next();
};
