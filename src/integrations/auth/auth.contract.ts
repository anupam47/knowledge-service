import { z } from 'zod';

// Identity values remain opaque until the upstream ID format
// is explicitly confirmed. Never normalize identity values.
const identitySchema = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value === value.trim());

const authorizationNameSchema = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value === value.trim());

export const authContextSchema = z.object({
  userId: identitySchema,
  sessionId: identitySchema,
  role: authorizationNameSchema,
  permissions: z.array(authorizationNameSchema).max(512),
  expiresAt: z.iso.datetime(),
});

export const authValidationSuccessSchema = z.object({
  success: z.literal(true),
  data: authContextSchema,
});

export const authValidationErrorSchema = z.object({
  success: z.literal(false),
  code: z.string().min(1).max(128),
  message: z.string().min(1).max(1024),
});

export const authValidationResponseSchema = z.discriminatedUnion('success', [
  authValidationSuccessSchema,
  authValidationErrorSchema,
]);

export type AuthContext = z.infer<typeof authContextSchema>;

export type AuthValidationSuccess = z.infer<typeof authValidationSuccessSchema>;

export type AuthValidationError = z.infer<typeof authValidationErrorSchema>;

export type AuthValidationResponse = z.infer<typeof authValidationResponseSchema>;
