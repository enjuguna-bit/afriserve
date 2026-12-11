import { z } from "zod";

const createCollectionActionSchema = z.object({
  loanId: z.number().int().positive(),
  installmentId: z.number().int().positive().optional(),
  actionType: z.enum(["contact_attempt", "field_visit", "demand_notice", "promise_to_pay", "note", "status_change"]),
  actionNote: z.string().trim().max(500).optional(),
  promiseDate: z.string().datetime().optional(),
  promiseAmount: z.number().finite().positive().optional(),
  nextFollowUpDate: z.string().datetime().optional(),
  actionStatus: z.enum(["open", "completed", "cancelled"]).optional(),
}).superRefine((payload, context) => {
  if (payload.actionType === "promise_to_pay") {
    if (!payload.promiseDate) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["promiseDate"], message: "A promise date is required" });
    }
    if (payload.promiseAmount == null) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["promiseAmount"], message: "A promise amount is required" });
    }
  }
});

const updateCollectionActionSchema = z
  .object({
    actionNote: z.string().trim().max(500).nullable().optional(),
    promiseDate: z.string().datetime().nullable().optional(),
    promiseAmount: z.number().finite().positive().optional(),
    nextFollowUpDate: z.string().datetime().nullable().optional(),
    actionStatus: z.enum(["open", "completed", "cancelled"]).optional(),
  })
  .refine((payload) => Object.keys(payload).length > 0, {
    message: "Provide at least one collection action field to update",
  });

const assignRecoveryOfficerSchema = z.object({
  officerId: z.number().int().positive().nullable(),
});

export {
  assignRecoveryOfficerSchema,
  createCollectionActionSchema,
  updateCollectionActionSchema,
};
