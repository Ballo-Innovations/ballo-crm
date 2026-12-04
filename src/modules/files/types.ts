// files module - views and inputs (E15-06).

import { z } from "zod";

export const fileTargetSchema = z.object({
  type: z.enum(["lead", "opportunity", "account"], { error: "Pick a record." }),
  id: z.string().trim().min(1).max(40),
});

export const renameFileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give the file a name.")
    .max(120, "Keep the name under 120 characters."),
});

export type FileRow = {
  id: string;
  name: string;
  size: number;
  mime: string;
  uploadedBy: string | null;
  createdAt: string;
  canDelete: boolean;
};

export type FilesView = { files: FileRow[]; canUpload: boolean };
