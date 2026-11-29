import { Router, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { School } from '../models/School.js';
import { ENV } from '../config/env.js';
import { authenticateAllowOnboarding, AuthRequest } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { UserRole } from '../types/enums.js';
import { logAudit } from '../services/auditService.js';
import { issueEmailOtp, maskEmail, verifyEmailOtp } from '../services/otpService.js';
import { sendAccountActivatedEmail } from '../services/emailService.js';

const router = Router();

const authRateLimiter = createRateLimiter({
  name: 'auth-login',
  windowMs: 15 * 60 * 1000,
  maxRequests: 25,
  message: 'Too many authentication attempts. Please try again in 15 minutes.',
});

const otpRateLimiter = createRateLimiter({
  name: 'auth-otp',
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
  message: 'Too many OTP requests. Please wait before trying again.',
});

const generateTokens = (user: any) => {
  const token = jwt.sign(
    { id: user._id, roles: user.roles, email: user.email },
    ENV.JWT_SECRET,
    { expiresIn: '7d' }
  );
  const refreshToken = jwt.sign(
    { id: user._id },
    ENV.JWT_REFRESH_SECRET,
    { expiresIn: '30d' }
  );
  return { token, refreshToken };
};

function sanitizeUserResponse(user: any) {
  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    roles: user.roles,
    school: user.school,
    departmentId: user.departmentId,
    department: user.department,
    programme: user.programme,
    semester: user.semester,
    registrationNumber: user.registrationNumber,
    employeeId: user.employeeId,
    designation: user.designation,
    avatarUrl: user.avatarUrl,
    emailVerified: Boolean(user.emailVerified),
    mustChangePassword: Boolean(user.mustChangePassword),
    accountActivated: Boolean(user.accountActivated),
    isExternal: Boolean(user.isExternal),
    externalUniversity: user.externalUniversity,
    externalCity: user.externalCity,
    externalState: user.externalState,
    isActive: Boolean(user.isActive),
  };
}

