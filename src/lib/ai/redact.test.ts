import { describe, expect, it } from "vitest";
import { redact } from "./redact";

describe("redact", () => {
  it("replaces names, NDIS numbers, emails, phones and street addresses", () => {
    const r = redact(
      "Pat Smith (430123456) rang 0412 345 678 and emailed pat@example.com from 7 Liquidamber Street. Pat was happy.",
      ["Pat Smith", "Pat"],
    );
    expect(r.text).toBe("[PERSON-1] ([NDIS-NUMBER]) rang [PHONE] and emailed [EMAIL] from [ADDRESS]. [PERSON-2] was happy.");
    expect(r.replacements.map((x) => x.placeholder)).toContain("[NDIS-NUMBER]");
  });

  it("leaves ordinary text alone", () => {
    expect(redact("Walked to the park and fed the ducks.", ["Quinn"]).text).toBe("Walked to the park and fed the ducks.");
  });
});
