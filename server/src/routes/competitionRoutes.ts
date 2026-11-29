import { Router, Request, Response } from 'express';
import { Competition, ICompetition } from '../models/Competition.js';
import { CompetitionProposal } from '../models/CompetitionProposal.js';
import { ApprovalHistory } from '../models/ApprovalHistory.js';
import { CompetitionProposalVersion } from '../models/CompetitionProposalVersion.js';
import { Department } from '../models/Department.js';
import { School } from '../models/School.js';
import { Registration } from '../models/Registration.js';
import { authenticate, authenticateOptional, AuthRequest } from '../middleware/auth.js';
import {
  requireRoles,
  requireExactRoles,
  isVcRole,
  isDswRole,
  isAdminOfficeRole,
  isHosRole,
  isHodRole,
  isCulturalCoordRole,
} from '../middleware/rbac.js';
import { sendProposalWorkflowEmail } from '../services/emailService.js';
import { User } from '../models/User.js';
import {
  ApprovalLevel,
  UserRole,
  CompetitionStatus,
  CompetitionScope,
  CompetitionCategory,
  RegistrationStatus,
} from '../types/enums.js';
import { logAudit } from '../services/auditService.js';
import {
  sendNotification,
  broadcastToRoles,
  broadcastToUsers,
  notifyDepartmentHods,
  notifySchoolHos,
} from '../services/notificationService.js';
import {
  computeEffectiveStatus,
  generateDynamicApprovalChain,
  getInitialSubmissionRoute,
  recordApprovalTransition,
  syncCompetitionWindowIfNeeded,
} from '../services/hierarchyService.js';

const router = Router();

const cleanParam = (val: unknown): string | undefined => {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed || trimmed === 'undefined' || trimmed === 'null') return undefined;
  return trimmed;
};

const sanitizeForStudentOrPublic = (compDoc: any) => {
  const obj = typeof compDoc.toObject === 'function' ? compDoc.toObject() : { ...compDoc };
  const effectiveStatus = computeEffectiveStatus(obj);
  const remainingSeats = Math.max(0, (obj.maxRegistrations || 0) - (obj.currentRegistrationsCount || 0));
  const percentageFilled =
    obj.maxRegistrations > 0
      ? Math.min(100, Math.round(((obj.currentRegistrationsCount || 0) / obj.maxRegistrations) * 100))
      : 0;

  // Strip confidential internal approval notes & audit comments from public/student view
  delete obj.approvalAuditTrail;
  delete obj.culturalRemarks;
  delete obj.hodRemarks;
  delete obj.adminOfficeRemarks;
  delete obj.hosRemarks;
  delete obj.dswRemarks;
  delete obj.vcRemarks;
  delete obj.culturalApproval;
  delete obj.hodApproval;
  delete obj.adminOfficeApproval;
  delete obj.hosApproval;
  delete obj.dswApproval;
  delete obj.vcApproval;
  delete obj.rejectionReason;
  delete obj.revisionNotes;
  delete obj.submissionRemarks;
  delete obj.budgetProposal;

  return {
    ...obj,
    status: effectiveStatus,
    effectiveRegistrationStatus: effectiveStatus,
    remainingSeats,
    percentageFilled,
  };
};

const notifyTargetLevelApprovers = async (
  level: ApprovalLevel,
  competition: ICompetition,
  title: string,
  message: string,
  remarks?: string
) => {
  const proposalCode = competition.proposalCode || competition.code;
  const dispatchWorkflowEmailsToUsers = async (users: Array<{ _id: any; email: string; name: string }>, actionRequired: string, emailType: string) => {
    for (const u of users) {
      if (!u.email) continue;
      sendProposalWorkflowEmail({
        to: u.email,
        recipientUser: u._id,
        recipientName: u.name,
        proposalId: competition._id.toString(),
        proposalCode,
        proposalTitle: competition.title,
        currentStatus: competition.status,
        actionRequired,
        remarks,
        emailType,
      }).catch(() => {});
    }
  };

  if (level === ApprovalLevel.CULTURAL) {
    const culturalQuery: Record<string, any> = { roles: UserRole.CULTURAL_COORDINATOR, isActive: true };
    if (competition.organizingSchool) culturalQuery.school = competition.organizingSchool;
    let coords = await User.find(culturalQuery).select('_id email name').lean();
    if (coords.length === 0) {
      coords = await User.find({ roles: UserRole.CULTURAL_COORDINATOR, isActive: true }).select('_id email name').lean();
    }
    await broadcastToUsers(
      coords.map((u) => u._id),
      title,
      message,
      'INFO',
      '/cultural/dashboard'
    );
    await dispatchWorkflowEmailsToUsers(coords, 'Cultural Coordinator Review Required', 'PROPOSAL_CULTURAL_NOTIFICATION');
  } else if (level === ApprovalLevel.HOD) {
    await notifyDepartmentHods(
      competition.organizingDepartment,
      competition.organizingSchool,
      title,
      message,
      '/hod/dashboard',
      'INFO'
    );
    const hodQuery: Record<string, any> = { roles: UserRole.HOD, isActive: true };
    if (competition.organizingDepartment) hodQuery.departmentId = competition.organizingDepartment;
    const hods = await User.find(hodQuery).select('_id email name').lean();
    await dispatchWorkflowEmailsToUsers(hods, 'HOD Department-Level Review Required', 'PROPOSAL_HOD_NOTIFICATION');
  } else if (level === ApprovalLevel.ADMIN_OFFICE) {
    await broadcastToRoles(
      [UserRole.ADMIN_OFFICE],
      title,
      message,
      '/admin-office/dashboard',
      'INFO'
    );
    const adminOfficeUsers = await User.find({ roles: UserRole.ADMIN_OFFICE, isActive: true }).select('_id email name').lean();
    await dispatchWorkflowEmailsToUsers(adminOfficeUsers, 'Administrative Office Scrutiny Required', 'PROPOSAL_ADMIN_OFFICE_NOTIFICATION');
  } else if (level === ApprovalLevel.HOS) {
    await notifySchoolHos(
      competition.organizingSchool,
      title,
      message,
      '/hos/dashboard',
      'INFO'
    );
  } else if (level === ApprovalLevel.DSW) {
    await broadcastToRoles(
      [UserRole.DSW_ADMIN],
      title,
      message,
      '/dsw/approval-queue',
      'INFO'
    );
    const dswUsers = await User.find({ roles: UserRole.DSW_ADMIN, isActive: true }).select('_id email name').lean();
    await dispatchWorkflowEmailsToUsers(dswUsers, 'DSW Student Welfare Review Required', 'PROPOSAL_DSW_NOTIFICATION');
  } else if (level === ApprovalLevel.VC) {
    await broadcastToRoles(
      [UserRole.VICE_CHANCELLOR, UserRole.SUPER_ADMIN],
      title,
      message,
      '/vc/dashboard',
      'INFO'
    );
    const vcUsers = await User.find({ roles: { $in: [UserRole.VICE_CHANCELLOR, UserRole.SUPER_ADMIN] }, isActive: true }).select('_id email name').lean();
    await dispatchWorkflowEmailsToUsers(vcUsers, 'Vice Chancellor Final Approval Required', 'PROPOSAL_VC_NOTIFICATION');
  }
};

