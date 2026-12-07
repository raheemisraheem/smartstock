import { z } from "zod";

const email = z.string().trim().email().max(254).transform((value) => value.toLowerCase());
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid organization ID");

export const registerSchema = z.object({
  shopName: z.string().trim().min(2).max(120),
  name: z.string().trim().min(2).max(100),
  email,
  password: z.string().min(8).max(128),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(128),
  orgId: objectId.optional(),
});

export const switchOrganizationSchema = z.object({
  orgId: objectId,
});
