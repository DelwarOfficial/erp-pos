import { Prisma } from '@prisma/client';
import { z } from 'zod';

/** Accept JSON numbers or decimal strings, then normalize to whole paisa. */
export const moneyInput = z.union([z.number().finite(), z.string().trim().min(1)]).transform((value, ctx) => {
  try {
    const decimal = new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    if (decimal.isNegative() || !decimal.isFinite()) throw new Error('invalid');
    return decimal.toNumber();
  } catch {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Amount must be a valid nonnegative decimal' });
    return z.NEVER;
  }
});

export const nonNegativeMoneyInput = moneyInput;
