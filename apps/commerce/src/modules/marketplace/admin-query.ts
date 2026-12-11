import { MedusaError } from "@medusajs/framework/utils";
import { z } from "zod";

const integerParam = z
  .string()
  .regex(/^\d{1,6}$/)
  .transform(Number);

/** Query fields shared by the paginated staff lists. */
export const adminPaginationFields = {
  limit: integerParam.pipe(z.number().min(1).max(100)).default(50),
  offset: integerParam.default(0),
};

export function parseAdminQuery<T extends z.ZodType>(
  schema: T,
  query: unknown,
): z.output<T> {
  const parsed = schema.safeParse(query);
  if (!parsed.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Некоректні параметри запиту.",
    );
  }
  return parsed.data;
}