function validatePasswordStrength(password: string): string | null {
  if (!password || password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  if (!/[A-Z]/.test(password)) {
    return 'Password must include at least one uppercase letter.';
  }
  if (!/[a-z]/.test(password)) {
    return 'Password must include at least one lowercase letter.';
  }
  if (!/[0-9]/.test(password)) {
    return 'Password must include at least one number.';
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return 'Password must include at least one special character.';
  }
  return null;
}

// POST /api/auth/login - Supports Employee ID or Official Email + Password
router.post('/login', authRateLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId, email, identifier, password } = req.body;
    const rawIdentifier = (identifier || employeeId || email || '').toString().trim();

    if (!rawIdentifier || !password) {
      res.status(400).json({ success: false, message: 'Employee ID / Email and password are required.' });
      return;
    }

    const query = rawIdentifier.includes('@')
      ? { email: rawIdentifier.toLowerCase() }
      : { employeeId: rawIdentifier };

    const user = await User.findOne(query).populate('school').populate('departmentId');

    if (!user) {
      res.status(401).json({ success: false, message: 'Invalid credentials.' });
      return;
    }

    // Brute-force lockout check
    if (user.lockUntil && user.lockUntil.getTime() > Date.now()) {
      res.status(423).json({
        success: false,
        message: 'Account temporarily locked due to multiple failed login attempts. Please try again later.',
      });
      return;
    }

    if (!user.isActive) {
      res.status(403).json({
        success: false,
        message: 'This account has been deactivated. Please contact the Technical System Administrator.',
      });
      return;
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
      if (user.failedLoginAttempts >= 5) {
        user.lockUntil = new Date(Date.now() + 15 * 60 * 1000);
      }
      await user.save();
      res.status(401).json({ success: false, message: 'Invalid credentials.' });
      return;
    }

    // Reset brute-force counters on valid password
    if (user.failedLoginAttempts > 0 || user.lockUntil) {
      user.failedLoginAttempts = 0;
      user.lockUntil = undefined;
      await user.save();
    }

    // Step 2: Email verification check
    if (!user.emailVerified || !user.accountActivated) {
      const otpResult = await issueEmailOtp({
        userId: user._id,
        email: user.email,
        employeeName: user.name,
        purpose: 'ACCOUNT_ACTIVATION',
        enforceCooldown: false,
      });

      const onboardingTokens = generateTokens(user);
      res.status(200).json({
        success: true,
        requiresEmailVerification: true,
        requiresPasswordChange: Boolean(user.mustChangePassword),
        maskedEmail: otpResult.maskedEmail,
        message: 'Email verification required. An OTP has been sent to your registered university email.',
        data: {
          user: sanitizeUserResponse(user),
          ...onboardingTokens,
          ...(otpResult.devOtp ? { devOtp: otpResult.devOtp } : {}),
        },
      });
      return;
    }

    // Step 3: Mandatory first-login password change check
    if (user.mustChangePassword) {
      const onboardingTokens = generateTokens(user);
      res.status(200).json({
        success: true,
        requiresEmailVerification: false,
        requiresPasswordChange: true,
        message: 'Mandatory first-login password change required before accessing the dashboard.',
        data: {
          user: sanitizeUserResponse(user),
          ...onboardingTokens,
        },
      });
      return;
    }

    const tokens = generateTokens(user);

    await logAudit({
      user: user._id,
      userName: user.name,
      role: user.roles[0],
      action: 'USER_LOGIN',
      resourceType: 'AUTH',
      resourceId: user._id.toString(),
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    res.json({
      success: true,
      requiresEmailVerification: false,
      requiresPasswordChange: false,
      data: {
        user: sanitizeUserResponse(user),
        ...tokens,
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/register - Public employee/general registration is DISABLED (Module 1.1)
router.post('/register', async (_req: Request, res: Response): Promise<void> => {
  res.status(403).json({
    success: false,
    message:
      'Open public registration is disabled. University employees must activate via Employee ID, and external All-India participants must use /api/auth/external-participant/register.',
  });
});

// POST /api/auth/external-participant/register - Controlled External / All-India Inter-University Participant Registration with Email OTP
router.post('/external-participant/register', otpRateLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, email, password, universityName, city, state, programme, registrationNumber, phone } = req.body;

    if (!name || !email || !password || !universityName) {
      res.status(400).json({
        success: false,
        message: 'Full name, email, password, and university/college name are required.',
      });
      return;
    }

    const emailNormalized = email.toString().toLowerCase().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalized)) {
      res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
      return;
    }

    const strengthError = validatePasswordStrength(password);
    if (strengthError) {
      res.status(400).json({ success: false, message: strengthError });
      return;
    }

    const existing = await User.findOne({ email: emailNormalized });
    if (existing) {
      res.status(409).json({
        success: false,
        message: 'An account with this email already exists. Please sign in or reset your password.',
      });
      return;
    }

    // Strictly force STUDENT participant role + isExternal=true (cannot gain employee/approver privileges)
    const user = new User({
      name: name.toString().trim(),
      email: emailNormalized,
      password,
      roles: [UserRole.STUDENT],
      programme: programme?.toString().trim(),
      registrationNumber: registrationNumber?.toString().trim(),
      phone: phone?.toString().trim(),
      isExternal: true,
      externalUniversity: universityName.toString().trim(),
      externalCity: city?.toString().trim(),
      externalState: state?.toString().trim(),
      emailVerified: false,
      mustChangePassword: false,
      accountActivated: false,
      isActive: true,
    });
    await user.save();

    const otpResult = await issueEmailOtp({
      userId: user._id,
      email: user.email,
      employeeName: user.name,
      purpose: 'ACCOUNT_ACTIVATION',
      enforceCooldown: false,
    });

    if (!otpResult.delivered) {
      res.status(502).json({
        success: false,
        message: otpResult.message,
      });
      return;
    }

    await logAudit({
      user: user._id,
      userName: user.name,
      role: UserRole.STUDENT,
      action: 'EXTERNAL_PARTICIPANT_REGISTERED',
      resourceType: 'USER',
      resourceId: user._id.toString(),
      remarks: `External participant from ${user.externalUniversity}`,
      ipAddress: req.ip,
    });

    const tokens = generateTokens(user);
    res.status(201).json({
      success: true,
      message: otpResult.message,
      data: {
        maskedEmail: otpResult.maskedEmail,
        user: sanitizeUserResponse(user),
        ...tokens,
        ...(otpResult.devOtp ? { devOtp: otpResult.devOtp } : {}),
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/internal-student/register - Internal CT University Student Registration with Email OTP
router.post('/internal-student/register', otpRateLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, email, password, schoolId, department, programme, semester, registrationNumber, phone } = req.body;

    if (!name || !email || !password || !schoolId || !registrationNumber) {
      res.status(400).json({
        success: false,
        message: 'Full name, email, password, school, and registration number are required.',
      });
      return;
    }

    const emailNormalized = email.toString().toLowerCase().trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalized)) {
      res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
      return;
    }

    const strengthError = validatePasswordStrength(password);
    if (strengthError) {
      res.status(400).json({ success: false, message: strengthError });
      return;
    }

    const school = await School.findById(schoolId);
    if (!school) {
      res.status(400).json({ success: false, message: 'Invalid CTU school selected.' });
      return;
    }

    const existing = await User.findOne({ email: emailNormalized });
    if (existing) {
      res.status(409).json({
        success: false,
        message: 'An account with this email already exists. Please sign in or reset your password.',
      });
      return;
    }

    const user = new User({
      name: name.toString().trim(),
      email: emailNormalized,
      password,
      roles: [UserRole.STUDENT],
      school: school._id,
      department: department?.toString().trim(),
      programme: programme?.toString().trim(),
      semester: semester ? Number(semester) : 1,
      registrationNumber: registrationNumber.toString().trim(),
      phone: phone?.toString().trim(),
      isExternal: false,
      emailVerified: false,
      mustChangePassword: false,
      accountActivated: false,
      isActive: true,
    });
    await user.save();

    const otpResult = await issueEmailOtp({
      userId: user._id,
      email: user.email,
      employeeName: user.name,
      purpose: 'ACCOUNT_ACTIVATION',
      enforceCooldown: false,
    });

    if (!otpResult.delivered) {
      res.status(502).json({
        success: false,
        message: otpResult.message,
      });
      return;
    }

    await logAudit({
      user: user._id,
      userName: user.name,
      role: UserRole.STUDENT,
      action: 'INTERNAL_STUDENT_REGISTERED',
      resourceType: 'USER',
      resourceId: user._id.toString(),
      remarks: `CTU internal student (${user.registrationNumber})`,
      ipAddress: req.ip,
    });

    const tokens = generateTokens(user);
    res.status(201).json({
      success: true,
      message: otpResult.message,
      data: {
        maskedEmail: otpResult.maskedEmail,
        user: sanitizeUserResponse(user),
        ...tokens,
        ...(otpResult.devOtp ? { devOtp: otpResult.devOtp } : {}),
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/activate/verify-credentials - Step 1 of employee activation
router.post('/activate/verify-credentials', otpRateLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId, temporaryPassword } = req.body;
    if (!employeeId || !temporaryPassword) {
      res.status(400).json({ success: false, message: 'Employee ID and temporary password are required.' });
      return;
    }

    // Generic error message so we never leak whether an arbitrary Employee ID exists
    const user = await User.findOne({ employeeId: employeeId.toString().trim() });
    if (!user) {
      res.status(401).json({ success: false, message: 'Invalid Employee ID or temporary password.' });
      return;
    }

    if (!user.isActive) {
      res.status(403).json({ success: false, message: 'Account is deactivated. Contact the Technical System Administrator.' });
      return;
    }

    if (user.accountActivated && user.emailVerified && !user.mustChangePassword) {
      res.status(409).json({
        success: false,
        message: 'This account is already activated. Please sign in directly.',
      });
      return;
    }

    const isMatch = await user.comparePassword(temporaryPassword);
    if (!isMatch) {
      res.status(401).json({ success: false, message: 'Invalid Employee ID or temporary password.' });
      return;
    }

    const otpResult = await issueEmailOtp({
      userId: user._id,
      email: user.email,
      employeeName: user.name,
      purpose: 'ACCOUNT_ACTIVATION',
      enforceCooldown: false,
    });

    if (!otpResult.delivered) {
      res.status(502).json({
        success: false,
        message: otpResult.message,
      });
      return;
    }

    const tokens = generateTokens(user);

    res.json({
      success: true,
      message: otpResult.message,
      data: {
        maskedEmail: otpResult.maskedEmail,
        user: sanitizeUserResponse(user),
        ...tokens,
        ...(otpResult.devOtp ? { devOtp: otpResult.devOtp } : {}),
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/activate/resend-otp - Resend OTP with 60s cooldown
router.post(
  '/activate/resend-otp',
  otpRateLimiter,
  authenticateAllowOnboarding,
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const user = req.user!;
      if (user.emailVerified && user.accountActivated) {
        res.status(400).json({ success: false, message: 'Email is already verified.' });
        return;
      }

      const otpResult = await issueEmailOtp({
        userId: user._id,
        email: user.email,
        employeeName: user.name,
        purpose: 'ACCOUNT_ACTIVATION',
        enforceCooldown: true,
      });

      if (!otpResult.success) {
        res.status(429).json({
          success: false,
          message: otpResult.message,
          cooldownRemainingSeconds: otpResult.cooldownRemainingSeconds,
        });
        return;
      }

      res.json({
        success: true,
        message: otpResult.message,
        data: {
          maskedEmail: otpResult.maskedEmail,
          ...(otpResult.devOtp ? { devOtp: otpResult.devOtp } : {}),
        },
      });
    } catch (error: any) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

// POST /api/auth/activate/verify-otp - Verify 6-digit OTP & activate account
router.post(
  '/activate/verify-otp',
  otpRateLimiter,
  authenticateAllowOnboarding,
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const { otp } = req.body;
      if (!otp || typeof otp !== 'string') {
        res.status(400).json({ success: false, message: 'Please provide the 6-digit OTP.' });
        return;
      }

      const user = await User.findById(req.user!._id);
      if (!user) {
        res.status(404).json({ success: false, message: 'User not found.' });
        return;
      }

      const verification = await verifyEmailOtp({
        userId: user._id,
        purpose: 'ACCOUNT_ACTIVATION',
        otp: otp.trim(),
      });

      if (!verification.success) {
        res.status(400).json({ success: false, message: verification.message });
        return;
      }

      user.emailVerified = true;
      user.accountActivated = true;
      await user.save();

      await sendAccountActivatedEmail({
        to: user.email,
        userId: user._id,
        employeeName: user.name,
        employeeId: user.employeeId,
      });

      await logAudit({
        user: user._id,
        userName: user.name,
        role: user.roles[0],
        action: 'EMAIL_VERIFIED_AND_ACTIVATED',
        resourceType: 'USER',
        resourceId: user._id.toString(),
        remarks: `Verified email ${maskEmail(user.email)}`,
        ipAddress: req.ip,
      });

      const tokens = generateTokens(user);
      res.json({
        success: true,
        message: 'Email verification successful.',
        requiresPasswordChange: Boolean(user.mustChangePassword),
        data: {
          user: sanitizeUserResponse(user),
          ...tokens,
        },
      });
    } catch (error: any) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

// POST /api/auth/change-password - Mandatory first-login or voluntary password change
router.post(
  '/change-password',
  authRateLimiter,
  authenticateAllowOnboarding,
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const { currentPassword, newPassword, confirmPassword } = req.body;
      if (!currentPassword || !newPassword || !confirmPassword) {
        res.status(400).json({
          success: false,
          message: 'Current password, new password, and confirmation are required.',
        });
        return;
      }

      if (newPassword !== confirmPassword) {
        res.status(400).json({ success: false, message: 'New password and confirmation do not match.' });
        return;
      }

      const strengthError = validatePasswordStrength(newPassword);
      if (strengthError) {
        res.status(400).json({ success: false, message: strengthError });
        return;
      }

      const user = await User.findById(req.user!._id).populate('school').populate('departmentId');
      if (!user) {
        res.status(404).json({ success: false, message: 'User not found.' });
        return;
      }

      if (!user.emailVerified || !user.accountActivated) {
        res.status(403).json({
          success: false,
          message: 'Please complete email verification before changing your password.',
        });
        return;
      }

      const isCurrentValid = await user.comparePassword(currentPassword);
      if (!isCurrentValid) {
        res.status(401).json({ success: false, message: 'Current temporary password is incorrect.' });
        return;
      }

      const isSameAsOld = await user.comparePassword(newPassword);
      if (isSameAsOld) {
        res.status(400).json({
          success: false,
          message: 'New password must be different from your current temporary password.',
        });
        return;
      }

      user.password = newPassword;
      user.mustChangePassword = false;
      user.passwordChangedAt = new Date();
      await user.save();

      await logAudit({
        user: user._id,
        userName: user.name,
        role: user.roles[0],
        action: 'PASSWORD_CHANGED',
        resourceType: 'USER',
        resourceId: user._id.toString(),
        remarks: 'User completed password update and invalidated prior tokens',
        ipAddress: req.ip,
      });

      // Issue fresh token whose iat >= passwordChangedAt
      const freshTokens = generateTokens(user);
      res.json({
        success: true,
        message: 'Password updated successfully.',
        data: {
          user: sanitizeUserResponse(user),
          ...freshTokens,
        },
      });
    } catch (error: any) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

// POST /api/auth/forgot-password/request - Request OTP for password reset
router.post('/forgot-password/request', otpRateLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { employeeId, email, identifier } = req.body;
    const raw = (identifier || employeeId || email || '').toString().trim();
    if (!raw) {
      res.status(400).json({ success: false, message: 'Employee ID or Official Email is required.' });
      return;
    }

    const query = raw.includes('@') ? { email: raw.toLowerCase() } : { employeeId: raw };
    const user = await User.findOne(query);

    // Do not reveal existence of arbitrary IDs/emails publicly
    if (!user || !user.isActive) {
      res.json({
        success: true,
        message: 'If a matching active university account exists, a password reset OTP has been sent to its registered email.',
      });
      return;
    }

    const otpResult = await issueEmailOtp({
      userId: user._id,
      email: user.email,
      employeeName: user.name,
      purpose: 'PASSWORD_RESET',
      enforceCooldown: true,
    });

    if (!otpResult.success) {
      res.status(429).json({ success: false, message: otpResult.message });
      return;
    }

    res.json({
      success: true,
      message: 'If a matching active university account exists, a password reset OTP has been sent to its registered email.',
      data: {
        maskedEmail: otpResult.maskedEmail,
        ...(otpResult.devOtp ? { devOtp: otpResult.devOtp } : {}),
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/forgot-password/reset - Verify OTP and reset password
router.post('/forgot-password/reset', otpRateLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const { identifier, employeeId, email, otp, newPassword, confirmPassword } = req.body;
    const raw = (identifier || employeeId || email || '').toString().trim();

    if (!raw || !otp || !newPassword || !confirmPassword) {
      res.status(400).json({ success: false, message: 'All fields are required.' });
      return;
    }

    if (newPassword !== confirmPassword) {
      res.status(400).json({ success: false, message: 'Passwords do not match.' });
      return;
    }

    const strengthError = validatePasswordStrength(newPassword);
    if (strengthError) {
      res.status(400).json({ success: false, message: strengthError });
      return;
    }

    const query = raw.includes('@') ? { email: raw.toLowerCase() } : { employeeId: raw };
    const user = await User.findOne(query);
    if (!user || !user.isActive) {
      res.status(400).json({ success: false, message: 'Invalid OTP.' });
      return;
    }

    const verification = await verifyEmailOtp({
      userId: user._id,
      purpose: 'PASSWORD_RESET',
      otp: otp.toString().trim(),
    });

    if (!verification.success) {
      res.status(400).json({ success: false, message: verification.message });
      return;
    }

    user.password = newPassword;
    user.mustChangePassword = false;
    user.emailVerified = true;
    user.accountActivated = true;
    user.passwordChangedAt = new Date();
    await user.save();

    await logAudit({
      user: user._id,
      userName: user.name,
      role: user.roles[0],
      action: 'PASSWORD_RESET_COMPLETED',
      resourceType: 'USER',
      resourceId: user._id.toString(),
      ipAddress: req.ip,
    });

    res.json({ success: true, message: 'Password reset successful. You may now sign in with your new password.' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/demo-switch - Switch role cleanly in development/demo environments
router.post('/demo-switch', async (req: Request, res: Response): Promise<void> => {
  try {
    const { role } = req.body;
    if (!role || !Object.values(UserRole).includes(role)) {
      res.status(400).json({ success: false, message: 'Invalid role specified.' });
      return;
    }

    let user = await User.findOne({
      'roles.0': role,
      isActive: true,
      emailVerified: { $ne: false },
      mustChangePassword: { $ne: true },
    })
      .populate('school')
      .populate('departmentId');

    if (!user) {
      user = await User.findOne({
        roles: role,
        isActive: true,
        emailVerified: { $ne: false },
        mustChangePassword: { $ne: true },
      })
        .populate('school')
        .populate('departmentId');
    }
    if (!user) {
      res.status(404).json({ success: false, message: `No active user found for role ${role}.` });
      return;
    }

    const tokens = generateTokens(user);
    res.json({
      success: true,
      data: {
        user: sanitizeUserResponse(user),
        ...tokens,
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/auth/me
router.get('/me', authenticateAllowOnboarding, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const user = await User.findById(req.user!._id)
      .select('-password')
      .populate('school')
      .populate('departmentId');
    res.json({ success: true, data: user ? sanitizeUserResponse(user) : null });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
