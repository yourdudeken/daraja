import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { redact, scrubOutput, scrubSecrets } from "../../src/utils/redaction.js";
import { createConsoleLogger } from "../../src/utils/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REDACTION_FIXTURE = resolve(
  HERE,
  "../../../python/tests/fixtures/redaction_cases.json",
);

interface RedactionCase {
  name: string;
  input: unknown;
  expected: unknown;
}

const redactionCases: RedactionCase[] = JSON.parse(
  readFileSync(REDACTION_FIXTURE, "utf-8"),
).cases;

describe("TypeScript SDK redaction parity with the shared fixture", () => {
  it.each(redactionCases)("$name", ({ input, expected }) => {
    expect(redact(input)).toEqual(expected);
  });

  it("scrubs inline secrets and masks embedded MSISDNs", () => {
    expect(scrubSecrets("token=abc123 failed")).toBe("token=[REDACTED] failed");
    expect(scrubSecrets("from 254712345678")).toBe("from 2547******78");
  });

  it("does not mutate the input", () => {
    const original = { data: { token: "secret-value", amount: 5 } };
    redact(original);
    expect(original).toEqual({ data: { token: "secret-value", amount: 5 } });
  });

  it("scrubOutput preserves business fields while scrubbing free text", () => {
    const payload = {
      workingAccount: "Working Account|KES|1000|900|50|75",
      remarks: "callback 254712345678 token=abc123",
    };
    const cleaned = scrubOutput(payload) as typeof payload;
    expect(cleaned.workingAccount).toBe(payload.workingAccount);
    expect(cleaned.remarks).not.toContain("254712345678");
    expect(cleaned.remarks).not.toContain("abc123");
  });

  it("createConsoleLogger redacts message and metadata", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const logger = createConsoleLogger("test");
      logger.info("login token=leaked123", {
        consumerSecret: "topsecret",
        phoneNumber: "254712345678",
      });
      const args = info.mock.calls[0] as unknown[];
      const rendered = args.map((value) => JSON.stringify(value)).join(" ");
      expect(rendered).not.toContain("leaked123");
      expect(rendered).not.toContain("topsecret");
      expect(rendered).not.toContain("254712345678");
      expect(rendered).toContain("token=[REDACTED]");
    } finally {
      info.mockRestore();
    }
  });
});
