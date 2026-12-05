import { describe, expect, it } from "vitest";
import { readFileHead, storageErrorMessage, uploadPercent } from "./upload";
import { sniffDocumentType } from "./documents";

describe("upload helpers", () => {
  it("reports a percentage only when it is measurable", () => {
    expect(uploadPercent({})).toBeNull();
    expect(uploadPercent({ sent: 0, total: 0 })).toBeNull();
    expect(uploadPercent({ sent: 0, total: 200 })).toBe(0);
    expect(uploadPercent({ sent: 199, total: 200 })).toBe(99);
    expect(uploadPercent({ sent: 200, total: 200 })).toBe(100);
    expect(uploadPercent({ sent: 300, total: 200 })).toBe(100);
  });

  it("turns storage errors into messages people can act on", () => {
    expect(storageErrorMessage(403, '{"message":"new row violates row-level security policy"}').kind).toBe("rejected");
    expect(storageErrorMessage(400, '{"message":"jwt expired"}').message).toMatch(/session has expired/);
    expect(storageErrorMessage(401, "exp claim").kind).toBe("auth");
    expect(storageErrorMessage(409, '{"message":"The resource already exists"}').message).toMatch(/already uploaded/);
    expect(storageErrorMessage(413, "").message).toMatch(/10 MB/);
    expect(storageErrorMessage(500, "boom").kind).toBe("network");
  });

  it("reads a file's first bytes so renamed files are caught before uploading", async () => {
    const pdf = new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])]);
    const fake = new Blob(["hello, not a pdf"]);
    expect(sniffDocumentType(await readFileHead(pdf))).toBe("application/pdf");
    expect(sniffDocumentType(await readFileHead(fake))).toBeNull();
  });
});
