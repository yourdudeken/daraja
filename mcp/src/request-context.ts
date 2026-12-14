import { AsyncLocalStorage } from "node:async_hooks";

/** Bounded correlation data propagated through an HTTP request. */
export interface RequestContext {
  requestId?: string;
  environment?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function requestContext(): RequestContext {
  return storage.getStore() ?? {};
}
