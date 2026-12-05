import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveSecrets, requireSecret, secretEnvName } from "../../src/cli/secrets.js";

const ENV_KEYS = [
  "DARAJA_CONSUMER_KEY",
  "DARAJA_CONSUMER_SECRET",
  "DARAJA_PASSKEY",
  "DARAJA_SECURITY_CREDENTIAL",
  "DARAJA_STK_PASSWORD",
  "DARAJA_INITIATOR_PASSWORD",
] as const;

let originalEnv: NodeJS.ProcessEnv;

beforeEach(() => {
  originalEnv = { ...process.env };
  for (const key of ENV_KEYS) delete process.env[key];
});

afterEach(() => {
  process.env = originalEnv;
  vi.restoreAllMocks();
});

describe("resolveSecrets", () => {
  it("resolves secrets from the environment", () => {
    process.env.DARAJA_CONSUMER_KEY = "env-key";
    process.env.DARAJA_CONSUMER_SECRET = "env-secret";
    const secrets = resolveSecrets({});
    expect(secrets.consumerKey).toBe("env-key");
    expect(secrets.consumerSecret).toBe("env-secret");
  });

  it("prefers argv over environment values", () => {
    process.env.DARAJA_CONSUMER_KEY = "env-key";
    const secrets = resolveSecrets({ consumerKey: "argv-key" });
    expect(secrets.consumerKey).toBe("argv-key");
  });

  it("resolves secrets from a JSON file with camelCase keys", () => {
    const dir = mkdtempSync(join(tmpdir(), "daraja-secrets-"));
    const file = join(dir, "secrets.json");
    writeFileSync(file, JSON.stringify({ consumerKey: "file-key", consumerSecret: "file-secret" }));
    try {
      const secrets = resolveSecrets({}, { secretsFile: file });
      expect(secrets.consumerKey).toBe("file-key");
      expect(secrets.consumerSecret).toBe("file-secret");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("accepts snake_case document keys shared with the Python CLI", () => {
    const dir = mkdtempSync(join(tmpdir(), "daraja-secrets-"));
    const file = join(dir, "secrets.json");
    writeFileSync(file, JSON.stringify({ consumer_key: "file-key", security_credential: "cred" }));
    try {
      const secrets = resolveSecrets({}, { secretsFile: file });
      expect(secrets.consumerKey).toBe("file-key");
      expect(secrets.credential).toBe("cred");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects an unreadable secrets file without echoing the path", () => {
    expect(() => resolveSecrets({}, { secretsFile: "does-not-exist.json" })).toThrow(
      /Unable to read --secrets-file/,
    );
  });

  it("rejects invalid JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "daraja-secrets-"));
    const file = join(dir, "secrets.json");
    writeFileSync(file, "{not json");
    try {
      expect(() => resolveSecrets({}, { secretsFile: file })).toThrow(/not valid JSON/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a non-object secrets document", () => {
    const dir = mkdtempSync(join(tmpdir(), "daraja-secrets-"));
    const file = join(dir, "secrets.json");
    writeFileSync(file, JSON.stringify(["not", "an", "object"]));
    try {
      expect(() => resolveSecrets({}, { secretsFile: file })).toThrow(/must be a JSON object/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a non-string document field", () => {
    const dir = mkdtempSync(join(tmpdir(), "daraja-secrets-"));
    const file = join(dir, "secrets.json");
    writeFileSync(file, JSON.stringify({ consumerKey: 42 }));
    try {
      expect(() => resolveSecrets({}, { secretsFile: file })).toThrow(/must be a string/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects using --secrets-file and --secrets-stdin together", () => {
    expect(() =>
      resolveSecrets({}, { secretsFile: "x.json", secretsStdin: true }),
    ).toThrow(/not both/);
  });
});

describe("requireSecret", () => {
  it("returns the value when present", () => {
    expect(requireSecret("value", "Consumer key", "consumerKey", "--consumer-key")).toBe("value");
  });

  it("names the accepted channels and never the value when missing", () => {
    let message = "";
    try {
      requireSecret(undefined, "Consumer key", "consumerKey", "--consumer-key");
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).toContain("Consumer key is required");
    expect(message).toContain("--consumer-key");
    expect(message).toContain("--secrets-file");
    expect(message).toContain("--secrets-stdin");
    expect(message).toContain(secretEnvName("consumerKey"));
  });
});
