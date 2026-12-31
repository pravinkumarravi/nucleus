import { ipc } from "./ipc.js";
import { NUCLEUS_SCHEME, buildNucleusUrl } from "./protocol.js";
import type { IpcBridge, NucleusPlatform } from "./types.js";

export interface NucleusRuntimeInfo {
  readonly protocol: typeof NUCLEUS_SCHEME;
  readonly entryUrl: string;
  readonly platform: NucleusPlatform;
  readonly ipc: IpcBridge;
}

export function detectPlatform(): NucleusPlatform {
  const g = globalThis as {
    readonly __NUCLEUS_BRIDGE__?: { readonly platform?: NucleusPlatform };
    readonly __nucleus?: unknown;
  };
  if (g.__NUCLEUS_BRIDGE__?.platform) {
    return g.__NUCLEUS_BRIDGE__.platform;
  }
  if (g.__nucleus !== undefined) {
    return "quickjs";
  }
  return "web";
}

export function getNucleusRuntimeInfo(entry: string = "index.html"): NucleusRuntimeInfo {
  return {
    protocol: NUCLEUS_SCHEME,
    entryUrl: buildNucleusUrl(entry),
    platform: detectPlatform(),
    ipc
  };
}
