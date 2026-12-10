import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import type { ZodSchema } from 'zod';

/** Parses and validates a request body with a shared Zod contract. */
@Injectable()
export class ZodBody<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodSchema<T>) {}

  transform(value: unknown): T {
    const parsed = this.schema.safeParse(value ?? {});
    if (!parsed.success) {
      const errors: Record<string, string[]> = {};
      for (const issue of parsed.error.issues) {
        const path = issue.path.join('.') || 'body';
        errors[path] = [...(errors[path] ?? []), issue.message];
      }
      throw new BadRequestException({
        message: 'The given data was invalid.',
        errors,
      });
    }
    return parsed.data;
  }
}
