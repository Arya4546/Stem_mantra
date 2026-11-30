import { z } from 'zod';
import { pageQuery, requiredText, uuid } from '../../shared/utils/schemas';

const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(150);

export const userListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  roleId: uuid.optional(),
  status: z.enum(['all', 'active', 'invited', 'inactive']).default('all'),
  ...pageQuery,
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const userCreateSchema = z.object({
  email,
  fullName: requiredText(2, 100, 'Name'),
  roleId: uuid,
});

export const userUpdateSchema = z
  .object({
    fullName: requiredText(2, 100, 'Name').optional(),
    roleId: uuid.optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export type UserListQuery = z.infer<typeof userListQuery>;
export type UserCreateInput = z.infer<typeof userCreateSchema>;
export type UserUpdateInput = z.infer<typeof userUpdateSchema>;
