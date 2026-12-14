import { readFileSync } from "node:fs";

/**
 * Safe secret input channels for the CLI (FR-22, AC-27).
 *
 * Secrets may be supplied (in precedence order) as the existing argv flag, in
 * a JSON secrets document (`--secrets-file` or `--secrets-stdin`), or via an
 * environment variable. Argv secrets are supported for backwards
 * compatibility but are never required.
 *
 * Nothing in this module echoes a secret value. Errors name the missing input
 * and the channels that can supply it.
 */

export interface SecretOptions {
  consumerKey?: string;
  consumerSecret?: string;
  passkey?: string;
  credential?: string;
  password?: string;
  initiatorPassword?: string;
}

export interface SecretSources {
  secretsFile?: string;
  secretsStdin?: boolean;
}

const ENV_NAMES: Record<keyof SecretOptions, string> = {
  consumerKey: "DARAJA_CONSUMER_KEY",
  consumerSecret: "DARAJA_CONSUMER_SECRET",
  passkey: "DARAJA_PASSKEY",
  credential: "DARAJA_SECURITY_CREDENTIAL",
  password: "DARAJA_STK_PASSWORD",
  initiatorPassword: "DARAJA_INITIATOR_PASSWORD",
};

// Accept both camelCase and snake_case keys so one document works for both
// SDK CLIs.
const DOCUMENT_KEYS: Record<keyof SecretOptions, string[]> = {
  consumerKey: ["consumerKey", "consumer_key"],
  consumerSecret: ["consumerSecret", "consumer_secret"],
  passkey: ["passkey"],
  credential: ["securityCredential", "security_credential", "credential"],
  password: ["stkPassword", "stk_password", "password"],
  initiatorPassword: ["initiatorPassword", "initiator_password"],
};

let stdinConsumed = false;

function readSecretsDocument(sources: SecretSources): Record<string, unknown> {
  if (sources.secretsFile && sources.secretsStdin) {
    throw new Error("Use either --secrets-file or --secrets-stdin, not both");
  }
  let raw: string;
  if (sources.secretsStdin) {
    if (stdinConsumed) {
      throw new Error("--secrets-stdin can only be read once per invocation");
    }
    stdinConsumed = true;
    raw = readFileSync(0, "utf-8");
  } else if (sources.secretsFile) {
    try {
      raw = readFileSync(sources.secretsFile, "utf-8");
    } catch {
      // Do not include the underlying error: it may echo the path only, but
      // keeping the message static avoids leaking filesystem details.
      throw new Error("Unable to read --secrets-file");
    }
  } else {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Secrets document is not valid JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Secrets document must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function pickDocumentSecret(
  document: Record<string, unknown>,
  key: keyof SecretOptions,
): string | undefined {
  for (const alias of DOCUMENT_KEYS[key]) {
    if (alias in document) {
      const value = document[alias];
      if (typeof value !== "string") {
        throw new Error(`Secrets document field '${alias}' must be a string`);
      }
      return value;
    }
  }
  return undefined;
}

/** Resolve secrets from argv, then a secrets document, then the environment. */
export function resolveSecrets(
  options: SecretOptions,
  sources: SecretSources = {},
): SecretOptions {
  const document = readSecretsDocument(sources);
  const resolved: SecretOptions = {};
  for (const key of Object.keys(ENV_NAMES) as (keyof SecretOptions)[]) {
    const fromArgv = options[key];
    const fromDocument = pickDocumentSecret(document, key);
    const fromEnv = process.env[ENV_NAMES[key]];
    const value = fromArgv || fromDocument || fromEnv || undefined;
    if (value !== undefined) resolved[key] = value;
  }
  return resolved;
}

/** Throw a channel-guidance error (never the value) when a secret is missing. */
export function requireSecret(
  value: string | undefined,
  label: string,
  key: keyof SecretOptions,
  flag: string,
): string {
  if (!value) {
    throw new Error(
      `${label} is required; use ${flag}, --secrets-file, --secrets-stdin, or ${ENV_NAMES[key]}`,
    );
  }
  return value;
}

export function secretEnvName(key: keyof SecretOptions): string {
  return ENV_NAMES[key];
}
