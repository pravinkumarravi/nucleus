import { NucleusSdkError } from "./errors.js";

export const NUCLEUS_PROTOCOL = "nucleus:" as const;
export const NUCLEUS_SCHEME = "nucleus://" as const;
export const NUCLEUS_DEFAULT_HOST = "app" as const;
export const NUCLEUS_VERSION = "0.1.0" as const;

export interface ParsedNucleusUrl {
  readonly protocol: "nucleus:";
  readonly host: string;
  readonly path: string;
  readonly href: string;
}

export function isNucleusUrl(url: string): boolean {
  return url.toLowerCase().startsWith(NUCLEUS_SCHEME);
}

export function buildNucleusUrl(
  entryPath: string = "index.html",
  host: string = NUCLEUS_DEFAULT_HOST
): string {
  const cleanHost = host.trim().replace(/^\/+|\/+$/g, "");
  if (cleanHost.length === 0) {
    throw new NucleusSdkError("ERR_INVALID_URL", "Nucleus URL host cannot be empty.");
  }

  const trimmed = entryPath.trim();
  if (isNucleusUrl(trimmed)) {
    return trimmed;
  }

  const normalized = trimmed.replaceAll("\\", "/").replace(/^\/+/, "");
  const segments = normalized.length > 0 ? normalized.split("/") : ["index.html"];
  for (const seg of segments) {
    if (seg === "..") {
      throw new NucleusSdkError(
        "ERR_INVALID_URL",
        `Nucleus URL path must not traverse parent directories: "${entryPath}".`
      );
    }
  }
  return `${NUCLEUS_SCHEME}${cleanHost}/${segments.join("/")}`;
}

export function parseNucleusUrl(url: string): ParsedNucleusUrl {
  if (!isNucleusUrl(url)) {
    throw new NucleusSdkError(
      "ERR_INVALID_URL",
      `Expected nucleus:// URL, received "${url}".`
    );
  }
  const rest = url.slice(NUCLEUS_SCHEME.length).split("#")[0]?.split("?")[0] ?? "";
  const slashIdx = rest.indexOf("/");
  const host = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
  const path = slashIdx >= 0 ? rest.slice(slashIdx + 1) : "index.html";
  if (host.length === 0) {
    throw new NucleusSdkError("ERR_INVALID_URL", `Missing host in nucleus:// URL: "${url}".`);
  }
  return {
    protocol: NUCLEUS_PROTOCOL,
    host,
    path: path.length > 0 ? path : "index.html",
    href: `${NUCLEUS_SCHEME}${host}/${path.length > 0 ? path : "index.html"}`
  };
}
