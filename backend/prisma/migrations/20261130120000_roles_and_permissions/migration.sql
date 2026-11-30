-- Roles & permissions (RBAC + attribute rules). Additive only, so the previous release keeps
-- working during a blue/green switch. users.role (enum) stays for now; drop it in a later release.

-- CreateEnum
CREATE TYPE "PasswordTokenPurpose" AS ENUM ('INVITE', 'RESET');

-- CreateTable
CREATE TABLE "roles" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "description" VARCHAR(200),
    "is_super_admin" BOOLEAN NOT NULL DEFAULT false,
    "permissions" JSONB NOT NULL DEFAULT '{}',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "roles_name_key" ON "roles"("name");

-- Preset roles. Admin and Editor match exactly what the old ADMIN / EDITOR roles could do,
-- so nobody gains or loses access with this release.
INSERT INTO "roles" ("id", "name", "description", "is_super_admin", "permissions", "updated_at") VALUES
('00000000-0000-4000-8000-000000000001', 'Super Admin', 'Full access, including users, roles and the audit log. Cannot be edited.', true, '{}', CURRENT_TIMESTAMP),
('00000000-0000-4000-8000-000000000002', 'Admin', 'All website content and enquiries. No user or role management.', false,
 '{"gallery.view":"all","gallery.create":"all","gallery.update":"all","gallery.delete":"all",
   "clients.view":"all","clients.create":"all","clients.update":"all","clients.delete":"all",
   "testimonials.view":"all","testimonials.create":"all","testimonials.update":"all","testimonials.delete":"all",
   "blog.view":"all","blog.create":"all","blog.update":"all","blog.delete":"all","blog.publish":"all",
   "enquiries.view":"all","enquiries.update":"all","enquiries.delete":"all"}', CURRENT_TIMESTAMP),
('00000000-0000-4000-8000-000000000003', 'Editor', 'Website content (gallery, clients, testimonials, blog). No enquiries.', false,
 '{"gallery.view":"all","gallery.create":"all","gallery.update":"all","gallery.delete":"all",
   "clients.view":"all","clients.create":"all","clients.update":"all","clients.delete":"all",
   "testimonials.view":"all","testimonials.create":"all","testimonials.update":"all","testimonials.delete":"all",
   "blog.view":"all","blog.create":"all","blog.update":"all","blog.delete":"all","blog.publish":"all"}', CURRENT_TIMESTAMP),
('00000000-0000-4000-8000-000000000004', 'Viewer', 'Read-only access to website content.', false,
 '{"gallery.view":"all","clients.view":"all","testimonials.view":"all","blog.view":"all"}', CURRENT_TIMESTAMP);

-- AlterTable: add the role link, fill it from the old enum, then make it required
ALTER TABLE "users" ADD COLUMN "password_set" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "role_id" TEXT;

UPDATE "users" SET "role_id" = CASE "role"
  WHEN 'SUPER_ADMIN' THEN '00000000-0000-4000-8000-000000000001'
  WHEN 'ADMIN'       THEN '00000000-0000-4000-8000-000000000002'
  ELSE                    '00000000-0000-4000-8000-000000000003'
END;

ALTER TABLE "users" ALTER COLUMN "role_id" SET NOT NULL;

-- CreateTable
CREATE TABLE "password_tokens" (
    "id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "purpose" "PasswordTokenPurpose" NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "password_tokens_token_hash_key" ON "password_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "password_tokens_user_id_idx" ON "password_tokens"("user_id");

-- CreateIndex
CREATE INDEX "password_tokens_expires_at_idx" ON "password_tokens"("expires_at");

-- CreateIndex
CREATE INDEX "audit_logs_user_id_created_at_idx" ON "audit_logs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "users_role_id_idx" ON "users"("role_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_tokens" ADD CONSTRAINT "password_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
