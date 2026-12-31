import { NucleusSdkError, type NucleusSdkErrorCode } from "./errors.js";
import { ipc as defaultIpc } from "./ipc.js";
import type { IpcBridge, IpcInvokeOptions, JsonObject, JsonValue } from "./types.js";

export type NucleusCapabilityPermission = "camera" | "notifications" | "alerts";

export const CORE_CAPABILITY_CHANNELS = {
  alertShow: "nucleus:alert.show",
  notifyShow: "nucleus:notify.show",
  cameraCapture: "nucleus:camera.capture"
} as const;

export interface AlertButton {
  readonly label: string;
  readonly role?: "default" | "cancel" | "destructive";
}

export interface AlertOptions {
  readonly title: string;
  readonly message: string;
  readonly buttons?: readonly AlertButton[];
}

export interface AlertResult {
  readonly buttonIndex: number;
  readonly label: string;
  readonly dismissed: boolean;
}

export interface NotificationOptions {
  readonly title: string;
  readonly body: string;
  readonly id?: string;
  readonly channel?: string;
}

export interface NotificationResult {
  readonly shown: boolean;
  readonly id: string;
  readonly channel: string;
  readonly backend?: string;
}

export type CameraFacing = "front" | "back";

export interface CameraCaptureOptions {
  readonly quality?: number;
  readonly facing?: CameraFacing;
}

export interface CameraCaptureResult {
  readonly uri: string;
  readonly mimeType: string;
  readonly width?: number;
  readonly height?: number;
  readonly facing: CameraFacing;
}

export interface NucleusPluginContext {
  readonly ipc: IpcBridge;
}

export interface NucleusPlugin<TApi = unknown> {
  readonly name: string;
  readonly version: string;
  readonly permissions?: readonly string[];
  setup(context: NucleusPluginContext): TApi;
  teardown?(): void;
}

export interface PluginRegistry {
  register<TApi>(plugin: NucleusPlugin<TApi>): TApi;
  get<TApi = unknown>(name: string): TApi | undefined;
  has(name: string): boolean;
  list(): readonly string[];
  unregister(name: string): boolean;
}

export interface NucleusClient {
  readonly ipc: IpcBridge;
  readonly alert: {
    show(options: AlertOptions, callOptions?: IpcInvokeOptions): Promise<AlertResult>;
  };
  readonly notify: {
    show(
      options: NotificationOptions,
      callOptions?: IpcInvokeOptions
    ): Promise<NotificationResult>;
  };
  readonly camera: {
    capture(
      options?: CameraCaptureOptions,
      callOptions?: IpcInvokeOptions
    ): Promise<CameraCaptureResult>;
  };
  readonly plugins: PluginRegistry;
}

const KNOWN_ERROR_CODES: readonly NucleusSdkErrorCode[] = [
  "ERR_PERMISSION_DENIED",
  "ERR_UNAVAILABLE",
  "ERR_CANCELLED",
  "ERR_IPC_TIMEOUT",
  "ERR_IPC_ABORTED",
  "ERR_INVALID_CAPABILITY_OPTIONS"
];

function extractStructuredError(err: unknown): NucleusSdkError {
  if (err instanceof NucleusSdkError) {
    if (err.code === "ERR_IPC_INVOCATION_FAILED") {
      for (const code of KNOWN_ERROR_CODES) {
        if (err.message.includes(code)) {
          return new NucleusSdkError(code, err.message, { cause: err });
        }
      }
      if (/permission denied/i.test(err.message)) {
        return new NucleusSdkError("ERR_PERMISSION_DENIED", err.message, { cause: err });
      }
      if (/cancelled|canceled/i.test(err.message)) {
        return new NucleusSdkError("ERR_CANCELLED", err.message, { cause: err });
      }
      if (/unavailable|not supported|no camera/i.test(err.message)) {
        return new NucleusSdkError("ERR_UNAVAILABLE", err.message, { cause: err });
      }
    }
    return err;
  }
  const msg = err instanceof Error ? err.message : String(err);
  for (const code of KNOWN_ERROR_CODES) {
    if (msg.includes(code)) {
      return new NucleusSdkError(code, msg, { cause: err });
    }
  }
  return new NucleusSdkError("ERR_IPC_INVOCATION_FAILED", msg, { cause: err });
}

function assertNonEmpty(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new NucleusSdkError(
      "ERR_INVALID_CAPABILITY_OPTIONS",
      `Expected non-empty string for "${field}".`
    );
  }
  return value.trim();
}

function checkNativeResultError(res: JsonValue): void {
  if (typeof res === "object" && res !== null && !Array.isArray(res)) {
    const obj = res as JsonObject;
    const errCode = obj["errorCode"];
    const errMsg = typeof obj["error"] === "string" ? obj["error"] : undefined;
    if (typeof errCode === "string") {
      const matched = KNOWN_ERROR_CODES.find((c) => c === errCode);
      if (matched !== undefined) {
        throw new NucleusSdkError(matched, errMsg ?? `Capability failed: ${matched}`);
      }
    }
  }
}

