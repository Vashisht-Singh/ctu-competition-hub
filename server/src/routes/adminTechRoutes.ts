import { Router, Response } from 'express';
import multer from 'multer';
import * as XLSX from 'xlsx';
import crypto from 'crypto';
import { authenticate, AuthRequest } from '../middleware/auth.js';
import { requireTechAdmin } from '../middleware/rbac.js';
import { User } from '../models/User.js';
import { Department } from '../models/Department.js';
import { School } from '../models/School.js';
import { SystemSetting } from '../models/SystemSetting.js';
import { EmailLog } from '../models/EmailLog.js';
import { UserRole } from '../types/enums.js';
import { logAudit } from '../services/auditService.js';
import { getSmtpConfig, retryEmailLog, testSmtpConnection } from '../services/emailService.js';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowedExt = /\.(csv|xlsx|xls)$/i;
    if (!allowedExt.test(file.originalname)) {
      cb(new Error('Only .csv, .xlsx, and .xls files are allowed.'));
      return;
    }
    cb(null, true);
  },
});

// Predefined roles allowed for employee import (restricts arbitrary/unsupported roles)
const ALLOWED_IMPORT_ROLES = new Set<string>([
  UserRole.FACULTY,
  UserRole.HOD,
  UserRole.ADMIN_OFFICE,
  UserRole.DSW_ADMIN,
  UserRole.VICE_CHANCELLOR,
  UserRole.TECH_ADMIN,
  UserRole.HOS,
  UserRole.SCHOOL_COORDINATOR,
  UserRole.CULTURAL_COORDINATOR,
  UserRole.COMPETITION_ORGANIZER,
  UserRole.JUDGE,
]);

const ROLE_ALIASES: Record<string, UserRole> = {
  FACULTY: UserRole.FACULTY,
  APPLICANT: UserRole.FACULTY,
  'FACULTY / APPLICANT': UserRole.FACULTY,
  HOD: UserRole.HOD,
  'HEAD OF DEPARTMENT': UserRole.HOD,
  ADMIN_OFFICE: UserRole.ADMIN_OFFICE,
  'ADMINISTRATIVE OFFICE': UserRole.ADMIN_OFFICE,
  'ADMIN OFFICE': UserRole.ADMIN_OFFICE,
  DSW: UserRole.DSW_ADMIN,
  DSW_ADMIN: UserRole.DSW_ADMIN,
  VC: UserRole.VICE_CHANCELLOR,
  VICE_CHANCELLOR: UserRole.VICE_CHANCELLOR,
  'VICE CHANCELLOR': UserRole.VICE_CHANCELLOR,
  TECH_ADMIN: UserRole.TECH_ADMIN,
  'TECHNICAL SYSTEM ADMINISTRATOR': UserRole.TECH_ADMIN,
  'TECH ADMIN': UserRole.TECH_ADMIN,
  HOS: UserRole.HOS,
  SCHOOL_COORDINATOR: UserRole.SCHOOL_COORDINATOR,
  CULTURAL_COORDINATOR: UserRole.CULTURAL_COORDINATOR,
  JUDGE: UserRole.JUDGE,
};

interface ParsedEmployeeRow {
  rowNumber: number;
  employeeId: string;
  fullName: string;
  email: string;
  designation: string;
  department: string;
  assignedRoleRaw: string;
  resolvedRole?: UserRole;
  temporaryPassword?: string;
  departmentId?: string;
  schoolId?: string;
  status: 'VALID' | 'DUPLICATE' | 'INVALID';
  errors: string[];
}

