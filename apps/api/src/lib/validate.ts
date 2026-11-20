import { z, ZodError, type ZodTypeAny } from 'zod';
import { HttpError, zodMessage } from './errors.js';

export function parse<T extends ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  try {
    return schema.parse(data);
  } catch (err) {
    if (err instanceof ZodError) throw new HttpError(400, zodMessage(err));
    throw err;
  }
}

export const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, 'must be a mongodb id');

/** IsSanitizedName: 1..100 chars, no `://`, `<`, `>`, `{`, `}` */
export const sanitizedName = z
  .string({ error: 'Name must not be empty' })
  .refine((s) => s.trim().length > 0, 'Name must not be empty')
  .refine((s) => s.length <= 100, 'Name must be shorter than or equal to 100 characters')
  .refine((s) => !/(:\/\/|[<>{}])/.test(s), 'Special characters may not be used');

/** Freiwilliges Namensfeld (Stadt, Stadtteil): wie sanitizedName, ein leerer Wert leert das Feld. */
export const optionalSanitizedName = z
  .string()
  .refine((s) => s.length <= 100, 'Name must be shorter than or equal to 100 characters')
  .refine((s) => !/(:\/\/|[<>{}])/.test(s), 'Special characters may not be used')
  .transform((s) => s.trim());

export const lowercaseEmail = z
  .string()
  .trim()
  .email('email must be an email')
  .transform((s) => s.toLowerCase());

export const securePassword = z
  .string({ error: 'Password must contain at least 10 characters' })
  .min(10, 'Password must contain at least 10 characters')
  .max(100, 'Password must be shorter than or equal to 100 characters');

export const sixDigit = z.string().regex(/^[0-9]{6}$/, 'code must be a 6-digit number');

export const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'color must be a hex color like #aabbcc');