export function createPluginRegistry(ipc: IpcBridge): PluginRegistry {
  const entries = new Map<string, { readonly plugin: NucleusPlugin; readonly api: unknown }>();

  return {
    register<TApi>(plugin: NucleusPlugin<TApi>): TApi {
      const name = assertNonEmpty(plugin.name, "plugin.name");
      if (entries.has(name)) {
        throw new NucleusSdkError(
          "ERR_PLUGIN_ALREADY_REGISTERED",
          `Plugin "${name}" is already registered.`
        );
      }
      const api = plugin.setup({ ipc });
      entries.set(name, { plugin, api });
      return api;
    },

    get<TApi = unknown>(name: string): TApi | undefined {
      return entries.get(name)?.api as TApi | undefined;
    },

    has(name: string): boolean {
      return entries.has(name);
    },

    list(): readonly string[] {
      return [...entries.keys()].sort();
    },

    unregister(name: string): boolean {
      const existing = entries.get(name);
      if (!existing) return false;
      existing.plugin.teardown?.();
      entries.delete(name);
      return true;
    }
  };
}

let notifySeq = 0;

export function createNucleus(ipc: IpcBridge = defaultIpc): NucleusClient {
  const plugins = createPluginRegistry(ipc);

  return {
    ipc,
    plugins,

    alert: {
      async show(
        options: AlertOptions,
        callOptions?: IpcInvokeOptions
      ): Promise<AlertResult> {
        const title = assertNonEmpty(options.title, "alert.title");
        const message = assertNonEmpty(options.message, "alert.message");
        const buttons: readonly AlertButton[] =
          options.buttons && options.buttons.length > 0
            ? options.buttons
            : [{ label: "OK", role: "default" }];
        for (const btn of buttons) {
          assertNonEmpty(btn.label, "alert.buttons[].label");
        }

        const payload: JsonObject = {
          title,
          message,
          buttons: buttons.map((b) => ({
            label: b.label.trim(),
            role: b.role ?? "default"
          }))
        };

        try {
          const raw = await ipc.invoke<JsonValue, JsonObject>(
            CORE_CAPABILITY_CHANNELS.alertShow,
            payload,
            callOptions
          );
          checkNativeResultError(raw);
          const obj = raw as unknown as AlertResult;
          return {
            buttonIndex: typeof obj.buttonIndex === "number" ? obj.buttonIndex : 0,
            label: typeof obj.label === "string" ? obj.label : (buttons[0]?.label ?? "OK"),
            dismissed: obj.dismissed === true
          };
        } catch (err) {
          throw extractStructuredError(err);
        }
      }
    },

    notify: {
      async show(
        options: NotificationOptions,
        callOptions?: IpcInvokeOptions
      ): Promise<NotificationResult> {
        const title = assertNonEmpty(options.title, "notify.title");
        const body = assertNonEmpty(options.body, "notify.body");
        notifySeq += 1;
        const id = options.id?.trim() || `nucleus-note-${notifySeq}`;
        const channel = options.channel?.trim() || "default";

        const payload: JsonObject = { title, body, id, channel };

        try {
          const raw = await ipc.invoke<JsonValue, JsonObject>(
            CORE_CAPABILITY_CHANNELS.notifyShow,
            payload,
            callOptions
          );
          checkNativeResultError(raw);
          const obj = raw as unknown as NotificationResult;
          return {
            shown: obj.shown !== false,
            id: typeof obj.id === "string" ? obj.id : id,
            channel: typeof obj.channel === "string" ? obj.channel : channel,
            ...(typeof obj.backend === "string" ? { backend: obj.backend } : {})
          };
        } catch (err) {
          throw extractStructuredError(err);
        }
      }
    },

    camera: {
      async capture(
        options: CameraCaptureOptions = {},
        callOptions?: IpcInvokeOptions
      ): Promise<CameraCaptureResult> {
        const quality = options.quality ?? 0.85;
        if (typeof quality !== "number" || !Number.isFinite(quality) || quality <= 0 || quality > 1) {
          throw new NucleusSdkError(
            "ERR_INVALID_CAPABILITY_OPTIONS",
            `Expected camera.quality in (0, 1], received ${String(quality)}.`
          );
        }
        const facing: CameraFacing = options.facing ?? "back";
        if (facing !== "front" && facing !== "back") {
          throw new NucleusSdkError(
            "ERR_INVALID_CAPABILITY_OPTIONS",
            `Invalid camera.facing "${String(facing)}". Expected "front" or "back".`
          );
        }

        const payload: JsonObject = { quality, facing };

        try {
          const raw = await ipc.invoke<JsonValue, JsonObject>(
            CORE_CAPABILITY_CHANNELS.cameraCapture,
            payload,
            callOptions
          );
          checkNativeResultError(raw);
          const obj = raw as unknown as CameraCaptureResult;
          if (typeof obj.uri !== "string" || obj.uri.length === 0) {
            throw new NucleusSdkError(
              "ERR_UNAVAILABLE",
              "Camera capture did not return a valid media URI."
            );
          }
          return {
            uri: obj.uri,
            mimeType: typeof obj.mimeType === "string" ? obj.mimeType : "image/jpeg",
            facing: obj.facing === "front" ? "front" : facing,
            ...(typeof obj.width === "number" ? { width: obj.width } : {}),
            ...(typeof obj.height === "number" ? { height: obj.height } : {})
          };
        } catch (err) {
          throw extractStructuredError(err);
        }
      }
    }
  };
}

export const nucleus: NucleusClient = createNucleus(defaultIpc);
