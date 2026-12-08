import * as z from "zod/v4";
import { defineSharedTool, LOCAL_READ } from "../tool.ts";

export interface AssetToolOptions {
  /** Allow loopback/private/reserved hosts, for local development or tailnet deployments. Default false. */
  allowPrivateHosts?: boolean;
  /** Allow http:// or https:// on loopback hosts (127.0.0.1, localhost, ::1) while still blocking other private/reserved hosts. Default false. */
  allowLoopback?: boolean;
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[/u, "").replace(/\]$/u, "");
  return host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "127.0.0.1" || host.startsWith("127.");
}

function isPrivateOrReservedIpv4(octets: number[]): boolean {
  if (octets.some((n) => n > 255)) return true;
  const a = octets[0] as number;
  const b = octets[1] as number;
  const c = octets[2] as number;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function isPrivateOrReservedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[/u, "").replace(/\]$/u, "");
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "::") return true;
  if (host.startsWith("::ffff:")) {
    const mapped = host.slice("::ffff:".length);
    const v4Match = mapped.match(/^\d{1,3}(\.\d{1,3}){3}$/u);
    if (v4Match) return isPrivateOrReservedIpv4(v4Match[0].split(".").map(Number));
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1]!, 16);
      const lo = Number.parseInt(hexMatch[2]!, 16);
      return isPrivateOrReservedIpv4([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff]);
    }
  }
  if (host.includes(":")) {
    return /^(fc|fd|fe[89ab])/u.test(host);
  }
  const match = host.match(/^\d{1,3}(\.\d{1,3}){3}$/u);
  if (!match) return false;
  return isPrivateOrReservedIpv4(match[0].split(".").map(Number));
}

/** Validate an asset service base URL before any fetch: http(s) bare origin, no credentials, no private/reserved host unless allowed. */
export function assertSafeAssetBaseUrl(raw: string, options: AssetToolOptions = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("asset base URL is not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("asset base URL must use http or https");
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    throw new Error("asset base URL must be a bare origin (no path, query, or fragment)");
  }
  if (url.username !== "" || url.password !== "") {
    throw new Error("asset base URL must not embed credentials");
  }
  const loopback = isLoopbackHost(url.hostname);
  if (!options.allowPrivateHosts && !(options.allowLoopback && loopback) && isPrivateOrReservedHost(url.hostname)) {
    throw new Error(
      "asset base URL points to a loopback/private/reserved host; pass allowPrivateHosts (L10N_ASSET_ALLOW_PRIVATE_HOSTS=1) if this is intended",
    );
  }
  if (url.protocol === "http:" && !loopback && !options.allowPrivateHosts) {
    throw new Error("asset base URL must use https unless it points at loopback");
  }
  return url;
}

const count = z.number().int().nonnegative();

export function createAssetServiceTool(name: string, baseUrl: URL | undefined) {
  return defineSharedTool(name, {
    title: "Read company localization assets",
    description: "Read the configured company asset service. Choose health for availability, glossary for terminology, or tm for translation memory. Use nextOffset with the same view to page through entries.",
    annotations: { ...LOCAL_READ, openWorldHint: true },
    inputSchema: {
      view: z.enum(["health", "glossary", "tm"]).optional().describe("Asset view. Defaults to health."),
      offset: count.optional().describe("Zero-based entry offset for glossary or tm views. Defaults to 0."),
      maxEntries: z.number().int().min(1).max(500).optional().describe("Maximum entries returned per page (1-500). Defaults to 100."),
    },
    outputSchema: {
      ok: z.boolean().optional(),
      entries: z.array(z.record(z.string(), z.unknown())).optional(),
      total: count.optional(),
      offset: count.optional(),
      limit: z.number().int().positive().optional(),
      nextOffset: count.nullable().optional(),
    },
  }, async ({ view = "health", offset = 0, maxEntries = 100 }, signal) => {
    if (!baseUrl) throw new Error("Asset endpoint is not configured.");
    const timeout = AbortSignal.timeout(15_000);
    const response = await fetch(new URL(view, baseUrl), {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: "error",
    });
    if (!response.ok) throw new Error(`Asset service returned ${response.status}.`);
    const value = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Asset service returned an invalid JSON payload.");
    }
    if (view !== "health" && Array.isArray((value as { entries?: unknown }).entries)) {
      const allEntries = (value as { entries: unknown[] }).entries;
      const entries = allEntries.slice(offset, offset + maxEntries);
      const next = offset + entries.length;
      return {
        ...(value as Record<string, unknown>),
        entries,
        total: allEntries.length,
        offset,
        limit: maxEntries,
        nextOffset: entries.length > 0 && next < allEntries.length ? next : null,
      };
    }
    return value as Record<string, unknown>;
  });
}