function normalizeHeaderKey(key: string): string {
  return key.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function extractField(rawRow: Record<string, any>, candidates: string[]): string {
  const entries = Object.entries(rawRow);
  for (const cand of candidates) {
    const found = entries.find(([k]) => normalizeHeaderKey(k) === cand);
    if (found && found[1] !== undefined && found[1] !== null) {
      return String(found[1]).trim();
    }
  }
  return '';
}

async function parseAndValidateEmployeeRows(rawRows: Record<string, any>[]): Promise<{
  rows: ParsedEmployeeRow[];
  summary: { totalRecords: number; validRecords: number; duplicateRecords: number; invalidRecords: number };
  errorReportCsv: string;
}> {
  const [existingUsers, departments, schools] = await Promise.all([
    User.find({}).select('employeeId email').lean(),
    Department.find({}).select('name code school').lean(),
    School.find({}).select('name code').lean(),
  ]);

  const existingEmpIds = new Set(existingUsers.map((u: any) => (u.employeeId || '').toLowerCase()).filter(Boolean));
  const existingEmails = new Set(existingUsers.map((u: any) => (u.email || '').toLowerCase()).filter(Boolean));

  const seenEmpIds = new Set<string>();
  const seenEmails = new Set<string>();

  const rows: ParsedEmployeeRow[] = [];
  let validRecords = 0;
  let duplicateRecords = 0;
  let invalidRecords = 0;

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  for (let i = 0; i < rawRows.length; i++) {
    const raw = rawRows[i];
    const rowNumber = i + 2; // 1-indexed + header row

    const employeeId = extractField(raw, ['employeeid', 'empid', 'id']);
    const fullName = extractField(raw, ['fullname', 'name', 'employeename']);
    const email = extractField(raw, ['officialemail', 'email', 'universityemail']).toLowerCase();
    const designation = extractField(raw, ['designation', 'title', 'position']) || 'Faculty Member';
    const department = extractField(raw, ['department', 'dept', 'departmentname']);
    const assignedRoleRaw = extractField(raw, ['assignedrole', 'role', 'systemrole']);
    const temporaryPassword = extractField(raw, ['temporarypassword', 'temppassword', 'password', 'initialpassword']);

    const errors: string[] = [];
    let isDuplicate = false;

    if (!employeeId) errors.push('Missing Employee ID');
    if (!fullName) errors.push('Missing Full Name');
    if (!email) errors.push('Missing Official Email');
    else if (!emailRegex.test(email)) errors.push('Invalid email format');
    if (!department) errors.push('Missing Department');
    if (!assignedRoleRaw) errors.push('Missing Assigned Role');

    const normalizedRoleKey = assignedRoleRaw.toUpperCase().trim();
    const resolvedRole = ROLE_ALIASES[normalizedRoleKey] || (ALLOWED_IMPORT_ROLES.has(normalizedRoleKey) ? (normalizedRoleKey as UserRole) : undefined);
    if (assignedRoleRaw && !resolvedRole) {
      errors.push(`Unsupported role "${assignedRoleRaw}"`);
    }

    // Department lookup
    let matchedDept: any = null;
    if (department) {
      const deptLower = department.toLowerCase();
      matchedDept = departments.find(
        (d: any) => d.name.toLowerCase() === deptLower || d.code.toLowerCase() === deptLower
      );
      if (!matchedDept) {
        // Check if it matches a School directly (e.g. DSW, Administrative Office, VC Office)
        const matchedSchool = schools.find(
          (s: any) => s.name.toLowerCase() === deptLower || s.code.toLowerCase() === deptLower
        );
        if (!matchedSchool && !['administrative office', 'admin office', 'dsw', 'directorate of student welfare', 'vice chancellor office', 'it & systems', 'central administration'].includes(deptLower)) {
          errors.push(`Unknown department "${department}"`);
        }
      }
    }

    // Duplicate checks
    if (employeeId) {
      const empKey = employeeId.toLowerCase();
      if (existingEmpIds.has(empKey) || seenEmpIds.has(empKey)) {
        errors.push(`Duplicate Employee ID "${employeeId}"`);
        isDuplicate = true;
      }
      seenEmpIds.add(empKey);
    }

    if (email) {
      if (existingEmails.has(email) || seenEmails.has(email)) {
        errors.push(`Duplicate email "${email}"`);
        isDuplicate = true;
      }
      seenEmails.add(email);
    }

    let status: 'VALID' | 'DUPLICATE' | 'INVALID' = 'VALID';
    if (isDuplicate) {
      status = 'DUPLICATE';
      duplicateRecords += 1;
    } else if (errors.length > 0) {
      status = 'INVALID';
      invalidRecords += 1;
    } else {
      validRecords += 1;
    }

    rows.push({
      rowNumber,
      employeeId,
      fullName,
      email,
      designation,
      department,
      assignedRoleRaw,
      resolvedRole,
      temporaryPassword: temporaryPassword || undefined,
      departmentId: matchedDept?._id?.toString(),
      schoolId: matchedDept?.school?.toString(),
      status,
      errors,
    });
  }

  const failedRows = rows.filter((r) => r.status !== 'VALID');
  const errorSheet = XLSX.utils.json_to_sheet(
    failedRows.map((r) => ({
      Row: r.rowNumber,
      EmployeeID: r.employeeId,
      FullName: r.fullName,
      Email: r.email,
      Department: r.department,
      AssignedRole: r.assignedRoleRaw,
      Status: r.status,
      Errors: r.errors.join('; '),
    }))
  );
  const errorReportCsv = failedRows.length > 0 ? XLSX.utils.sheet_to_csv(errorSheet) : '';

  return {
    rows,
    summary: {
      totalRecords: rows.length,
      validRecords,
      duplicateRecords,
      invalidRecords,
    },
    errorReportCsv,
  };
}

// Protect ALL routes in this router with strict TECH_ADMIN guard
router.use(authenticate, requireTechAdmin);

// GET /api/tech-admin/employees/template - Download Excel import template
router.get('/employees/template', (_req: AuthRequest, res: Response) => {
  const sampleData = [
    {
      'Employee ID': 'CTU-EMP-101',
      'Full Name': 'Dr. Ananya Sharma',
      'Official Email': 'ananya.cse@ctuniversity.in',
      Designation: 'Assistant Professor',
      Department: 'Computer Science & Engineering',
      'Assigned Role': 'FACULTY',
      'Temporary Password': 'Temp@12345',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sampleData);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Employees');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="ctu_employee_import_template.xlsx"');
  res.send(buf);
});

// POST /api/tech-admin/employees/preview - Parse & validate CSV/XLSX without committing
router.post('/employees/preview', upload.single('file'), async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    if (!req.file) {
      res.status(400).json({ success: false, message: 'Please upload a .csv or .xlsx file.' });
      return;
    }

    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    const firstSheet = workbook.SheetNames[0];
    if (!firstSheet) {
      res.status(400).json({ success: false, message: 'Uploaded file contains no worksheets.' });
      return;
    }

    const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(workbook.Sheets[firstSheet], { defval: '' });
    if (rawRows.length === 0) {
      res.status(400).json({ success: false, message: 'Uploaded file has no employee rows.' });
      return;
    }

    const parsed = await parseAndValidateEmployeeRows(rawRows);
    res.json({
      success: true,
      data: parsed,
    });
  } catch (error: any) {
    res.status(400).json({ success: false, message: error.message || 'Failed to parse file.' });
  }
});

