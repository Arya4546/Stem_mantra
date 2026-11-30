import type { Access } from '../permissions/catalogue';

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
        fullName: string;
        role: { id: string; name: string; isSuperAdmin: boolean };
        /** Compiled permissions of the user's role (see shared/permissions). */
        access: Access;
      };
    }
  }
}

export {};
