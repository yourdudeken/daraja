# Build stage
FROM node:22-alpine AS builder
WORKDIR /app

# npm 10.x (shipped with node:22) hits an arborist bug resolving this
# dependency tree ("Cannot read properties of null (reading 'edgesOut')").
# Pin npm 11, which fixes it.
RUN npm install -g npm@11.19.1

# The MCP consumes the workspace TypeScript SDK via a local file dependency.
# Build the SDK first: its package exports point at dist/, which is not
# committed, and mcp/node_modules/daraja-sdk-ts links to this directory.
COPY sdks/typescript/package.json sdks/typescript/package-lock.json ./sdks/typescript/
RUN npm --prefix sdks/typescript ci
COPY sdks/typescript/tsconfig.json sdks/typescript/tsup.config.ts ./sdks/typescript/
COPY sdks/typescript/src/ ./sdks/typescript/src/
RUN npm --prefix sdks/typescript run build

# Install the MCP after the local SDK exists, then compile the server.
COPY mcp/package.json mcp/package-lock.json ./mcp/
RUN npm --prefix mcp ci
COPY mcp/tsconfig.json ./mcp/
COPY mcp/src/ ./mcp/src/
RUN npm --prefix mcp run build

# Drop dev dependencies before the runtime stage. The SDK is copied too
# because the local dependency is a symlink and must remain resolvable.
RUN npm --prefix sdks/typescript prune --omit=dev && npm --prefix mcp prune --omit=dev

# Runtime stage
FROM node:22-alpine
WORKDIR /app
RUN apk add --no-cache tini

COPY --from=builder /app/sdks/typescript/ ./sdks/typescript/
COPY --from=builder /app/mcp/dist/ ./mcp/dist/
COPY --from=builder /app/mcp/package.json ./mcp/
COPY --from=builder /app/mcp/node_modules/ ./mcp/node_modules/

WORKDIR /app/mcp

ENV NODE_ENV=production
ENV DARAJA_MCP_MODE=http
ENV MCP_PORT=3999
# Bind all container interfaces: the Docker network / published port is the
# trust boundary, and 127.0.0.1 inside the container would make the published
# port unreachable from the host. Keep MCP_AUTH_REQUIRED=true (default) so the
# exposed endpoint still requires a credential.
ENV MCP_HOST=0.0.0.0
ENV MCP_AUTH_REQUIRED=true

# Create non-root user
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
RUN chown -R appuser:appgroup /app

USER appuser

EXPOSE 3999

ENTRYPOINT ["tini", "--"]
CMD ["node", "dist/index.js"]