// GET /api/competitions/public - Public discovery endpoint (strictly DSW-approved & published)
router.get('/public', async (req: Request, res: Response): Promise<void> => {
  try {
    const category = cleanParam(req.query.category);
    const scope = cleanParam(req.query.scope);
    const schoolId = cleanParam(req.query.schoolId);
    const search = cleanParam(req.query.search);
    const status = cleanParam(req.query.status);

    const filter: any = {
      isPublished: true,
      status: {
        $in: [
          CompetitionStatus.PUBLISHED,
          CompetitionStatus.REGISTRATION_OPEN,
          CompetitionStatus.REGISTRATION_CLOSED,
          CompetitionStatus.IN_PROGRESS,
          CompetitionStatus.COMPLETED,
        ],
      },
    };

    if (category) filter.category = category;
    if (scope) filter.scope = scope;
    if (schoolId) filter.organizingSchool = schoolId;
    if (search) {
      filter.$or = [
        { title: { $regex: search, $options: 'i' } },
        { code: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
      ];
    }

    const competitions = await Competition.find(filter)
      .populate('organizingSchool', 'name code')
      .populate('organizingDepartment', 'name code')
      .populate('organizer', 'name email')
      .populate('facultyCoordinator', 'name email designation')
      .sort({ proposedDate: 1 });

    let data = competitions.map((c) => sanitizeForStudentOrPublic(c));
    if (status) {
      data = data.filter((c) => c.effectiveRegistrationStatus === status);
    }

    res.json({ success: true, count: data.length, data });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/competitions/student-feed - Categorized visibility feed for authenticated students
router.get(
  '/student-feed',
  authenticate,
  requireRoles(UserRole.STUDENT, UserRole.VOLUNTEER, UserRole.DSW_ADMIN, UserRole.SUPER_ADMIN),
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const category = cleanParam(req.query.category);
      const search = cleanParam(req.query.search);
      const filter: any = {
        isPublished: true,
        status: {
          $in: [
            CompetitionStatus.PUBLISHED,
            CompetitionStatus.REGISTRATION_OPEN,
            CompetitionStatus.REGISTRATION_CLOSED,
            CompetitionStatus.IN_PROGRESS,
            CompetitionStatus.COMPLETED,
          ],
        },
      };

      if (req.user?.isExternal) {
        filter.scope = {
          $in: [CompetitionScope.EXTERNAL_INTER_UNIVERSITY, CompetitionScope.OPEN],
        };
      }

      if (category) filter.category = category;
      if (search) {
        filter.$or = [
          { title: { $regex: search, $options: 'i' } },
          { code: { $regex: search, $options: 'i' } },
          { description: { $regex: search, $options: 'i' } },
        ];
      }

      const [competitions, myRegs] = await Promise.all([
        Competition.find(filter)
          .populate('organizingSchool', 'name code')
          .populate('organizingDepartment', 'name code')
          .populate('organizer', 'name email')
          .populate('facultyCoordinator', 'name email designation')
          .sort({ proposedDate: 1 }),
        Registration.find({
          userId: req.user!._id,
          status: { $ne: RegistrationStatus.CANCELLED },
        }).select('competitionId status registrationNumber'),
      ]);

      const regMap = new Map<string, any>();
      myRegs.forEach((r) => regMap.set(r.competitionId.toString(), r));

      const now = new Date();
      const sevenDaysFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

      const enriched = competitions.map((comp) => {
        const sanitized = sanitizeForStudentOrPublic(comp);

        let isEligible = true;
        if (comp.eligibleSchools?.length > 0) {
          const userSchool = req.user?.school?.toString();
          if (!userSchool || !comp.eligibleSchools.some((s) => s.toString() === userSchool)) {
            isEligible = false;
          }
        }
        if (isEligible && comp.eligibleProgrammes?.length > 0 && req.user?.programme) {
          if (!comp.eligibleProgrammes.includes(req.user.programme)) {
            isEligible = false;
          }
        }
        if (isEligible && comp.eligibleSemesters?.length > 0 && req.user?.semester) {
          if (!comp.eligibleSemesters.includes(req.user.semester)) {
            isEligible = false;
          }
        }

        const existingReg = regMap.get(comp._id.toString());
        return {
          ...sanitized,
          isEligible,
          isAlreadyRegistered: Boolean(existingReg),
          myRegistration: existingReg || null,
        };
      });

      const sections = {
        all: enriched,
        upcoming: enriched.filter(
          (c) =>
            c.effectiveRegistrationStatus === CompetitionStatus.PUBLISHED ||
            (c.proposedDate && new Date(c.proposedDate) > now && c.effectiveRegistrationStatus !== CompetitionStatus.COMPLETED)
        ),
        openForRegistration: enriched.filter(
          (c) => c.effectiveRegistrationStatus === CompetitionStatus.REGISTRATION_OPEN
        ),
        closingSoon: enriched.filter(
          (c) =>
            c.effectiveRegistrationStatus === CompetitionStatus.REGISTRATION_OPEN &&
            c.registrationCloseDate &&
            new Date(c.registrationCloseDate) <= sevenDaysFromNow &&
            new Date(c.registrationCloseDate) >= now
        ),
        registrationClosed: enriched.filter(
          (c) => c.effectiveRegistrationStatus === CompetitionStatus.REGISTRATION_CLOSED
        ),
        completed: enriched.filter(
          (c) => c.effectiveRegistrationStatus === CompetitionStatus.COMPLETED
        ),
      };

      res.json({ success: true, data: sections });
    } catch (error: any) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

// GET /api/competitions - Authority-scoped listing for Faculty, HOD, HOS, DSW
router.get('/', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const roles = req.userRoles || [];
    const isStaff =
      isVcRole(roles) ||
      isDswRole(roles) ||
      isAdminOfficeRole(roles) ||
      isHosRole(roles) ||
      isHodRole(roles) ||
      roles.includes(UserRole.FACULTY) ||
      roles.includes(UserRole.CULTURAL_COORDINATOR) ||
      roles.includes(UserRole.COMPETITION_ORGANIZER) ||
      roles.includes(UserRole.JUDGE);

    if (!isStaff) {
      res.status(403).json({
        success: false,
        message: 'Students cannot access internal proposal queues. Use /api/competitions/student-feed.',
      });
      return;
    }

    const category = cleanParam(req.query.category);
    const scope = cleanParam(req.query.scope);
    const schoolId = cleanParam(req.query.schoolId);
    const departmentId = cleanParam(req.query.departmentId);
    const status = cleanParam(req.query.status);
    const approvalLevel = cleanParam(req.query.approvalLevel);
    const queue = cleanParam(req.query.queue);
    const search = cleanParam(req.query.search);
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 50;

    const andConditions: any[] = [];

    if (isVcRole(roles)) {
      if (schoolId) andConditions.push({ organizingSchool: schoolId });
      if (departmentId) andConditions.push({ organizingDepartment: departmentId });
      if (queue === 'pending') {
        andConditions.push({
          $or: [
            { currentApprovalLevel: ApprovalLevel.VC },
            { status: CompetitionStatus.PENDING_VC_APPROVAL },
          ],
        });
      } else {
        // VC sees only proposals that reached VC stage or later (never proposals awaiting HOD/AdminOffice/DSW)
        andConditions.push({
          $or: [
            { organizer: req.user!._id },
            { currentApprovalLevel: ApprovalLevel.VC },
            {
              status: {
                $in: [
                  CompetitionStatus.PENDING_VC_APPROVAL,
                  CompetitionStatus.FINAL_APPROVED,
                  CompetitionStatus.RETURNED_BY_VC,
                  CompetitionStatus.REJECTED_BY_VC,
                  CompetitionStatus.APPROVED_BY_DSW,
                  CompetitionStatus.PUBLISHED,
                  CompetitionStatus.REGISTRATION_OPEN,
                  CompetitionStatus.REGISTRATION_CLOSED,
                  CompetitionStatus.IN_PROGRESS,
                  CompetitionStatus.COMPLETED,
                ],
              },
            },
          ],
        });
      }
    } else if (isDswRole(roles)) {
      if (schoolId) andConditions.push({ organizingSchool: schoolId });
      if (departmentId) andConditions.push({ organizingDepartment: departmentId });
      if (queue === 'pending') {
        andConditions.push({
          $or: [
            { currentApprovalLevel: ApprovalLevel.DSW },
            {
              status: {
                $in: [
                  CompetitionStatus.PENDING_DSW_APPROVAL,
                  CompetitionStatus.SUBMITTED,
                  CompetitionStatus.UNDER_REVIEW,
                  CompetitionStatus.RESUBMITTED,
                ],
              },
            },
          ],
        });
      }
    } else if (isAdminOfficeRole(roles)) {
      if (schoolId) andConditions.push({ organizingSchool: schoolId });
      if (departmentId) andConditions.push({ organizingDepartment: departmentId });
      if (queue === 'pending') {
        andConditions.push({
          $or: [
            { currentApprovalLevel: ApprovalLevel.ADMIN_OFFICE },
            { status: CompetitionStatus.PENDING_ADMIN_OFFICE_APPROVAL },
          ],
        });
      } else {
        // Admin Office sees proposals that passed HOD or later
        andConditions.push({
          $or: [
            { organizer: req.user!._id },
            { currentApprovalLevel: ApprovalLevel.ADMIN_OFFICE },
            { 'adminOfficeApproval.approvedBy': { $exists: true } },
            {
              status: {
                $in: [
                  CompetitionStatus.PENDING_ADMIN_OFFICE_APPROVAL,
                  CompetitionStatus.RETURNED_BY_ADMIN_OFFICE,
                  CompetitionStatus.REJECTED_BY_ADMIN_OFFICE,
                  CompetitionStatus.PENDING_DSW_APPROVAL,
                  CompetitionStatus.PENDING_VC_APPROVAL,
                  CompetitionStatus.FINAL_APPROVED,
                  CompetitionStatus.PUBLISHED,
                  CompetitionStatus.REGISTRATION_OPEN,
                  CompetitionStatus.REGISTRATION_CLOSED,
                  CompetitionStatus.COMPLETED,
                ],
              },
            },
          ],
        });
      }
    } else if (isHosRole(roles)) {
      const userSchoolId = req.user?.school;
      if (userSchoolId) {
        andConditions.push({
          $or: [
            { organizingSchool: userSchoolId },
            { coOrganizingSchools: userSchoolId },
            { organizer: req.user!._id },
          ],
        });
      } else {
        andConditions.push({ organizer: req.user!._id });
      }
      if (queue === 'pending') {
        andConditions.push({
          $or: [
            { currentApprovalLevel: ApprovalLevel.HOS },
            { status: CompetitionStatus.PENDING_HOS_APPROVAL },
          ],
        });
      }
    } else if (isHodRole(roles)) {
      const deptOr: any[] = [{ organizer: req.user!._id }];
      if (req.user?.departmentId) {
        deptOr.push({ organizingDepartment: req.user.departmentId });
      }
      if (req.user?.department && req.user?.school) {
        deptOr.push({
          organizingSchool: req.user.school,
          organizingDepartmentName: req.user.department,
        });
      }
      andConditions.push({ $or: deptOr });

      if (queue === 'pending') {
        andConditions.push({
          $or: [
            { currentApprovalLevel: ApprovalLevel.HOD },
            { status: { $in: [CompetitionStatus.PENDING_HOD_APPROVAL, CompetitionStatus.SUBMITTED_TO_HOD] } },
          ],
        });
      }
    } else if (isCulturalCoordRole(roles)) {
      const coordOr: any[] = [
        { organizer: req.user!._id },
        { currentApprovalLevel: ApprovalLevel.CULTURAL },
        { status: CompetitionStatus.PENDING_CULTURAL_APPROVAL },
      ];
      if (req.user?.school) {
        coordOr.push({ organizingSchool: req.user.school });
      }
      andConditions.push({ $or: coordOr });
      if (queue === 'pending') {
        andConditions.push({
          $or: [
            { currentApprovalLevel: ApprovalLevel.CULTURAL },
            { status: CompetitionStatus.PENDING_CULTURAL_APPROVAL },
          ],
        });
      }
    } else if (roles.includes(UserRole.JUDGE) && !roles.includes(UserRole.FACULTY)) {
      andConditions.push({ isPublished: true });
    } else {
      // Faculty / Cultural Coordinator / Competition Organizer
      andConditions.push({
        $or: [{ organizer: req.user!._id }, { facultyCoordinator: req.user!._id }],
      });
    }

    if (category) andConditions.push({ category });
    if (scope) andConditions.push({ scope });
    if (status) andConditions.push({ status });
    if (approvalLevel) andConditions.push({ currentApprovalLevel: approvalLevel });
    if (search) {
      andConditions.push({
        $or: [
          { title: { $regex: search, $options: 'i' } },
          { code: { $regex: search, $options: 'i' } },
          { proposalCode: { $regex: search, $options: 'i' } },
        ],
      });
    }

    const filter = andConditions.length > 0 ? { $and: andConditions } : {};

    const skip = (page - 1) * limit;
    const [competitions, total] = await Promise.all([
      Competition.find(filter)
        .populate('organizingSchool', 'name code')
        .populate('organizingDepartment', 'name code')
        .populate('coOrganizingSchools', 'name code')
        .populate('organizer', 'name email designation roles department departmentId')
        .populate('facultyCoordinator', 'name email designation')
        .populate('centralCoordinator', 'name email')
        .populate('approvalAuditTrail.user', 'name email roles designation')
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit),
      Competition.countDocuments(filter),
    ]);

    res.json({
      success: true,
      total,
      page,
      totalPages: Math.ceil(total / limit),
      data: competitions,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/competitions/:id - Detail view (enforces visibility and strips confidential remarks for students/public)
router.get('/:id', authenticateOptional, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const competition = await Competition.findById(req.params.id)
      .populate('organizingSchool', 'name code description deanName')
      .populate('organizingDepartment', 'name code')
      .populate('coOrganizingSchools', 'name code')
      .populate('eligibleSchools', 'name code')
      .populate('organizer', 'name email phone designation roles department')
      .populate('facultyCoordinator', 'name email phone designation')
      .populate('centralCoordinator', 'name email phone designation')
      .populate('culturalApproval.approvedBy', 'name email designation')
      .populate('hodApproval.approvedBy', 'name email designation')
      .populate('adminOfficeApproval.approvedBy', 'name email designation')
      .populate('hosApproval.approvedBy', 'name email designation')
      .populate('dswApproval.approvedBy', 'name email designation')
      .populate('vcApproval.approvedBy', 'name email designation')
      .populate('approvalAuditTrail.user', 'name email roles designation');

    if (!competition) {
      res.status(404).json({ success: false, message: 'Competition not found.' });
      return;
    }

    const roles = req.userRoles || [];
    const isStaffViewer =
      Boolean(req.user) &&
      (isVcRole(roles) ||
        isDswRole(roles) ||
        isAdminOfficeRole(roles) ||
        isHosRole(roles) ||
        isHodRole(roles) ||
        isCulturalCoordRole(roles) ||
        competition.organizer?._id?.toString() === req.user!._id.toString() ||
        competition.facultyCoordinator?._id?.toString() === req.user!._id.toString());

    if (!competition.isPublished && !isStaffViewer) {
      res.status(403).json({
        success: false,
        message: 'This competition has not been approved and published by DSW yet.',
      });
      return;
    }

    if (!isStaffViewer) {
      res.json({ success: true, data: sanitizeForStudentOrPublic(competition) });
      return;
    }

    const obj = competition.toObject();
    const effectiveStatus = computeEffectiveStatus(competition);
    res.json({
      success: true,
      data: {
        ...obj,
        effectiveRegistrationStatus: effectiveStatus,
        remainingSeats: Math.max(0, (obj.maxRegistrations || 0) - (obj.currentRegistrationsCount || 0)),
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/competitions/:id/timeline - Complete hierarchical approval timeline (Staff only)
router.get('/:id/timeline', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const roles = req.userRoles || [];
    if (
      !isVcRole(roles) &&
      !isDswRole(roles) &&
      !isAdminOfficeRole(roles) &&
      !isHosRole(roles) &&
      !isHodRole(roles) &&
      !roles.includes(UserRole.FACULTY) &&
      !roles.includes(UserRole.CULTURAL_COORDINATOR)
    ) {
      res.status(403).json({ success: false, message: 'Students cannot inspect internal approval history.' });
      return;
    }

    const [competition, proposal, history] = await Promise.all([
      Competition.findById(req.params.id)
        .populate('organizingSchool', 'name code')
        .populate('organizingDepartment', 'name code')
        .populate('organizer', 'name email designation'),
      CompetitionProposal.findOne({ competitionId: req.params.id }),
      ApprovalHistory.find({ competitionId: req.params.id }).sort({ timestamp: 1 }),
    ]);

    if (!competition) {
      res.status(404).json({ success: false, message: 'Competition not found.' });
      return;
    }

    res.json({
      success: true,
      data: {
        competition,
        proposal,
        history: history.length > 0 ? history : competition.approvalAuditTrail,
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/competitions - Create proposal (Faculty, HOD, HOS, Coordinators, DSW)
router.post(
  '/',
  authenticate,
  requireRoles(
    UserRole.FACULTY,
    UserRole.HOD,
    UserRole.HOS,
    UserRole.ADMIN_OFFICE,
    UserRole.SCHOOL_COORDINATOR,
    UserRole.CULTURAL_COORDINATOR,
    UserRole.COMPETITION_ORGANIZER,
    UserRole.DSW_ADMIN,
    UserRole.VICE_CHANCELLOR,
    UserRole.SUPER_ADMIN
  ),
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const {
        title,
        code,
        description,
        category,
        competitionType,
        scope,
        organizingSchool,
        organizingDepartment,
        organizingDepartmentName,
        coOrganizingSchools,
        isCentralDSW,
        facultyCoordinator,
        bannerUrl,
        objectives,
        rulesAndRegulations,
        proposedDate,
        startDate,
        endDate,
        startTime,
        endTime,
        registrationOpenDate,
        registrationCloseDate,
        venue,
        venueType,
        onlinePlatformUrl,
        alternativeVenue,
        durationMinutes,
        reportingTime,
        rounds,
        participationType,
        minTeamSize,
        maxTeamSize,
        maxRegistrations,
        maxTeams,
        eligibleSchools,
        eligibleProgrammes,
        eligibleSemesters,
        eligibilityConditions,
        targetAudience,
        contactEmail,
        contactPhone,
        registrationFee,
        participantRequirements,
        requiredDocuments,
        supportingDocuments,
        customFields,
        requiredFacultyCount,
        requiredVolunteersCount,
        equipment,
        venueResources,
        budgetProposal,
        prizeDetails,
        sponsorshipInfo,
        submitForReview,
        submissionRemarks,
      } = req.body;

      if (!title || !code || !proposedDate || !venue) {
        res.status(400).json({
          success: false,
          message: 'Title, unique code, proposed date, and venue are mandatory.',
        });
        return;
      }

      const existing = await Competition.findOne({ code: code.toUpperCase().trim() });
      if (existing) {
        res.status(409).json({ success: false, message: `Competition code ${code} is already in use.` });
        return;
      }

      const roles = req.userRoles || [];
      const isDsw = isDswRole(roles);

      // Automatically resolve school & department from logged-in user unless DSW specifies overrides
      const resolvedSchool = isCentralDSW
        ? undefined
        : (isDsw && organizingSchool ? organizingSchool : req.user?.school || organizingSchool);

      let resolvedDeptId = isDsw && organizingDepartment ? organizingDepartment : req.user?.departmentId;
      let resolvedDeptName = isDsw && organizingDepartmentName ? organizingDepartmentName : req.user?.department;

      if (!resolvedDeptId && resolvedSchool && resolvedDeptName) {
        const matchedDept = await Department.findOne({ school: resolvedSchool, name: resolvedDeptName });
        if (matchedDept) resolvedDeptId = matchedDept._id as any;
      } else if (resolvedDeptId && !resolvedDeptName) {
        const matchedDept = await Department.findById(resolvedDeptId);
        if (matchedDept) resolvedDeptName = matchedDept.name;
      }

      const dynamicChain = await generateDynamicApprovalChain({
        roles,
        schoolId: resolvedSchool,
        departmentId: resolvedDeptId,
      });
      const initialStatus = submitForReview ? dynamicChain.firstStatus : CompetitionStatus.DRAFT;
      const initialLevel = submitForReview ? dynamicChain.firstLevel : ApprovalLevel.NONE;

      const parsedBudget =
        typeof budgetProposal === 'object' && budgetProposal !== null
          ? Number(budgetProposal.totalEstimatedBudget || budgetProposal.amount || 0) || 0
          : Number(budgetProposal) || 0;

      const competition = new Competition({
        title: title.trim(),
        code: code.toUpperCase().trim(),
        description: description?.trim() || 'Competition description',
        category: category || CompetitionCategory.TECHNICAL,
        competitionType: competitionType?.trim() || category || 'COMPETITION',
        scope: scope || CompetitionScope.UNIVERSITY_LEVEL,
        organizingSchool: resolvedSchool,
        organizingDepartment: resolvedDeptId,
        organizingDepartmentName: resolvedDeptName,
        coOrganizingSchools: coOrganizingSchools || [],
        isCentralDSW: Boolean(isCentralDSW),
        organizer: req.user!._id,
        facultyCoordinator: facultyCoordinator || req.user!._id,
        targetAudience: targetAudience?.trim(),
        contactEmail: contactEmail?.trim() || req.user?.email,
        contactPhone: contactPhone?.trim() || req.user?.phone,
        supportingDocuments: supportingDocuments || [],
        bannerUrl: bannerUrl || 'https://images.unsplash.com/photo-1540575467063-178a50c2df87?w=1200&auto=format&fit=crop&q=80',
        objectives: objectives?.trim(),
        rulesAndRegulations: rulesAndRegulations?.trim(),
        proposedDate: new Date(proposedDate),
        startDate: startDate ? new Date(startDate) : new Date(proposedDate),
        endDate: endDate ? new Date(endDate) : new Date(proposedDate),
        startTime: startTime || reportingTime || '09:00 AM',
        endTime: endTime || '05:00 PM',
        registrationOpenDate: registrationOpenDate ? new Date(registrationOpenDate) : undefined,
        registrationCloseDate: registrationCloseDate ? new Date(registrationCloseDate) : undefined,
        venue: venue.trim(),
        venueType: venueType || 'CAMPUS',
        onlinePlatformUrl: onlinePlatformUrl?.trim(),
        alternativeVenue: alternativeVenue?.trim(),
        durationMinutes: durationMinutes ? Number(durationMinutes) : 180,
        reportingTime: reportingTime || startTime || '09:00 AM',
        rounds: rounds && rounds.length > 0 ? rounds : [{ roundNumber: 1, name: 'Main Round', date: new Date(proposedDate), venue: venue.trim() }],
        participationType: participationType || 'INDIVIDUAL',
        minTeamSize: minTeamSize ? Number(minTeamSize) : 1,
        maxTeamSize: maxTeamSize ? Number(maxTeamSize) : 1,
        maxRegistrations: maxRegistrations ? Number(maxRegistrations) : 100,
        maxTeams: maxTeams ? Number(maxTeams) : undefined,
        eligibleSchools: eligibleSchools || [],
        eligibleProgrammes: eligibleProgrammes || [],
        eligibleSemesters: eligibleSemesters || [],
        eligibilityConditions: eligibilityConditions?.trim(),
        registrationFee: registrationFee ? Number(registrationFee) : 0,
        participantRequirements: participantRequirements?.trim(),
        requiredDocuments: requiredDocuments || [],
        customFields: customFields || [],
        requiredFacultyCount: requiredFacultyCount ? Number(requiredFacultyCount) : 2,
        requiredVolunteersCount: requiredVolunteersCount ? Number(requiredVolunteersCount) : 5,
        equipment: equipment || [],
        venueResources: venueResources || [],
        budgetProposal: parsedBudget,
        prizeDetails: prizeDetails || {
          winner: '₹10,000 + Trophy + Certificate',
          firstRunnerUp: '₹5,000 + Trophy + Certificate',
          secondRunnerUp: '₹2,500 + Medal + Certificate',
        },
        sponsorshipInfo: sponsorshipInfo?.trim(),
        creatorRoleAtSubmission: dynamicChain.origin,
        creatorDesignation: req.user?.designation || dynamicChain.origin,
        approvalChain: submitForReview ? dynamicChain.chain : [],
        currentStageIndex: 0,
        currentAssignedApprover: submitForReview ? dynamicChain.firstApproverId : undefined,
        revisionRound: 1,
        finalDecision: submitForReview && dynamicChain.chain.length === 0 ? 'FINAL_APPROVED' : 'PENDING',
        currentApprovalLevel: initialLevel,
        returnedFromLevel: null,
        status: initialStatus,
        isPublished: false,
        submissionRemarks: submissionRemarks?.trim(),
        vcApproval:
          submitForReview && dynamicChain.origin === 'VC'
            ? {
                approvedBy: req.user!._id,
                approvedAt: new Date(),
                remarks: 'Created and final approved directly by Vice Chancellor',
              }
            : undefined,
        approvalAuditTrail: [],
      });

      const proposalNum = `PROP-${new Date().getFullYear()}-${competition._id.toString().slice(-6).toUpperCase()}`;
      competition.proposalCode = proposalNum;

      await recordApprovalTransition({
        competition,
        approverId: req.user!._id,
        approverName: req.user!.name,
        approverRole: dynamicChain.origin,
        approvalLevel: dynamicChain.origin === 'VC' ? ApprovalLevel.VC : ApprovalLevel.NONE,
        decision: submitForReview ? 'SUBMITTED' : 'DRAFT_CREATED',
        previousStatus: CompetitionStatus.DRAFT,
        newStatus: initialStatus,
        comments: submitForReview
          ? submissionRemarks || `Submitted by ${dynamicChain.origin} (${req.user!.name})`
          : 'Draft saved',
        actionLabel: submitForReview ? `SUBMITTED_BY_${dynamicChain.origin}` : 'DRAFT_CREATED',
        currentApprovalLevel: initialLevel,
        returnedFromLevel: null,
      });

      await competition.save();

      await CompetitionProposalVersion.create({
        competitionId: competition._id,
        versionNumber: 1,
        changesSummary: 'Initial proposal creation',
        snapshotData: competition.toObject(),
        modifiedBy: req.user!._id,
      });

      await logAudit({
        user: req.user!._id,
        userName: req.user!.name,
        role: req.user!.roles[0],
        action: 'CREATE_COMPETITION_PROPOSAL',
        resourceType: 'COMPETITION',
        resourceId: competition._id.toString(),
        newState: { status: initialStatus, level: initialLevel, origin: dynamicChain.origin },
        ipAddress: req.ip,
      });

      if (submitForReview && initialLevel !== ApprovalLevel.NONE) {
        await notifyTargetLevelApprovers(
          initialLevel,
          competition,
          `New Proposal Awaiting ${initialLevel} Approval`,
          `"${competition.title}" (${competition.code}) submitted by ${req.user!.name} requires ${initialLevel} review.`
        );
        await sendNotification({
          recipient: req.user!._id,
          title: 'Proposal Submitted Successfully',
          message: `Your proposal "${competition.title}" has been routed to ${initialLevel} for approval.`,
          type: 'SUCCESS',
          actionUrl: `/competitions/${competition._id}`,
        });
      }

      res.status(201).json({
        success: true,
        message: submitForReview
          ? dynamicChain.origin === 'VC'
            ? 'Competition created and Vice Chancellor approved. Ready to publish!'
            : `Proposal submitted and routed to ${initialLevel} for approval.`
          : 'Draft proposal saved successfully.',
        data: competition,
      });
    } catch (error: any) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

// PUT /api/competitions/:id - Edit draft or changes-requested proposal
router.put('/:id', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const competition = await Competition.findById(req.params.id);
    if (!competition) {
      res.status(404).json({ success: false, message: 'Competition not found.' });
      return;
    }

    const isDSW = isDswRole(req.userRoles || []);
    const isOrganizer = competition.organizer.toString() === req.user!._id.toString();

    if (!isDSW && !isOrganizer) {
      res.status(403).json({ success: false, message: 'Only the proposal creator or DSW can edit this competition.' });
      return;
    }

    const editableStatuses = [
      CompetitionStatus.DRAFT,
      CompetitionStatus.CHANGES_REQUESTED,
      CompetitionStatus.REVISION_REQUIRED,
      CompetitionStatus.RETURNED_BY_CULTURAL,
      CompetitionStatus.RETURNED_BY_HOD,
      CompetitionStatus.RETURNED_BY_HOS,
      CompetitionStatus.RETURNED_BY_ADMIN_OFFICE,
      CompetitionStatus.RETURNED_BY_DSW,
      CompetitionStatus.RETURNED_BY_VC,
    ];
    if (!isDSW && !editableStatuses.includes(competition.status)) {
      res.status(400).json({
        success: false,
        message: `Cannot edit proposal while status is ${competition.status}.`,
      });
      return;
    }

    const updatableFields = [
      'title', 'description', 'category', 'competitionType', 'scope', 'organizingSchool',
      'organizingDepartment', 'organizingDepartmentName', 'coOrganizingSchools',
      'facultyCoordinator', 'centralCoordinator', 'bannerUrl', 'objectives', 'rulesAndRegulations',
      'proposedDate', 'startDate', 'endDate', 'startTime', 'endTime',
      'registrationOpenDate', 'registrationCloseDate', 'venue', 'venueType', 'onlinePlatformUrl',
      'alternativeVenue', 'durationMinutes', 'reportingTime', 'rounds',
      'participationType', 'minTeamSize', 'maxTeamSize', 'maxRegistrations', 'maxTeams',
      'eligibleSchools', 'eligibleProgrammes', 'eligibleSemesters', 'eligibilityConditions',
      'targetAudience', 'contactEmail', 'contactPhone', 'registrationFee', 'participantRequirements',
      'requiredDocuments', 'supportingDocuments', 'customFields', 'requiredFacultyCount',
      'requiredVolunteersCount', 'equipment', 'venueResources', 'budgetProposal', 'prizeDetails', 'sponsorshipInfo',
    ];

    updatableFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        if (field === 'budgetProposal') {
          competition.budgetProposal =
            typeof req.body.budgetProposal === 'object' && req.body.budgetProposal !== null
              ? Number(req.body.budgetProposal.totalEstimatedBudget || req.body.budgetProposal.amount || 0) || 0
              : Number(req.body.budgetProposal) || 0;
        } else {
          (competition as any)[field] = req.body[field];
        }
      }
    });

    const isResubmit =
      Boolean(req.body.resubmit) &&
      [
        CompetitionStatus.CHANGES_REQUESTED,
        CompetitionStatus.REVISION_REQUIRED,
        CompetitionStatus.RETURNED_BY_CULTURAL,
        CompetitionStatus.RETURNED_BY_HOD,
        CompetitionStatus.RETURNED_BY_HOS,
        CompetitionStatus.RETURNED_BY_ADMIN_OFFICE,
        CompetitionStatus.RETURNED_BY_DSW,
        CompetitionStatus.RETURNED_BY_VC,
      ].includes(competition.status);

    if (isResubmit) {
      const prevStatus = competition.status;
      // Section 7: Preserve previous approval history, revalidate, and restart approval sequence from the first required authority
      const creatorUserDoc = await User.findById(competition.organizer).select('roles school departmentId designation').lean();
      const dynamicChain = await generateDynamicApprovalChain({
        roles: (creatorUserDoc?.roles as UserRole[]) || req.userRoles || [],
        schoolId: competition.organizingSchool || creatorUserDoc?.school,
        departmentId: competition.organizingDepartment || creatorUserDoc?.departmentId,
      });

      competition.approvalChain = dynamicChain.chain as any;
      competition.currentStageIndex = 0;
      competition.currentAssignedApprover = dynamicChain.firstApproverId;
      competition.revisionRound = (competition.revisionRound || 1) + 1;
      competition.finalDecision = dynamicChain.chain.length === 0 ? 'FINAL_APPROVED' : 'PENDING';
      competition.status = dynamicChain.firstStatus;
      competition.currentApprovalLevel = dynamicChain.firstLevel;
      competition.returnedFromLevel = null;

      await recordApprovalTransition({
        competition,
        approverId: req.user!._id,
        approverName: req.user!.name,
        approverRole: req.user!.roles[0],
        approvalLevel: ApprovalLevel.NONE,
        decision: 'RESUBMITTED',
        previousStatus: prevStatus,
        newStatus: dynamicChain.firstStatus,
        comments: req.body.resubmissionNotes || `Revision Round ${competition.revisionRound}: Addressed requested revisions and restarted approval chain from ${dynamicChain.firstLevel}.`,
        actionLabel: `RESUBMITTED_TO_${dynamicChain.firstLevel}`,
        currentApprovalLevel: dynamicChain.firstLevel,
        returnedFromLevel: null,
      });

      if (dynamicChain.firstLevel !== ApprovalLevel.NONE) {
        await notifyTargetLevelApprovers(
          dynamicChain.firstLevel,
          competition,
          `Resubmitted Proposal Awaiting ${dynamicChain.firstLevel} Review`,
          `"${competition.title}" was revised by ${req.user!.name} and restarted from ${dynamicChain.firstLevel}.`
        );
      }
    }

    await competition.save();

    const versionCount = await CompetitionProposalVersion.countDocuments({ competitionId: competition._id });
    await CompetitionProposalVersion.create({
      competitionId: competition._id,
      versionNumber: versionCount + 1,
      changesSummary: req.body.changesSummary || (isResubmit ? 'Resubmitted after modifications' : 'Updated proposal details'),
      snapshotData: competition.toObject(),
      modifiedBy: req.user!._id,
    });

    res.json({ success: true, message: isResubmit ? 'Proposal resubmitted successfully.' : 'Competition updated successfully.', data: competition });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/competitions/:id/submit - Submit draft or changes-requested proposal into hierarchy
router.post('/:id/submit', authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const competition = await Competition.findById(req.params.id);
    if (!competition) {
      res.status(404).json({ success: false, message: 'Competition not found.' });
      return;
    }

    const isCreator = competition.organizer.toString() === req.user!._id.toString();
    if (!isCreator && !isDswRole(req.userRoles || [])) {
      res.status(403).json({ success: false, message: 'Only the proposal creator can submit this proposal.' });
      return;
    }

    const submittable = [
      CompetitionStatus.DRAFT,
      CompetitionStatus.CHANGES_REQUESTED,
      CompetitionStatus.REVISION_REQUIRED,
      CompetitionStatus.RETURNED_BY_CULTURAL,
      CompetitionStatus.RETURNED_BY_HOD,
      CompetitionStatus.RETURNED_BY_HOS,
      CompetitionStatus.RETURNED_BY_ADMIN_OFFICE,
      CompetitionStatus.RETURNED_BY_DSW,
      CompetitionStatus.RETURNED_BY_VC,
    ];
    if (!submittable.includes(competition.status)) {
      res.status(400).json({
        success: false,
        message: `Cannot submit proposal in ${competition.status} status.`,
      });
      return;
    }

    const previousStatus = competition.status;
    const isResubmission = [
      CompetitionStatus.CHANGES_REQUESTED,
      CompetitionStatus.REVISION_REQUIRED,
      CompetitionStatus.RETURNED_BY_CULTURAL,
      CompetitionStatus.RETURNED_BY_HOD,
      CompetitionStatus.RETURNED_BY_HOS,
      CompetitionStatus.RETURNED_BY_ADMIN_OFFICE,
      CompetitionStatus.RETURNED_BY_DSW,
      CompetitionStatus.RETURNED_BY_VC,
    ].includes(previousStatus);

    const dynamicChain = await generateDynamicApprovalChain({
      roles: req.userRoles || [],
      schoolId: competition.organizingSchool,
      departmentId: competition.organizingDepartment,
    });
    const targetLevel = dynamicChain.firstLevel;
    const newStatus = dynamicChain.firstStatus;

    competition.creatorRoleAtSubmission = dynamicChain.origin;
    competition.creatorDesignation = req.user?.designation || dynamicChain.origin;
    competition.approvalChain = dynamicChain.chain as any;
    competition.currentStageIndex = 0;
    competition.currentAssignedApprover = dynamicChain.firstApproverId;
    if (isResubmission) {
      competition.revisionRound = (competition.revisionRound || 1) + 1;
    }
    competition.finalDecision = dynamicChain.chain.length === 0 ? 'FINAL_APPROVED' : 'PENDING';
    competition.status = newStatus;
    competition.currentApprovalLevel = targetLevel;
    competition.returnedFromLevel = null;
    competition.submissionRemarks = req.body.remarks || competition.submissionRemarks || 'Submitted for review';

    await recordApprovalTransition({
      competition,
      approverId: req.user!._id,
      approverName: req.user!.name,
      approverRole: dynamicChain.origin,
      approvalLevel: dynamicChain.origin === 'VC' ? ApprovalLevel.VC : ApprovalLevel.NONE,
      decision: isResubmission ? 'RESUBMITTED' : 'SUBMITTED',
      previousStatus,
      newStatus,
      comments: competition.submissionRemarks,
      actionLabel: isResubmission ? `RESUBMITTED_TO_${targetLevel}` : `SUBMITTED_TO_${targetLevel}`,
      currentApprovalLevel: targetLevel,
      returnedFromLevel: null,
    });

    await competition.save();

    if (targetLevel !== ApprovalLevel.NONE) {
      await notifyTargetLevelApprovers(
        targetLevel,
        competition,
        `Proposal Pending ${targetLevel} Approval`,
        `"${competition.title}" (${competition.code}) has been submitted by ${req.user!.name} for ${targetLevel} review.`
      );
      await sendNotification({
        recipient: req.user!._id,
        title: isResubmission ? 'Proposal Resubmitted' : 'Proposal Submitted',
        message: `"${competition.title}" has been forwarded to ${targetLevel} for approval.`,
        type: 'SUCCESS',
        actionUrl: `/competitions/${competition._id}`,
      });
    }

    res.json({
      success: true,
      message: targetLevel === ApprovalLevel.NONE ? 'Proposal approved by DSW.' : `Proposal submitted to ${targetLevel} for review.`,
      data: competition,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

/**
 * Shared hierarchical review handler enforcing level guards, organizational boundaries,
 * self-approval prevention, audit logging, and notification cascading.
 */
async function processLevelReview(
  req: AuthRequest,
  res: Response,
  level: ApprovalLevel.CULTURAL | ApprovalLevel.HOD | ApprovalLevel.HOS | ApprovalLevel.ADMIN_OFFICE | ApprovalLevel.DSW | ApprovalLevel.VC
): Promise<void> {
  try {
    const rawAction = req.body.action;
    const action = rawAction === 'REVISION_REQUIRED' ? 'CHANGES_REQUESTED' : rawAction;
    const remarks = (req.body.remarks || req.body.comments || '').trim();
    const { centralCoordinatorId } = req.body;

    if (!['APPROVE', 'REJECT', 'CHANGES_REQUESTED'].includes(action)) {
      res.status(400).json({
        success: false,
        message: 'Action must be APPROVE, CHANGES_REQUESTED (or REVISION_REQUIRED), or REJECT.',
      });
      return;
    }

    if ((action === 'REJECT' || action === 'CHANGES_REQUESTED') && remarks.length < 5) {
      res.status(400).json({
        success: false,
        message: 'Detailed comments (at least 5 characters) are mandatory when rejecting or requesting modifications.',
      });
      return;
    }

    const competition = await Competition.findById(req.params.id);
    if (!competition) {
      res.status(404).json({ success: false, message: 'Competition not found.' });
      return;
    }

    // 1. Self-approval guard (no level other than VC final authority can approve their own proposal)
    if (level !== ApprovalLevel.VC && competition.organizer.toString() === req.user!._id.toString()) {
      res.status(403).json({
        success: false,
        message: 'Authority violation: You cannot approve or review your own competition proposal.',
      });
      return;
    }

    // 2. Organizational boundary guard
    if (level === ApprovalLevel.CULTURAL) {
      if (
        req.user?.school &&
        competition.organizingSchool &&
        req.user.school.toString() !== competition.organizingSchool.toString()
      ) {
        res.status(403).json({
          success: false,
          message: 'School scope violation: Cultural Coordinator can only review proposals for their assigned school.',
        });
        return;
      }
    } else if (level === ApprovalLevel.HOD) {
      const sameDeptId =
        req.user?.departmentId &&
        competition.organizingDepartment &&
        req.user.departmentId.toString() === competition.organizingDepartment.toString();
      const sameDeptName =
        req.user?.school &&
        competition.organizingSchool &&
        req.user.school.toString() === competition.organizingSchool.toString() &&
        req.user?.department &&
        competition.organizingDepartmentName === req.user.department;

      if (!sameDeptId && !sameDeptName) {
        res.status(403).json({
          success: false,
          message: 'Department scope violation: You can only review proposals belonging to your department.',
        });
        return;
      }
    } else if (level === ApprovalLevel.HOS) {
      if (
        !req.user?.school ||
        !competition.organizingSchool ||
        req.user.school.toString() !== competition.organizingSchool.toString()
      ) {
        res.status(403).json({
          success: false,
          message: 'School scope violation: You can only review proposals belonging to your school.',
        });
        return;
      }
    }

    // 3. Stage / level guard & strict sequential validation against stored approvalChain
    const creatorOrigin = competition.creatorRoleAtSubmission || 'FACULTY';
    const hasCulturalApproval = Boolean(competition.culturalApproval?.approvedBy) || ['CULTURAL', 'HOD', 'HOS', 'ADMIN_OFFICE', 'DSW', 'VC'].includes(creatorOrigin);
    const hasHodApproval = Boolean(competition.hodApproval?.approvedBy) || ['HOD', 'HOS', 'ADMIN_OFFICE', 'DSW', 'VC'].includes(creatorOrigin);
    const hasHosApproval = Boolean(competition.hosApproval?.approvedBy) || ['HOS', 'ADMIN_OFFICE', 'DSW', 'VC'].includes(creatorOrigin);
    const hasAdminOfficeApproval = Boolean(competition.adminOfficeApproval?.approvedBy) || ['ADMIN_OFFICE', 'DSW', 'VC'].includes(creatorOrigin);
    const hasDswApproval = Boolean(competition.dswApproval?.approvedBy) || ['DSW', 'VC'].includes(creatorOrigin);

    const hasChainSnapshot = Array.isArray(competition.approvalChain) && competition.approvalChain.length > 0;
    const currentStageFromChain = hasChainSnapshot ? competition.approvalChain[competition.currentStageIndex || 0] : undefined;
    const chainMatchesLevel = !hasChainSnapshot || (currentStageFromChain?.level === level && currentStageFromChain?.status === 'PENDING');

    const allowedAtLevel: Record<string, boolean> = {
      [ApprovalLevel.CULTURAL]:
        chainMatchesLevel &&
        (competition.currentApprovalLevel === ApprovalLevel.CULTURAL ||
          competition.status === CompetitionStatus.PENDING_CULTURAL_APPROVAL),
      [ApprovalLevel.HOD]:
        chainMatchesLevel &&
        hasCulturalApproval &&
        (competition.currentApprovalLevel === ApprovalLevel.HOD ||
          [CompetitionStatus.PENDING_HOD_APPROVAL, CompetitionStatus.SUBMITTED_TO_HOD].includes(competition.status)),
      [ApprovalLevel.HOS]:
        chainMatchesLevel &&
        hasCulturalApproval &&
        hasHodApproval &&
        (competition.currentApprovalLevel === ApprovalLevel.HOS ||
          competition.status === CompetitionStatus.PENDING_HOS_APPROVAL),
      [ApprovalLevel.ADMIN_OFFICE]:
        chainMatchesLevel &&
        hasCulturalApproval &&
        hasHodApproval &&
        hasHosApproval &&
        (competition.currentApprovalLevel === ApprovalLevel.ADMIN_OFFICE ||
          competition.status === CompetitionStatus.PENDING_ADMIN_OFFICE_APPROVAL),
      [ApprovalLevel.DSW]:
        chainMatchesLevel &&
        hasCulturalApproval &&
        hasHodApproval &&
        hasHosApproval &&
        hasAdminOfficeApproval &&
        (competition.currentApprovalLevel === ApprovalLevel.DSW ||
          [
            CompetitionStatus.PENDING_DSW_APPROVAL,
            CompetitionStatus.SUBMITTED,
            CompetitionStatus.UNDER_REVIEW,
            CompetitionStatus.RESUBMITTED,
          ].includes(competition.status)),
      [ApprovalLevel.VC]:
        chainMatchesLevel &&
        hasCulturalApproval &&
        hasHodApproval &&
        hasHosApproval &&
        hasAdminOfficeApproval &&
        hasDswApproval &&
        (competition.currentApprovalLevel === ApprovalLevel.VC ||
          competition.status === CompetitionStatus.PENDING_VC_APPROVAL),
    };

    if (!allowedAtLevel[level]) {
      res.status(400).json({
        success: false,
        message: `Proposal is currently at ${competition.currentApprovalLevel || competition.status} stage and cannot bypass earlier approvals to be reviewed at ${level}.`,
      });
      return;
    }

    const previousStatus = competition.status;
    let newStatus: CompetitionStatus;
    let nextLevel: ApprovalLevel = ApprovalLevel.NONE;
    let returnedFrom: ApprovalLevel | null = null;
    const now = new Date();

    if (action === 'APPROVE') {
      if (level === ApprovalLevel.CULTURAL) {
        newStatus = CompetitionStatus.PENDING_HOD_APPROVAL;
        nextLevel = ApprovalLevel.HOD;
        competition.culturalApproval = {
          approvedBy: req.user!._id,
          approvedAt: now,
          remarks: remarks || 'Endorsed by Cultural Coordinator',
        };
        competition.culturalRemarks = remarks || 'Endorsed by Cultural Coordinator';
      } else if (level === ApprovalLevel.HOD) {
        newStatus = CompetitionStatus.PENDING_HOS_APPROVAL;
        nextLevel = ApprovalLevel.HOS;
        competition.hodApproval = {
          approvedBy: req.user!._id,
          approvedAt: now,
          remarks: remarks || 'Approved by HOD',
        };
        competition.hodRemarks = remarks || 'Approved by HOD';
      } else if (level === ApprovalLevel.HOS) {
        newStatus = CompetitionStatus.PENDING_ADMIN_OFFICE_APPROVAL;
        nextLevel = ApprovalLevel.ADMIN_OFFICE;
        competition.hosApproval = {
          approvedBy: req.user!._id,
          approvedAt: now,
          remarks: remarks || 'Approved by HOS',
        };
        competition.hosRemarks = remarks || 'Approved by HOS';
      } else if (level === ApprovalLevel.ADMIN_OFFICE) {
        newStatus = CompetitionStatus.PENDING_DSW_APPROVAL;
        nextLevel = ApprovalLevel.DSW;
        competition.adminOfficeApproval = {
          approvedBy: req.user!._id,
          approvedAt: now,
          remarks: remarks || 'Approved by Administrative Office',
        };
        competition.adminOfficeRemarks = remarks || 'Approved by Administrative Office';
      } else if (level === ApprovalLevel.DSW) {
        newStatus = CompetitionStatus.PENDING_VC_APPROVAL;
        nextLevel = ApprovalLevel.VC;
        competition.dswApproval = {
          approvedBy: req.user!._id,
          approvedAt: now,
          remarks: remarks || 'Approved by DSW',
        };
        competition.dswRemarks = remarks || 'Approved by DSW';
        if (centralCoordinatorId) {
          competition.centralCoordinator = centralCoordinatorId;
        }
      } else {
        nextLevel = ApprovalLevel.NONE;
        competition.vcApproval = {
          approvedBy: req.user!._id,
          approvedAt: now,
          remarks: remarks || 'Final approval granted by Vice Chancellor',
        };
        competition.vcRemarks = remarks || 'Final approval granted by Vice Chancellor';
        competition.finalDecision = 'FINAL_APPROVED';
        competition.isPublished = true;
        competition.publishedAt = now;
        newStatus = computeEffectiveStatus(competition);
      }
    } else if (action === 'REJECT') {
      const rejectStatusByLevel: Record<string, CompetitionStatus> = {
        [ApprovalLevel.CULTURAL]: CompetitionStatus.REJECTED_BY_CULTURAL,
        [ApprovalLevel.HOD]: CompetitionStatus.REJECTED_BY_HOD,
        [ApprovalLevel.HOS]: CompetitionStatus.REJECTED_BY_HOS,
        [ApprovalLevel.ADMIN_OFFICE]: CompetitionStatus.REJECTED_BY_ADMIN_OFFICE,
        [ApprovalLevel.DSW]: CompetitionStatus.REJECTED_BY_DSW,
        [ApprovalLevel.VC]: CompetitionStatus.REJECTED_BY_VC,
      };
      newStatus = rejectStatusByLevel[level] || CompetitionStatus.REJECTED;
      nextLevel = ApprovalLevel.NONE;
      competition.rejectionReason = remarks;
      competition.finalDecision = 'REJECTED';
    } else {
      const returnStatusByLevel: Record<string, CompetitionStatus> = {
        [ApprovalLevel.CULTURAL]: CompetitionStatus.RETURNED_BY_CULTURAL,
        [ApprovalLevel.HOD]: CompetitionStatus.RETURNED_BY_HOD,
        [ApprovalLevel.HOS]: CompetitionStatus.RETURNED_BY_HOS,
        [ApprovalLevel.ADMIN_OFFICE]: CompetitionStatus.RETURNED_BY_ADMIN_OFFICE,
        [ApprovalLevel.DSW]: CompetitionStatus.RETURNED_BY_DSW,
        [ApprovalLevel.VC]: CompetitionStatus.RETURNED_BY_VC,
      };
      newStatus = returnStatusByLevel[level] || CompetitionStatus.CHANGES_REQUESTED;
      nextLevel = ApprovalLevel.NONE;
      returnedFrom = level;
      competition.revisionNotes = remarks;
      competition.finalDecision = 'PENDING';
    }

    // Update dynamic approvalChain snapshot stages
    let nextStageIndex = competition.currentStageIndex || 0;
    let nextAssignedApprover: any = undefined;
    if (hasChainSnapshot) {
      const idx = competition.currentStageIndex || 0;
      const stage = competition.approvalChain[idx];
      if (stage && stage.level === level) {
        stage.status = action === 'APPROVE' ? 'APPROVED' : action === 'REJECT' ? 'REJECTED' : 'REVISION_REQUESTED';
        stage.decisionBy = req.user!._id as any;
        stage.decisionByName = req.user!.name;
        stage.decisionByDesignation = req.user?.designation || level;
        stage.decisionAt = now;
        stage.comments = remarks || stage.status;

        if (action === 'APPROVE' && idx + 1 < competition.approvalChain.length) {
          competition.approvalChain[idx + 1].status = 'PENDING';
          nextStageIndex = idx + 1;
          nextAssignedApprover = competition.approvalChain[idx + 1].assignedApproverId;
        }
      }
    }

    // Atomic concurrency-safe transition: prevents duplicate/simultaneous conflicting decisions
    const atomicLock = await Competition.findOneAndUpdate(
      {
        _id: competition._id,
        status: previousStatus,
      },
      {
        $set: {
          status: newStatus,
          currentApprovalLevel: nextLevel,
          returnedFromLevel: returnedFrom,
          currentStageIndex: nextStageIndex,
          currentAssignedApprover: nextAssignedApprover,
          finalDecision: competition.finalDecision,
          isPublished: competition.isPublished,
          publishedAt: competition.publishedAt,
          approvalChain: competition.approvalChain,
          culturalApproval: competition.culturalApproval,
          hodApproval: competition.hodApproval,
          hosApproval: competition.hosApproval,
          adminOfficeApproval: competition.adminOfficeApproval,
          dswApproval: competition.dswApproval,
          vcApproval: competition.vcApproval,
          culturalRemarks: competition.culturalRemarks,
          hodRemarks: competition.hodRemarks,
          hosRemarks: competition.hosRemarks,
          adminOfficeRemarks: competition.adminOfficeRemarks,
          dswRemarks: competition.dswRemarks,
          vcRemarks: competition.vcRemarks,
          rejectionReason: competition.rejectionReason,
          revisionNotes: competition.revisionNotes,
          centralCoordinator: competition.centralCoordinator,
        },
      },
      { new: true }
    );

    if (!atomicLock) {
      res.status(409).json({
        success: false,
        message: 'Concurrency conflict: This approval stage has already been processed by another request.',
      });
      return;
    }

    competition.status = newStatus;
    competition.currentApprovalLevel = nextLevel;
    competition.returnedFromLevel = returnedFrom;
    competition.currentStageIndex = nextStageIndex;
    competition.currentAssignedApprover = nextAssignedApprover;

    await recordApprovalTransition({
      competition,
      approverId: req.user!._id,
      approverName: req.user!.name,
      approverRole: level,
      approvalLevel: level,
      decision: action === 'APPROVE' ? 'APPROVED' : action === 'REJECT' ? 'REJECTED' : 'CHANGES_REQUESTED',
      previousStatus,
      newStatus,
      comments: remarks,
      actionLabel: `${level}_${action}`,
      currentApprovalLevel: nextLevel,
      returnedFromLevel: returnedFrom,
    });

    await competition.save();

    await logAudit({
      user: req.user!._id,
      userName: req.user!.name,
      role: level,
      action: `${level}_REVIEW_${action}`,
      resourceType: 'COMPETITION',
      resourceId: competition._id.toString(),
      previousState: { status: previousStatus },
      newState: { status: newStatus, currentApprovalLevel: nextLevel },
      remarks,
      ipAddress: req.ip,
    });

    // Notify Creator
    const creatorMsg =
      action === 'APPROVE'
        ? nextLevel !== ApprovalLevel.NONE
          ? `"${competition.title}" was approved by ${level} (${req.user!.name}) and forwarded to ${nextLevel}.`
          : `"${competition.title}" received FINAL APPROVAL from DSW (${req.user!.name}) and is ready to publish!`
        : action === 'REJECT'
        ? `"${competition.title}" was rejected by ${level} (${req.user!.name}): ${remarks}`
        : `Modifications were requested on "${competition.title}" by ${level} (${req.user!.name}): ${remarks}`;

    await sendNotification({
      recipient: competition.organizer,
      title: `Proposal ${action === 'APPROVE' ? 'Approved' : action === 'REJECT' ? 'Rejected' : 'Returned'} (${level})`,
      message: creatorMsg,
      type: action === 'APPROVE' ? 'SUCCESS' : action === 'REJECT' ? 'ALERT' : 'WARNING',
      actionUrl: `/competitions/${competition._id}`,
    });

    // Send email notification to creator (non-blocking; failures logged to EmailLog)
    const creatorUser = await User.findById(competition.organizer).select('email name').lean();
    if (creatorUser?.email) {
      sendProposalWorkflowEmail({
        to: creatorUser.email,
        recipientUser: competition.organizer,
        recipientName: creatorUser.name,
        proposalId: competition._id.toString(),
        proposalCode: competition.proposalCode || competition.code,
        proposalTitle: competition.title,
        currentStatus: newStatus,
        actionRequired:
          action === 'APPROVE'
            ? nextLevel !== ApprovalLevel.NONE
              ? `Forwarded to ${nextLevel}`
              : 'Final Approved by Vice Chancellor'
            : action === 'REJECT'
            ? `Rejected by ${level}`
            : `Modifications Requested by ${level}`,
        remarks,
        emailType: `PROPOSAL_${level}_${action}`,
      }).catch(() => {});
    }

    // Notify Next Approver if forwarded
    if (action === 'APPROVE' && nextLevel !== ApprovalLevel.NONE) {
      await notifyTargetLevelApprovers(
        nextLevel,
        competition,
        `Proposal Forwarded by ${level} for ${nextLevel} Approval`,
        `"${competition.title}" (${competition.code}) was endorsed by ${level} and awaits your review.`,
        remarks
      );
    }

    // If VC granted final approval, notify HOD, Admin Office & DSW
    if (action === 'APPROVE' && level === ApprovalLevel.VC) {
      await notifyDepartmentHods(
        competition.organizingDepartment,
        competition.organizingSchool,
        'Department Proposal Final Approved by VC',
        `"${competition.title}" has received final Vice Chancellor approval.`,
        `/competitions/${competition._id}`,
        'SUCCESS'
      );
      await broadcastToRoles(
        [UserRole.ADMIN_OFFICE, UserRole.DSW_ADMIN],
        'Proposal Final Approved by Vice Chancellor',
        `"${competition.title}" received FINAL APPROVAL from Vice Chancellor and is ready for publication.`,
        `/competitions/${competition._id}`,
        'SUCCESS'
      );
    }

    res.json({
      success: true,
      message:
        action === 'APPROVE'
          ? nextLevel !== ApprovalLevel.NONE
            ? `Proposal approved by ${level} and forwarded to ${nextLevel}.`
            : 'Proposal granted final DSW approval!'
          : action === 'REJECT'
          ? `Proposal rejected by ${level}.`
          : `Modification request sent back to proposer by ${level}.`,
      data: competition,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
}

// POST /api/competitions/:id/cultural-review - Cultural Coordinator Review Endpoint
router.post(
  '/:id/cultural-review',
  authenticate,
  requireExactRoles(UserRole.CULTURAL_COORDINATOR),
  async (req: AuthRequest, res: Response) => processLevelReview(req, res, ApprovalLevel.CULTURAL)
);

// POST /api/competitions/:id/hod-review - HOD Review Endpoint (Strictly HOD role)
router.post(
  '/:id/hod-review',
  authenticate,
  requireExactRoles(UserRole.HOD),
  async (req: AuthRequest, res: Response) => processLevelReview(req, res, ApprovalLevel.HOD)
);

// POST /api/competitions/:id/hos-review - HOS Review Endpoint (Strictly HOS / School Coordinator)
router.post(
  '/:id/hos-review',
  authenticate,
  requireExactRoles(UserRole.HOS, UserRole.SCHOOL_COORDINATOR),
  async (req: AuthRequest, res: Response) => processLevelReview(req, res, ApprovalLevel.HOS)
);

// POST /api/competitions/:id/admin-office-review - Administrative Office Review Endpoint
router.post(
  '/:id/admin-office-review',
  authenticate,
  requireExactRoles(UserRole.ADMIN_OFFICE),
  async (req: AuthRequest, res: Response) => processLevelReview(req, res, ApprovalLevel.ADMIN_OFFICE)
);

// POST /api/competitions/:id/dsw-review - DSW Review Endpoint (Strictly DSW_ADMIN)
router.post(
  '/:id/dsw-review',
  authenticate,
  requireExactRoles(UserRole.DSW_ADMIN),
  async (req: AuthRequest, res: Response) => processLevelReview(req, res, ApprovalLevel.DSW)
);

// POST /api/competitions/:id/vc-review - Vice Chancellor Final Review Endpoint
router.post(
  '/:id/vc-review',
  authenticate,
  requireExactRoles(UserRole.VICE_CHANCELLOR, UserRole.SUPER_ADMIN),
  async (req: AuthRequest, res: Response) => processLevelReview(req, res, ApprovalLevel.VC)
);

// POST /api/competitions/:id/review - Backward-compatible DSW Review Endpoint
router.post(
  '/:id/review',
  authenticate,
  requireExactRoles(UserRole.DSW_ADMIN),
  async (req: AuthRequest, res: Response) => processLevelReview(req, res, ApprovalLevel.DSW)
);

// POST /api/competitions/:id/publish - Publish Final Approved Competition
router.post(
  '/:id/publish',
  authenticate,
  requireRoles(UserRole.DSW_ADMIN, UserRole.VICE_CHANCELLOR, UserRole.SUPER_ADMIN),
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const competition = await Competition.findById(req.params.id);
      if (!competition) {
        res.status(404).json({ success: false, message: 'Competition not found.' });
        return;
      }

      if (
        ![
          CompetitionStatus.FINAL_APPROVED,
          CompetitionStatus.APPROVED_BY_DSW,
          CompetitionStatus.APPROVED,
        ].includes(competition.status)
      ) {
        res.status(400).json({
          success: false,
          message: `Only Final Approved competitions can be published. Current status is ${competition.status}.`,
        });
        return;
      }

      const previousStatus = competition.status;
      competition.isPublished = true;
      competition.publishedAt = new Date();
      competition.currentApprovalLevel = ApprovalLevel.NONE;

      // Determine schedule-aware status (PUBLISHED if open date is future, else REGISTRATION_OPEN / CLOSED)
      const effectiveStatus = computeEffectiveStatus(competition);
      competition.status = effectiveStatus;

      await recordApprovalTransition({
        competition,
        approverId: req.user!._id,
        approverName: req.user!.name,
        approverRole: 'DSW',
        approvalLevel: ApprovalLevel.DSW,
        decision: 'PUBLISHED',
        previousStatus,
        newStatus: effectiveStatus,
        comments:
          req.body.remarks ||
          (effectiveStatus === CompetitionStatus.PUBLISHED
            ? 'Competition published as upcoming. Registration will open on scheduled opening date.'
            : 'Competition officially published and registration opened university-wide.'),
        actionLabel: 'COMPETITION_PUBLISHED',
        currentApprovalLevel: ApprovalLevel.NONE,
      });

      await competition.save();

      await logAudit({
        user: req.user!._id,
        userName: req.user!.name,
        role: req.user!.roles[0],
        action: 'PUBLISH_COMPETITION',
        resourceType: 'COMPETITION',
        resourceId: competition._id.toString(),
        previousState: { isPublished: false, status: previousStatus },
        newState: { isPublished: true, status: effectiveStatus },
        ipAddress: req.ip,
      });

      // Notify Students, Creator, Dept HOD, School HOS
      await broadcastToRoles(
        [UserRole.STUDENT],
        effectiveStatus === CompetitionStatus.REGISTRATION_OPEN
          ? `Registration Open: ${competition.title}`
          : `New Upcoming Competition: ${competition.title}`,
        effectiveStatus === CompetitionStatus.REGISTRATION_OPEN
          ? `Registration is now open for ${competition.title}! Check details and register before seats fill up.`
          : `${competition.title} has been published! Registration opens on ${new Date(competition.registrationOpenDate!).toLocaleDateString()}.`,
        `/competitions/${competition._id}`,
        'INFO'
      );

      await broadcastToUsers(
        [competition.organizer, competition.facultyCoordinator],
        'Your Competition is Now Published!',
        `"${competition.title}" is now visible to CT University students (Status: ${effectiveStatus.replace(/_/g, ' ')}).`,
        'SUCCESS',
        `/competitions/${competition._id}`
      );

      await notifyDepartmentHods(
        competition.organizingDepartment,
        competition.organizingSchool,
        'Department Competition Published',
        `"${competition.title}" is live for student visibility.`,
        `/competitions/${competition._id}`,
        'SUCCESS'
      );

      await notifySchoolHos(
        competition.organizingSchool,
        'School Competition Published',
        `"${competition.title}" is live for student visibility.`,
        `/competitions/${competition._id}`,
        'SUCCESS'
      );

      res.json({
        success: true,
        message:
          effectiveStatus === CompetitionStatus.REGISTRATION_OPEN
            ? 'Competition published and registration opened successfully!'
            : effectiveStatus === CompetitionStatus.PUBLISHED
            ? 'Competition published as upcoming; registration remains closed until the scheduled opening date.'
            : 'Competition published (registration closed per deadline/capacity).',
        data: competition,
      });
    } catch (error: any) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

// POST /api/competitions/:id/status - Operational status transitions (IN_PROGRESS, COMPLETED, POSTPONED, CANCELLED)
router.post(
  '/:id/status',
  authenticate,
  requireRoles(
    UserRole.DSW_ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.HOS,
    UserRole.SCHOOL_COORDINATOR,
    UserRole.HOD,
    UserRole.COMPETITION_ORGANIZER
  ),
  async (req: AuthRequest, res: Response): Promise<void> => {
    try {
      const { status, remarks } = req.body;
      const operationalStatuses = [
        CompetitionStatus.IN_PROGRESS,
        CompetitionStatus.COMPLETED,
        CompetitionStatus.POSTPONED,
        CompetitionStatus.CANCELLED,
        CompetitionStatus.REGISTRATION_CLOSED,
        CompetitionStatus.REGISTRATION_OPEN,
      ];

      if (!operationalStatuses.includes(status)) {
        res.status(400).json({
          success: false,
          message: 'Status transition endpoint only supports operational statuses (REGISTRATION_OPEN/CLOSED, IN_PROGRESS, COMPLETED, POSTPONED, CANCELLED).',
        });
        return;
      }

      const competition = await Competition.findById(req.params.id);
      if (!competition) {
        res.status(404).json({ success: false, message: 'Competition not found.' });
        return;
      }

      if (!competition.isPublished && !isDswRole(req.userRoles || [])) {
        res.status(400).json({
          success: false,
          message: 'Cannot change operational status before DSW approval and publication.',
        });
        return;
      }

      const previousStatus = competition.status;
      competition.status = status;

      await recordApprovalTransition({
        competition,
        approverId: req.user!._id,
        approverName: req.user!.name,
        approverRole: req.user!.roles[0],
        approvalLevel: isDswRole(req.userRoles || []) ? ApprovalLevel.DSW : ApprovalLevel.NONE,
        decision: 'STATUS_UPDATED',
        previousStatus,
        newStatus: status,
        comments: remarks || `Status updated from ${previousStatus} to ${status}`,
        actionLabel: `STATUS_CHANGE_TO_${status}`,
        currentApprovalLevel: competition.currentApprovalLevel || ApprovalLevel.NONE,
      });

      await competition.save();

      if (status === CompetitionStatus.CANCELLED || status === CompetitionStatus.POSTPONED) {
        const regs = await Registration.find({ competitionId: competition._id, status: { $ne: RegistrationStatus.CANCELLED } }).select('userId');
        await broadcastToUsers(
          regs.map((r) => r.userId),
          `Event Update: ${competition.title} (${status})`,
          `"${competition.title}" has been marked as ${status}. ${remarks || ''}`,
          'ALERT',
          `/competitions/${competition._id}`
        );
      }

      res.json({ success: true, message: `Status updated to ${status}.`, data: competition });
    } catch (error: any) {
      res.status(500).json({ success: false, message: error.message });
    }
  }
);

// Helper used by registration/other modules if needed
export { syncCompetitionWindowIfNeeded };
export default router;
