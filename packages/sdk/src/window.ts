import { NucleusSdkError } from "./errors.js";
import { buildNucleusUrl } from "./protocol.js";
import type { WindowHandle, WindowOptions, WindowState } from "./types.js";

let windowCounter = 0;

function assertPositiveDimension(value: number, label: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new NucleusSdkError(
      "ERR_INVALID_WINDOW_OPTIONS",
      `Window ${label} must be a positive integer, received ${String(value)}.`
    );
  }
  return value;
}

export function createWindow(options: WindowOptions): WindowHandle {
  const titleTrimmed = options.title.trim();
  if (titleTrimmed.length === 0) {
    throw new NucleusSdkError(
      "ERR_INVALID_WINDOW_OPTIONS",
      "Window title must be a non-empty string."
    );
  }

  let currentTitle = titleTrimmed;
  let currentWidth = assertPositiveDimension(options.width ?? 1024, "width");
  let currentHeight = assertPositiveDimension(options.height ?? 720, "height");
  const resizable = options.resizable ?? true;
  let currentUrl = buildNucleusUrl(options.url ?? options.entry ?? "index.html");
  let currentState: WindowState = "open";

  windowCounter += 1;
  const id = options.id?.trim() || `nucleus-win-${windowCounter}`;

  const ensureOpen = (): void => {
    if (currentState !== "open") {
      throw new NucleusSdkError(
        "ERR_WINDOW_CLOSED",
        `Window "${id}" is already closed.`
      );
    }
  };

  return {
    get id(): string {
      return id;
    },
    get title(): string {
      return currentTitle;
    },
    get width(): number {
      return currentWidth;
    },
    get height(): number {
      return currentHeight;
    },
    get resizable(): boolean {
      return resizable;
    },
    get url(): string {
      return currentUrl;
    },
    get state(): WindowState {
      return currentState;
    },
    navigate(target: string): void {
      ensureOpen();
      currentUrl = buildNucleusUrl(target);
    },
    setTitle(title: string): void {
      ensureOpen();
      const next = title.trim();
      if (next.length === 0) {
        throw new NucleusSdkError(
          "ERR_INVALID_WINDOW_OPTIONS",
          "Window title must be a non-empty string."
        );
      }
      currentTitle = next;
    },
    resize(width: number, height: number): void {
      ensureOpen();
      currentWidth = assertPositiveDimension(width, "width");
      currentHeight = assertPositiveDimension(height, "height");
    },
    close(): void {
      currentState = "closed";
    }
  };
}
