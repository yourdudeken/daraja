import type { MpesaApiClient } from "../client/client.js";
import type { MpesaEnvironment } from "../environment.js";
import { VERSION } from "../environment.js";

export interface HealthRuntime {
  name: string;
  version: string;
}

/**
 * Canonical health payload shared by the TypeScript helper and middleware.
 *
 * See `specs/05-data-model.md` section 5.9. Legacy runtime keys (`version`,
 * `timestamp`, `uptime`, runtime-version) are never emitted.
 */
export interface HealthResponse {
  status: "healthy" | "degraded";
  tokenOk: boolean;
  environment: MpesaEnvironment;
  runtime: HealthRuntime;
  checkedAt: string;
  error?: string;
}

export async function createHealthCheck(client: MpesaApiClient): Promise<HealthResponse> {
  let tokenOk = false;
  try {
    await client.getAccessToken();
    tokenOk = true;
  } catch {
    tokenOk = false;
  }

  return {
    status: tokenOk ? "healthy" : "degraded",
    tokenOk,
    environment: client.getConfig().environment,
    runtime: { name: "node", version: VERSION },
    checkedAt: new Date().toISOString(),
  };
}
