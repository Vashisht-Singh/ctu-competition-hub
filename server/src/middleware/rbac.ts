import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth.js';
import { UserRole } from '../types/enums.js';

export const isVcRole = (roles: UserRole[] = []): boolean =>
  roles.includes(UserRole.VICE_CHANCELLOR) || roles.includes(UserRole.SUPER_ADMIN);

export const isDswRole = (roles: UserRole[] = []): boolean =>
  roles.includes(UserRole.DSW_ADMIN);

export const isAdminOfficeRole = (roles: UserRole[] = []): boolean =>
  roles.includes(UserRole.ADMIN_OFFICE);

export const isTechAdminRole = (roles: UserRole[] = []): boolean =>
  roles.includes(UserRole.TECH_ADMIN);

export const isHosRole = (roles: UserRole[] = []): boolean =>
  roles.includes(UserRole.HOS) || roles.includes(UserRole.SCHOOL_COORDINATOR);

export const isHodRole = (roles: UserRole[] = []): boolean =>
  roles.includes(UserRole.HOD);

export const isCulturalCoordRole = (roles: UserRole[] = []): boolean =>
  roles.includes(UserRole.CULTURAL_COORDINATOR);

export const isFacultyOrCoordRole = (roles: UserRole[] = []): boolean =>
  roles.includes(UserRole.FACULTY) ||
  roles.includes(UserRole.CULTURAL_COORDINATOR) ||
  roles.includes(UserRole.COMPETITION_ORGANIZER);

export const getUserHierarchyOrigin = (
  roles: UserRole[] = []
): 'VC' | 'DSW' | 'ADMIN_OFFICE' | 'HOS' | 'HOD' | 'CULTURAL' | 'FACULTY' | null => {
  if (isVcRole(roles)) return 'VC';
  if (isDswRole(roles)) return 'DSW';
  if (isAdminOfficeRole(roles)) return 'ADMIN_OFFICE';
  if (isHosRole(roles)) return 'HOS';
  if (isHodRole(roles)) return 'HOD';
  if (isCulturalCoordRole(roles)) return 'CULTURAL';
  if (isFacultyOrCoordRole(roles)) return 'FACULTY';
  return null;
};

/**
 * Strict role guard: checks exact role membership without granting hidden bypasses
 * to TECH_ADMIN or VICE_CHANCELLOR.
 */
export const requireRoles = (...allowedRoles: UserRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user || !req.userRoles) {
      res.status(401).json({ success: false, message: 'Unauthorized. Authentication required.' });
      return;
    }

    const hasAllowedRole = req.userRoles.some((role) => allowedRoles.includes(role));
    if (!hasAllowedRole) {
      res.status(403).json({
        success: false,
        message: `Forbidden. Requires one of roles: [${allowedRoles.join(', ')}]`,
      });
      return;
    }

    next();
  };
};

export const requireExactRoles = (...allowedRoles: UserRole[]) => requireRoles(...allowedRoles);

export const requireTechAdmin = requireRoles(UserRole.TECH_ADMIN);

export const requireSchoolAccess = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (!req.user || !req.userRoles) {
    res.status(401).json({ success: false, message: 'Unauthorized.' });
    return;
  }

  if (isDswRole(req.userRoles) || isVcRole(req.userRoles) || isAdminOfficeRole(req.userRoles)) {
    return next();
  }

  const targetSchoolId = req.params.schoolId || req.body.schoolId || req.body.organizingSchool;
  if (!targetSchoolId) {
    return next();
  }

  if (req.user.school && req.user.school.toString() === targetSchoolId.toString()) {
    return next();
  }

  res.status(403).json({
    success: false,
    message: 'Access denied: You are only authorized to manage competitions and coordinators for your own school.',
  });
};
