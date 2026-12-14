import { createHash, timingSafeEqual } from "node:crypto";
import { performance } from "node:perf_hooks";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import type { Mpesa } from "daraja-sdk-ts";
import type { ToolPolicy } from "./config.js";
import { logToolCall, redact, scrubSecrets } from "./audit.js";
import {
  applyToolPolicy,
  getAllTools,
  PRIVILEGED_TOOLS,
  type Tool,
} from "./tools/index.js";
import { VERSION } from "./version.js";

export interface CreateServerOptions {
  /** Restrict which tools are exposed (read-only mode / allowlist). */
  policy?: ToolPolicy;
  /** M-Pesa environment; sandbox-only tools (e.g. c2b_simulate) are hidden in production. */
  environment?: string;
}

function constantTimeEqual(a: string, b: string): boolean {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}

/** Monotonic, sub-millisecond elapsed time; never reports a misleading zero. */
function elapsedMs(startedAt: number): number {
  return Math.max(0.001, Number((performance.now() - startedAt).toFixed(3)));
}

/**
 * Validation-only client. Tool adapters build typed SDK requests and call these
 * methods; the recursive proxy records no money movement and allows the real
 * validation path to run in dry-run mode.
 */
function createDryRunClient(): Mpesa {
  let proxy: unknown;
  proxy = new Proxy(
    () => Promise.resolve({}),
    {
      get: (_target, property) => (property === "then" ? undefined : proxy),
      apply: () => Promise.resolve({}),
    },
  );
  return proxy as Mpesa;
}

export function createServer(client: Mpesa, options: CreateServerOptions = {}): Server {
  // FR-31 / AC-36: sandbox-only tools withheld by default when environment is omitted.
  const environment = options.environment ?? "production";
  const server = new Server(
    { name: "daraja", version: VERSION },
    { capabilities: { tools: {} } }
  );

  const tools: Tool[] = applyToolPolicy(getAllTools(), options.policy, environment);
  const toolMap = new Map(tools.map((t) => [t.name, t]));

  const dryRun = options.policy?.dryRun === true;
  const confirmationToken = options.policy?.confirmationToken;
  const requireConfirmation = environment !== "sandbox" && !dryRun;

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => {
      const needsConfirmation = requireConfirmation && PRIVILEGED_TOOLS.has(t.name);
      const confirmationProperty = {
        confirmationToken: {
          type: "string",
          description: "Operator-issued token proving human approval for this production call",
        },
      };
      const properties = needsConfirmation
        ? { ...t.inputSchema, ...confirmationProperty }
        : t.inputSchema;
      const required = needsConfirmation
        ? [...(t.required ?? []), "confirmationToken"]
        : t.required ?? [];
      const inputSchema: Record<string, unknown> = {
        type: "object",
        properties,
        required,
        additionalProperties: false,
      };
      if (t.inputSchemaVariants) {
        inputSchema.oneOf = t.inputSchemaVariants.map((variant) => ({
          type: "object",
          properties: needsConfirmation
            ? { ...variant.properties, ...confirmationProperty }
            : variant.properties,
          required: needsConfirmation
            ? [...variant.required, "confirmationToken"]
            : [...variant.required],
          additionalProperties: false,
        }));
      }
      return {
        name: t.name,
        description: t.description,
        inputSchema,
      };
    }),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const startedAt = performance.now();
    const tool = toolMap.get(name);

    if (!tool) {
      const message = `Unknown tool: ${name}`;
      logToolCall({
        tool: name,
        args: args ?? {},
        status: "error",
        durationMs: elapsedMs(startedAt),
        error: scrubSecrets(message),
        mode: "normal",
        environment,
      });
      return {
        content: [{ type: "text", text: message }],
        isError: true,
      };
    }

    const callArgs = args ?? {};
    const gatedMoneyCall = environment !== "sandbox" && PRIVILEGED_TOOLS.has(name);
    try {
      if (gatedMoneyCall && dryRun) {
        // Run the tool's typed validation against a non-moving client, then
        // return only a redacted plan. No SDK service method reaches Daraja.
        await tool.handler(callArgs, createDryRunClient());
        logToolCall({
          tool: name,
          args: callArgs,
          status: "ok",
          durationMs: elapsedMs(startedAt),
          dryRun: true,
          mode: "dry-run",
          environment,
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                { dryRun: true, tool: name, arguments: redact(callArgs) },
                null,
                2,
              ),
            },
          ],
        };
      }

      if (gatedMoneyCall) {
        const supplied = callArgs.confirmationToken;
        if (
          typeof supplied !== "string" ||
          confirmationToken === undefined ||
          !constantTimeEqual(supplied, confirmationToken)
        ) {
          throw new Error(
            "confirmationToken is required for privileged tools in production",
          );
        }
      }

      const { confirmationToken: _confirmationToken, ...handlerArgs } = callArgs;
      const result = await tool.handler(handlerArgs, client);
      logToolCall({
        tool: name,
        args: callArgs,
        status: "ok",
        durationMs: elapsedMs(startedAt),
        mode: gatedMoneyCall ? "confirmed" : "normal",
        environment,
      });
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    } catch (error) {
      const message = scrubSecrets(error instanceof Error ? error.message : String(error));
      logToolCall({
        tool: name,
        args: callArgs,
        status: "error",
        durationMs: elapsedMs(startedAt),
        error: message,
        mode: gatedMoneyCall ? (dryRun ? "dry-run" : "confirmed") : "normal",
        ...(gatedMoneyCall && dryRun ? { dryRun: true } : {}),
        environment,
      });
      return {
        content: [{ type: "text", text: `Error: ${message}` }],
        isError: true,
      };
    }
  });

  return server;
}
