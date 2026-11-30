import { Router } from 'express';
import * as service from './roles.service';
import { roleCreateSchema, roleUpdateSchema } from './roles.validators';
import { validate } from '../../shared/middleware/validate';
import { requirePermission } from '../../shared/middleware/auth';
import { asyncHandler } from '../../shared/utils/async-handler';
import { sendSuccess } from '../../shared/utils/response';
import { idParam } from '../../shared/utils/schemas';
import { HttpStatus } from '../../shared/errors/app-error';
import { catalogueDto } from '../../shared/permissions/catalogue';

export const rolesAdminRouter = Router();

rolesAdminRouter.get(
  '/catalogue',
  requirePermission('roles.view'),
  asyncHandler(async (_req, res) => sendSuccess(res, catalogueDto())),
);
// Also readable with users.view, so the user list can show and filter by role.
rolesAdminRouter.get(
  '/',
  requirePermission('roles.view', 'users.view'),
  asyncHandler(async (_req, res) => sendSuccess(res, await service.listRoles())),
);
rolesAdminRouter.post(
  '/',
  requirePermission('roles.manage'),
  validate(roleCreateSchema),
  asyncHandler(async (req, res) => sendSuccess(res, await service.createRole(req, req.body), 'Role created', HttpStatus.CREATED)),
);
rolesAdminRouter.patch(
  '/:id',
  requirePermission('roles.manage'),
  validate(idParam, 'params'),
  validate(roleUpdateSchema),
  asyncHandler(async (req, res) => sendSuccess(res, await service.updateRole(req, res.locals.params.id, req.body), 'Role saved')),
);
rolesAdminRouter.delete(
  '/:id',
  requirePermission('roles.manage'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => {
    await service.deleteRole(req, res.locals.params.id);
    sendSuccess(res, null, 'Role deleted');
  }),
);