// POST /api/tech-admin/employees/import - Import valid records from uploaded CSV/XLSX
router.post('/employees/import', upload.single('file'), async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    let rawRows: Record<string, any>[] = [];

    if (req.file) {
      const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
      const firstSheet = workbook.SheetNames[0];
      if (!firstSheet) {
        res.status(400).json({ success: false, message: 'Uploaded file contains no worksheets.' });
        return;
      }
      rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(workbook.Sheets[firstSheet], { defval: '' });
    } else if (Array.isArray(req.body?.records)) {
      rawRows = req.body.records;
    } else {
      res.status(400).json({ success: false, message: 'Please provide a CSV/Excel file to import.' });
      return;
    }

    if (rawRows.length === 0) {
      res.status(400).json({ success: false, message: 'No employee records found to import.' });
      return;
    }

    const parsed = await parseAndValidateEmployeeRows(rawRows);

    let importedCount = 0;
    let failedCount = 0;
    const failedRuntimeErrors: string[] = [];

    for (const row of parsed.rows) {
      if (row.status !== 'VALID' || !row.resolvedRole) continue;

      try {
        const tempPass = row.temporaryPassword || `Ctu@${crypto.randomBytes(4).toString('hex')}`;
        const user = new User({
          employeeId: row.employeeId,
          name: row.fullName,
          email: row.email,
          designation: row.designation,
          department: row.department,
          departmentId: row.departmentId || undefined,
          school: row.schoolId || undefined,
          roles: [row.resolvedRole],
          password: tempPass,
          emailVerified: false,
          mustChangePassword: true,
          accountActivated: false,
          isActive: true,
          importedBy: req.user!._id,
          importedAt: new Date(),
        });
        await user.save();
        importedCount += 1;
      } catch (err: any) {
        failedCount += 1;
        failedRuntimeErrors.push(`Row ${row.rowNumber} (${row.employeeId}): ${err.message}`);
      }
    }

    await logAudit({
      user: req.user!._id,
      userName: req.user!.name,
      role: UserRole.TECH_ADMIN,
      action: 'EMPLOYEE_BULK_IMPORT',
      resourceType: 'USER_IMPORT',
      resourceId: req.user!._id.toString(),
      newState: {
        totalRecords: parsed.summary.totalRecords,
        importedCount,
        duplicateRecords: parsed.summary.duplicateRecords,
        invalidRecords: parsed.summary.invalidRecords,
        failedCount,
      },
      ipAddress: req.ip,
    });

    res.json({
      success: true,
      message: `Imported ${importedCount} of ${parsed.summary.totalRecords} employee record(s).`,
      data: {
        summary: {
          totalRecords: parsed.summary.totalRecords,
          importedCount,
          duplicateRecords: parsed.summary.duplicateRecords,
          invalidRecords: parsed.summary.invalidRecords,
          failedCount,
        },
        errorReportCsv: parsed.errorReportCsv,
        failedRuntimeErrors,
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/tech-admin/employees - List provisioned users
router.get('/employees', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { search, role } = req.query;
    const filter: Record<string, any> = {};

    if (role && typeof role === 'string') {
      filter.roles = role;
    }
    if (search && typeof search === 'string' && search.trim()) {
      const q = search.trim();
      filter.$or = [
        { name: { $regex: q, $options: 'i' } },
        { email: { $regex: q, $options: 'i' } },
        { employeeId: { $regex: q, $options: 'i' } },
        { department: { $regex: q, $options: 'i' } },
      ];
    }

    const users = await User.find(filter)
      .select('-password')
      .populate('school', 'name code')
      .populate('departmentId', 'name code')
      .sort({ createdAt: -1 })
      .limit(200);

    res.json({ success: true, data: users });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PATCH /api/tech-admin/employees/:id/role - Assign predefined role
router.patch('/employees/:id/role', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { role } = req.body;
    if (!role || !ALLOWED_IMPORT_ROLES.has(role)) {
      res.status(400).json({ success: false, message: 'Invalid or unsupported system role.' });
      return;
    }

    const user = await User.findById(req.params.id).select('-password');
    if (!user) {
      res.status(404).json({ success: false, message: 'Employee record not found.' });
      return;
    }

    const previousRoles = [...user.roles];
    user.roles = [role as UserRole];
    await user.save();

    await logAudit({
      user: req.user!._id,
      userName: req.user!.name,
      role: UserRole.TECH_ADMIN,
      action: 'USER_ROLE_UPDATED',
      resourceType: 'USER',
      resourceId: user._id.toString(),
      previousState: { roles: previousRoles },
      newState: { roles: user.roles },
      ipAddress: req.ip,
    });

    res.json({ success: true, message: 'Employee role updated.', data: user });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PATCH /api/tech-admin/employees/:id/status - Activate or deactivate account
router.patch('/employees/:id/status', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { isActive } = req.body;
    if (typeof isActive !== 'boolean') {
      res.status(400).json({ success: false, message: 'isActive boolean is required.' });
      return;
    }

    const user = await User.findById(req.params.id).select('-password');
    if (!user) {
      res.status(404).json({ success: false, message: 'Employee record not found.' });
      return;
    }

    const prev = user.isActive;
    user.isActive = isActive;
    await user.save();

    await logAudit({
      user: req.user!._id,
      userName: req.user!.name,
      role: UserRole.TECH_ADMIN,
      action: isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      resourceType: 'USER',
      resourceId: user._id.toString(),
      previousState: { isActive: prev },
      newState: { isActive },
      ipAddress: req.ip,
    });

    res.json({
      success: true,
      message: isActive ? 'Account activated.' : 'Account deactivated.',
      data: user,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/tech-admin/smtp-config - View current SMTP configuration (password masked)
router.get('/smtp-config', async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const cfg = await getSmtpConfig();
    res.json({
      success: true,
      data: {
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        user: cfg.user,
        hasPassword: Boolean(cfg.password),
        from: cfg.from,
        testMode: cfg.testMode,
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/tech-admin/smtp-config - Update SMTP configuration
router.put('/smtp-config', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { host, port, secure, user, password, from, testMode } = req.body;
    const existing = await SystemSetting.findOne({ key: 'SMTP_CONFIG' });
    const prevVal = existing?.value || {};

    const nextValue = {
      host: host || prevVal.host || 'smtp.gmail.com',
      port: Number(port || prevVal.port || 587),
      secure: typeof secure === 'boolean' ? secure : Boolean(prevVal.secure),
      user: user !== undefined ? user : prevVal.user || '',
      password: password ? password : prevVal.password || '',
      from: from || prevVal.from || user || 'noreply@ctuniversity.in',
      testMode: typeof testMode === 'boolean' ? testMode : Boolean(prevVal.testMode),
    };

    await SystemSetting.findOneAndUpdate(
      { key: 'SMTP_CONFIG' },
      {
        key: 'SMTP_CONFIG',
        value: nextValue,
        category: 'EMAIL',
        description: 'SMTP configuration for free email verification and notifications',
        updatedBy: req.user!._id,
      },
      { upsert: true, new: true }
    );

    await logAudit({
      user: req.user!._id,
      userName: req.user!.name,
      role: UserRole.TECH_ADMIN,
      action: 'SMTP_CONFIG_UPDATED',
      resourceType: 'SYSTEM_SETTING',
      resourceId: 'SMTP_CONFIG',
      newState: { host: nextValue.host, port: nextValue.port, user: nextValue.user, testMode: nextValue.testMode },
      ipAddress: req.ip,
    });

    res.json({ success: true, message: 'SMTP configuration saved.' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/tech-admin/smtp-config/test - Safely verify SMTP connection & auth without exposing secrets
router.post('/smtp-config/test', async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const result = await testSmtpConnection();
    res.status(result.ok ? 200 : 400).json({
      success: result.ok,
      message: result.message,
      data: result,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/tech-admin/email-logs - View email delivery & OTP logs
router.get('/email-logs', async (_req: AuthRequest, res: Response): Promise<void> => {
  try {
    const logs = await EmailLog.find({})
      .select('-htmlBody -textBody')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json({ success: true, data: logs });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/tech-admin/email-logs/:id/retry - Retry failed email delivery
router.post('/email-logs/:id/retry', async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const result = await retryEmailLog(req.params.id);
    if (!result.success) {
      res.status(400).json({ success: false, message: result.message, data: result.log });
      return;
    }
    res.json({ success: true, message: result.message, data: result.log });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
