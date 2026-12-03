import { describe, expect, it } from "vitest";

import {
  ACCEPT,
  FILE_TYPES,
  MAX_FILE_BYTES,
  attachmentHeader,
  checkFile,
  cleanName,
  extensionOf,
  sizeLabel,
  storageKey,
} from "./service";

const PDF = "application/pdf";

describe("which files are kept (E15-06)", () => {
  it("accepts every type in the table, served as the table's type", () => {
    for (const t of FILE_TYPES) {
      expect(checkFile({ name: `brief.${t.ext}`, size: 10, type: t.mime })).toEqual({
        ok: true,
        mime: t.mime,
        name: `brief.${t.ext}`,
      });
    }
    expect(ACCEPT).toContain(".pdf");
  });

  it("goes by the extension when the browser gives no type, in any case", () => {
    expect(checkFile({ name: "Site Survey.PDF", size: 10, type: "" })).toMatchObject({
      ok: true,
      mime: PDF,
    });
    expect(checkFile({ name: "x.pdf", size: 10, type: "application/octet-stream" }).ok).toBe(true);
    expect(
      checkFile({ name: "rates.csv", size: 10, type: "application/vnd.ms-excel.csv" }).ok,
    ).toBe(true);
  });

  it("refuses a type not in the table, and says which are allowed", () => {
    const r = checkFile({ name: "setup.exe", size: 10, type: "application/x-msdownload" });
    expect(r).toEqual({
      ok: false,
      reason: expect.stringMatching(/^setup\.exe isn't a file type we keep\. Use PDF, Word/),
    });
    expect(checkFile({ name: "noextension", size: 10 }).ok).toBe(false);
  });

  it("refuses a file whose content type disagrees with its name", () => {
    expect(checkFile({ name: "invoice.pdf", size: 10, type: "text/html" })).toEqual({
      ok: false,
      reason: "invoice.pdf doesn't look like a PDF file.",
    });
  });

  it("refuses an empty file and one over the limit, with the sizes in words", () => {
    expect(checkFile({ name: "a.pdf", size: 0, type: PDF })).toEqual({
      ok: false,
      reason: "a.pdf is empty.",
    });
    expect(checkFile({ name: "a.pdf", size: MAX_FILE_BYTES, type: PDF }).ok).toBe(true);
    expect(checkFile({ name: "a.pdf", size: MAX_FILE_BYTES + 1, type: PDF })).toEqual({
      ok: false,
      reason: "a.pdf is 10.0 MB; files can be up to 10.0 MB.",
    });
    expect(checkFile({ name: " / ", size: 1, type: PDF })).toEqual({
      ok: false,
      reason: "The file has no name.",
    });
  });
});

describe("names, keys and sizes", () => {
  it("strips paths and control characters and keeps the extension when shortening", () => {
    expect(cleanName("C:\\Users\\me\\brief.pdf")).toBe("brief.pdf");
    expect(cleanName('a\u0000b"c  d.pdf')).toBe("abc d.pdf");
    const long = cleanName(`${"x".repeat(200)}.docx`);
    expect(long).toHaveLength(120);
    expect(extensionOf(long)).toBe("docx");
    expect(cleanName("y".repeat(130))).toHaveLength(120);
    expect(extensionOf(".hidden")).toBe("");
  });

  it("stores every file under its organisation's prefix", () => {
    expect(storageKey("org_1", "f1")).toBe("org/org_1/files/f1");
  });

  it("labels sizes and builds a download header any browser reads", () => {
    expect(sizeLabel(512)).toBe("512 B");
    expect(sizeLabel(840 * 1024)).toBe("840 KB");
    expect(sizeLabel(2.4 * 1024 * 1024)).toBe("2.4 MB");
    expect(sizeLabel(12 * 1024 * 1024)).toBe("12 MB");
    expect(attachmentHeader("Lusaka plan é.pdf")).toBe(
      `attachment; filename="Lusaka plan _.pdf"; filename*=UTF-8''Lusaka%20plan%20%C3%A9.pdf`,
    );
  });
});
