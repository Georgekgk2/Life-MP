import { z } from "zod";

import { inquiryStatusSchema } from "@/schema/inquiry-chat";

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, "Вкажіть електронну пошту")
  .max(254, "Електронна пошта занадто довга")
  .email("Вкажіть коректну адресу електронної пошти");

/** Mirrors the artisan register password policy exactly (8–128 chars). */
const newPasswordSchema = z
  .string()
  .min(8, "Пароль має містити щонайменше 8 символів")
  .max(128, "Пароль занадто довгий (максимум 128 символів)");

const optionalTrimmedString = (max: number, message: string) =>
  z.string().trim().max(max, message).nullable().optional();

export const customerLoginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Вкажіть пароль"),
});

export type CustomerLoginInput = z.infer<typeof customerLoginSchema>;

export const customerRegisterSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
  first_name: optionalTrimmedString(
    100,
    "Ім’я занадто довге (максимум 100 символів)",
  ),
  last_name: optionalTrimmedString(
    100,
    "Прізвище занадто довге (максимум 100 символів)",
  ),
  phone: optionalTrimmedString(
    32,
    "Номер телефону занадто довгий (максимум 32 символи)",
  ),
});

export type CustomerRegisterInput = z.infer<typeof customerRegisterSchema>;

export const customerProfileUpdateSchema = z.object({
  first_name: optionalTrimmedString(
    100,
    "Ім’я занадто довге (максимум 100 символів)",
  ),
  last_name: optionalTrimmedString(
    100,
    "Прізвище занадто довге (максимум 100 символів)",
  ),
  phone: optionalTrimmedString(
    32,
    "Номер телефону занадто довгий (максимум 32 символи)",
  ),
  company_name: optionalTrimmedString(
    200,
    "Назва компанії занадто довга (максимум 200 символів)",
  ),
});

export type CustomerProfileUpdateInput = z.infer<
  typeof customerProfileUpdateSchema
>;

export const customerForgotPasswordSchema = z.object({
  email: emailSchema,
});

export type CustomerForgotPasswordInput = z.infer<
  typeof customerForgotPasswordSchema
>;

/** Payload accepted by the password reset BFF route. The token is a JWT. */
export const customerPasswordResetConfirmSchema = z
  .object({
    token: z
      .string()
      .max(4096)
      .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/),
    password: newPasswordSchema,
  })
  .strict();

export type CustomerPasswordResetConfirmInput = z.infer<
  typeof customerPasswordResetConfirmSchema
>;

const addressString = (max: number, message: string) =>
  z.string().trim().max(max, message).nullable().optional();

export const customerAddressInputSchema = z.object({
  first_name: addressString(100, "Ім’я занадто довге (максимум 100 символів)"),
  last_name: addressString(
    100,
    "Прізвище занадто довге (максимум 100 символів)",
  ),
  company: addressString(
    200,
    "Назва компанії занадто довга (максимум 200 символів)",
  ),
  address_1: addressString(200, "Адреса занадто довга (максимум 200 символів)"),
  address_2: addressString(200, "Адреса занадто довга (максимум 200 символів)"),
  city: addressString(100, "Місто занадто довге (максимум 100 символів)"),
  province: addressString(100, "Область занадто довга (максимум 100 символів)"),
  postal_code: addressString(
    20,
    "Поштовий індекс занадто довгий (максимум 20 символів)",
  ),
  country_code: z
    .string()
    .trim()
    .toLowerCase()
    .max(2, "Код країни має містити 2 символи")
    .nullable()
    .optional(),
  phone: addressString(
    32,
    "Номер телефону занадто довгий (максимум 32 символи)",
  ),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
});

export type CustomerAddressInputParsed = z.infer<
  typeof customerAddressInputSchema
>;

export const customerDtoSchema = z.object({
  id: z.string().min(1),
  email: z.string().min(1),
  first_name: z.string().nullable().optional().catch(null),
  last_name: z.string().nullable().optional().catch(null),
  phone: z.string().nullable().optional().catch(null),
  company_name: z.string().nullable().optional().catch(null),
});

export type CustomerDtoParsed = z.infer<typeof customerDtoSchema>;

export const customerResponseSchema = z.object({
  customer: customerDtoSchema,
});

export const customerAddressDtoSchema = z.object({
  id: z.string().min(1),
  first_name: z.string().nullable().optional().catch(null),
  last_name: z.string().nullable().optional().catch(null),
  company: z.string().nullable().optional().catch(null),
  address_1: z.string().nullable().optional().catch(null),
  address_2: z.string().nullable().optional().catch(null),
  city: z.string().nullable().optional().catch(null),
  province: z.string().nullable().optional().catch(null),
  postal_code: z.string().nullable().optional().catch(null),
  country_code: z.string().nullable().optional().catch(null),
  phone: z.string().nullable().optional().catch(null),
});

export type CustomerAddressDtoParsed = z.infer<typeof customerAddressDtoSchema>;

/**
 * Server-side shape of one buyer-cabinet inquiry summary as serialized by
 * Commerce (`toBuyerInquirySummary`). Unlike the tolerant client-side DTO
 * parsing in customer-api, this BFF schema is strict about types: a
 * malformed upstream item must fail validation so the BFF can answer with a
 * sanitized 502 instead of proxying unvalidated data to the browser.
 * Nullable fields mirror the serializer, which may emit nulls.
 */
export const customerInquirySummarySchema = z.object({
  id: z.string().min(1),
  listing_id: z.string().min(1),
  listing_title: z.string().nullable(),
  vendor_name: z.string().nullable(),
  status: inquiryStatusSchema,
  quote_label: z.string().nullable(),
  quote_price_uah: z.number().finite().nullable(),
  last_message_at: z.string().min(1),
  created_at: z.string().min(1),
  completed_at: z.string().nullable(),
  latest_message_preview: z.string().nullable(),
  unread_count: z.number().int().min(0),
});

export type CustomerInquirySummaryParsed = z.infer<
  typeof customerInquirySummarySchema
>;

export const customerInquiriesListSchema = z.object({
  inquiries: z.array(customerInquirySummarySchema),
  next_cursor: z.string().nullable().optional().catch(null),
});

export type CustomerInquiriesListParsed = z.infer<
  typeof customerInquiriesListSchema
>;
