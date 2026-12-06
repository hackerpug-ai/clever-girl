import type { ClientCallOptions, ClientCallResult } from "./client.ts";
import { DEFAULT_USER_AGENT, type ResolvedServiceConfig } from "./config.ts";
import type { NormalizedOperation } from "./contract.ts";

/**
 * HTTP transport for the generated client.
 *
 * Sends one prepared request with `fetch`, replaces any caller or configured
 * `User-Agent` (and `Content-Type` when sending JSON), refuses redirects, bounds
 * the decoded reply stream, and classifies timeouts, redirects, and lost replies
 * without retrying state-changing calls.
 */

export type PreparedRequest = {
  readonly url: string;
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly extraHeaders: Readonly<Record<string, string>>;
  readonly body?: string;
};

/** Reads a Web ReadableStream with a strict byte ceiling; cancels immediately on overflow. */
export async function readBoundedStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: "response_too_large" }
  | { readonly ok: false; readonly reason: "read_failed"; readonly error: unknown }
> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        const combined = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, offset);
          offset += chunk.length;
        }
        return { ok: true, bytes: combined };
      }
      if (value === undefined) continue;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, reason: "response_too_large" };
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    return { ok: false, reason: "read_failed", error };
  }
}

function codeOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const candidate = error as { code?: unknown; cause?: { code?: unknown } };
  if (typeof candidate.code === "string") return candidate.code;
  return typeof candidate.cause?.code === "string" ? candidate.cause.code : undefined;
}

function isTimeoutOrAbort(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === "TimeoutError" || name === "AbortError";
}

function classifyFetchError(operation: NormalizedOperation, error: unknown): ClientCallResult {
  const code = codeOf(error);
  if (code === "UnexpectedRedirect") {
    return { ok: false, error: "request_failed", reason: "redirect_refused" };
  }
  const timedOut = isTimeoutOrAbort(error);
  if (operation.mutating) {
    return {
      ok: false,
      error: "unknown_outcome",
      reason: timedOut ? "timeout_after_send" : "connection_lost_after_send",
    };
  }
  return {
    ok: false,
    error: "service_unavailable",
    reason: timedOut ? "timeout" : "network_error",
  };
}

/**
 * The headers to send. The client's own User-Agent, and its Content-Type for a JSON
 * body, replace every other value however its name is spelled. A replaced value is
 * dropped before `fetch` checks it, so it cannot stop the request. `fetch` merges all
 * other headers as usual.
 */
function requestHeaders(
  request: PreparedRequest,
  resolvedHeaders: Readonly<Record<string, string>>,
  userAgent: string,
): Record<string, string> {
  const own: Record<string, string> = {
    "user-agent": userAgent,
    ...(request.body !== undefined ? { "content-type": "application/json" } : {}),
  };
  const others = Object.entries({ ...resolvedHeaders, ...request.extraHeaders }).filter(
    ([name]) => !Object.hasOwn(own, name.toLowerCase()),
  );
  return { ...Object.fromEntries(others), ...own };
}

export async function executeRequest(
  request: PreparedRequest,
  service: ResolvedServiceConfig,
  operation: NormalizedOperation,
  resolvedHeaders: Readonly<Record<string, string>>,
  options: ClientCallOptions,
): Promise<
  | { readonly ok: true; readonly status: number; readonly text: string }
  | { readonly ok: false; readonly result: ClientCallResult }
> {
  let response: Response;
  try {
    response = await fetch(request.url, {
      method: request.method,
      headers: requestHeaders(request, resolvedHeaders, options.userAgent ?? DEFAULT_USER_AGENT),
      ...(request.body !== undefined ? { body: request.body } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(service.timeoutMs),
    });
  } catch (error) {
    return { ok: false, result: classifyFetchError(operation, error) };
  }

  const bodyRead =
    response.body === null
      ? { ok: true as const, bytes: new Uint8Array(0) }
      : await readBoundedStream(response.body, service.maxResponseBytes);
  if (!bodyRead.ok) {
    void response.body?.cancel().catch(() => {});
    // A reply cut off mid-body is as lost as one cut off before its headers: the
    // service may already have applied a state-changing call.
    if (bodyRead.reason === "read_failed") {
      return { ok: false, result: classifyFetchError(operation, bodyRead.error) };
    }
    return {
      ok: false,
      result: {
        ok: false,
        error: "response_too_large",
        reason: bodyRead.reason,
        status: response.status,
      },
    };
  }
  const text = new TextDecoder().decode(bodyRead.bytes);
  return { ok: true, status: response.status, text };
}
