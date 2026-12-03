import type { ConfigRefusalCode } from "./config.ts";

const MAX_URL_BYTES = 2048;

const PATH_DOT_SEGMENT_PATTERN = /(?:^|\/)\.\.?(?:\/|$)/;
const ENCODED_FORBIDDEN_PATH_PATTERN = /%00|%2f|%5c/i;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** HTTPS is always permitted; loopback HTTP needs an own `allowLoopbackHttp: true`. */
export type UrlTransport = "https" | "loopback_http";

export type ParsedDestinationUrl =
  | { readonly ok: true; readonly url: string; readonly transport: UrlTransport }
  | { readonly ok: false; readonly code: ConfigRefusalCode };

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function hasAsciiControl(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function hasUrlControlOrSpace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

function safeDecodeSegment(rawPath: string): string | null {
  try {
    return decodeURIComponent(rawPath);
  } catch {
    return null;
  }
}

function hasForbiddenUrlPath(rawUrl: string): boolean {
  const schemeEnd = rawUrl.indexOf("://");
  if (schemeEnd < 0) return true;
  const afterScheme = rawUrl.slice(schemeEnd + 3);
  const slashIndex = afterScheme.indexOf("/");
  if (slashIndex < 0) return false;
  const rawPath = afterScheme.slice(slashIndex);
  if (
    rawPath.includes("\\") ||
    rawPath.includes("//") ||
    ENCODED_FORBIDDEN_PATH_PATTERN.test(rawPath) ||
    PATH_DOT_SEGMENT_PATTERN.test(rawPath)
  ) {
    return true;
  }
  const decoded = safeDecodeSegment(rawPath);
  if (decoded === null) return true;
  return (
    decoded.includes("\\") ||
    decoded.includes("//") ||
    hasAsciiControl(decoded) ||
    PATH_DOT_SEGMENT_PATTERN.test(decoded)
  );
}

/**
 * The single parse and normalization step for every destination URL: config
 * values (shared or per service), runtime literals and resolved environment
 * references. Both the raw input and the canonical URL it produces must fit the
 * 2048-byte cap. Returns the canonical URL with its transport; loopback
 * permission is applied per consumer by `transportRefusal`.
 */
export function parseDestinationUrl(rawUrl: unknown): ParsedDestinationUrl {
  if (
    typeof rawUrl !== "string" ||
    rawUrl.length === 0 ||
    utf8ByteLength(rawUrl) > MAX_URL_BYTES ||
    hasUrlControlOrSpace(rawUrl)
  ) {
    return { ok: false, code: "invalid_url" };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, code: "invalid_url" };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, code: "url_credentials_forbidden" };
  }
  if (parsed.search !== "" || parsed.hash !== "" || rawUrl.includes("?") || rawUrl.includes("#")) {
    return { ok: false, code: "url_query_or_hash_forbidden" };
  }

  let transport: UrlTransport;
  if (parsed.protocol === "https:") {
    transport = "https";
  } else if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    transport = "loopback_http";
  } else {
    return { ok: false, code: "https_required" };
  }

  if (hasForbiddenUrlPath(rawUrl)) {
    return { ok: false, code: "url_path_traversal_forbidden" };
  }

  const canonical = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  if (hasForbiddenUrlPath(canonical)) {
    return { ok: false, code: "url_path_traversal_forbidden" };
  }
  if (utf8ByteLength(canonical) > MAX_URL_BYTES) {
    return { ok: false, code: "invalid_url" };
  }
  return { ok: true, url: canonical, transport };
}

export function transportRefusal(
  transport: UrlTransport,
  allowLoopbackHttp: boolean,
): ConfigRefusalCode | null {
  return transport === "loopback_http" && !allowLoopbackHttp ? "https_required" : null;
}
