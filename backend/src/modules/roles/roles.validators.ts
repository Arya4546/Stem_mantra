import { z } from 'zod';
import { optionalText, requiredText } from '../../shared/utils/schemas';
import { grantsSchema } from '../../shared/permissions/catalogue';

export const roleCreateSchema = z.object({
  name: requiredText(2, 60, 'Name'),
  description: optionalText(200),
  permissions: grantsSchema,
});

export const roleUpdateSchema = z
  .object({
    name: requiredText(2, 60, 'Name').optional(),
    description: optionalText(200),
    permissions: grantsSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export type RoleCreateInput = z.infer<typeof roleCreateSchema>;
export type RoleUpdateInput = z.infer<typeof roleUpdateSchema>;
