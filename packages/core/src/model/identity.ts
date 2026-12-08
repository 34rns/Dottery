import { z } from "zod";

export const idSchema = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim().length > 0);
export const nameSchema = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => value.trim().length > 0);
