import { Router } from 'express';
import * as service from './users.service';
import { userCreateSchema, userListQuery, userUpdateSchema, type UserListQuery } from './users.validators';
import { validate } from '../../shared/middleware/validate';
import { requirePermission } from '../../shared/middleware/auth';
import { asyncHandler } from '../../shared/utils/async-handler';
import { sendPaginated, sendSuccess } from '../../shared/utils/response';
import { idParam } from '../../shared/utils/schemas';
import { HttpStatus } from '../../shared/errors/app-error';

export const usersAdminRouter = Router();

usersAdminRouter.get(
  '/',
  requirePermission('users.view'),
  validate(userListQuery, 'query'),
  asyncHandler(async (_req, res) => {
    const { items, pagination } = await service.listUsers(res.locals.query as UserListQuery);
    sendPaginated(res, items, pagination);
  }),
);
usersAdminRouter.get(
  '/:id',
  requirePermission('users.view'),
  validate(idParam, 'params'),
  asyncHandler(async (_req, res) => sendSuccess(res, await service.getUser(res.locals.params.id))),
);
usersAdminRouter.post(
  '/',
  requirePermission('users.create'),
  validate(userCreateSchema),
  asyncHandler(async (req, res) => {
    const result = await service.createUser(req, req.body);
    sendSuccess(res, result, result.emailSent ? 'Invitation sent' : 'User created, but the invitation email could not be sent', HttpStatus.CREATED);
  }),
);
usersAdminRouter.patch(
  '/:id',
  requirePermission('users.update'),
  validate(idParam, 'params'),
  validate(userUpdateSchema),
  asyncHandler(async (req, res) => sendSuccess(res, await service.updateUser(req, res.locals.params.id, req.body), 'User updated')),
);
usersAdminRouter.post(
  '/:id/password-link',
  requirePermission('users.update'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => {
    const result = await service.sendPasswordLink(req, res.locals.params.id);
    const what = result.purpose === 'INVITE' ? 'Invitation' : 'Password reset link';
    sendSuccess(res, result, result.emailSent ? `${what} sent` : `${what} created, but the email could not be sent`);
  }),
);
usersAdminRouter.post(
  '/:id/sign-out',
  requirePermission('users.update'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => {
    await service.signOutEverywhere(req, res.locals.params.id);
    sendSuccess(res, null, 'Signed out everywhere');
  }),
);
usersAdminRouter.delete(
  '/:id',
  requirePermission('users.delete'),
  validate(idParam, 'params'),
  asyncHandler(async (req, res) => {
    await service.deleteUser(req, res.locals.params.id);
    sendSuccess(res, null, 'User deleted');
  }),
);
