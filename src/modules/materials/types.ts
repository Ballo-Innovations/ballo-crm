// materials module - forms and views (E15-09).

import { CommitteeRole, SalesAssetKind, type Role } from "@prisma/client";
import { z } from "zod";
import { sectorKeySchema, type SectorKey } from "@/modules/sectors/types";

/** Who adds and retires proof material; everyone finds and sends it. */
export const MATERIAL_EDITORS: readonly Role[] = ["ADMIN", "MANAGER", "MARKETING"];

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

export const materialMetaSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Give it a title buyers will understand.")
    .max(120, "Keep the title under 120 characters."),
  kind: z.nativeEnum(SalesAssetKind, { error: "Pick what kind of material it is." }),
  sector: z.preprocess(blankToNull, sectorKeySchema.nullable().optional()),
  productCodes: z
    .array(z.string().trim().min(1).max(20))
    .max(20, "Tie it to up to 20 products.")
    .optional()
    .default([])
    .transform((codes) => [...new Set(codes)]),
  /** Who on a buying committee it is written for; none means anyone. */
  roles: z
    .array(z.enum(CommitteeRole, { error: "Pick roles from the list." }))
    .optional()
    .default([])
    .transform((roles) => [...new Set(roles)]),
});
export type MaterialMeta = z.input<typeof materialMetaSchema>;

export const sendMaterialSchema = z
  .object({
    channel: z.enum(["EMAIL", "SMS", "LINK"], { error: "Pick how to send it." }),
    contactId: z.string().trim().max(40).optional().default(""),
    subject: z.string().trim().max(200).optional().default(""),
    message: z
      .string()
      .trim()
      .max(2000, "Keep the message under 2000 characters.")
      .optional()
      .default(""),
  })
  .superRefine((v, ctx) => {
    if (v.channel === "LINK") return;
    if (!v.contactId) {
      ctx.addIssue({ code: "custom", path: ["contactId"], message: "Pick who gets it." });
    }
    if (!v.message)
      ctx.addIssue({ code: "custom", path: ["message"], message: "Write the message." });
    if (v.channel === "SMS" && v.message.length > 480) {
      ctx.addIssue({
        code: "custom",
        path: ["message"],
        message: "An SMS holds 480 characters at most.",
      });
    }
  });
export type SendMaterialInput = z.input<typeof sendMaterialSchema>;

export type MaterialRow = {
  id: string;
  title: string;
  kind: SalesAssetKind;
  sector: SectorKey | null;
  productCodes: string[];
  productNames: string[];
  /** Committee roles it is written for; empty means anyone. */
  roles: CommitteeRole[];
  /** The file's type, as a label: PDF, PowerPoint. */
  fileType: string;
  size: number;
  sentCount: number;
  retired: boolean;
  createdAt: string;
};

export type MaterialsView = {
  items: MaterialRow[];
  products: { code: string; name: string }[];
  canEdit: boolean;
};

export type DealMaterials = {
  items: MaterialRow[];
  contacts: {
    id: string;
    name: string;
    firstName: string;
    email: string | null;
    phone: string | null;
  }[];
  canSend: boolean;
};

export type MaterialSendResult = { link: string; channel: "EMAIL" | "SMS" | "LINK" };
