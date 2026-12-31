import { NucleusSdkError } from "./errors.js";
import type {
  IpcBridge,
  IpcHandler,
  IpcInvokeOptions,
  JsonValue,
  NativeBridgeAdapter,
  NucleusQuickJsHost,
  NucleusWindowHost
} from "./types.js";

export const DEFAULT_IPC_TIMEOUT_MS = 15_000 as const;

function validateChannel(channel: string): string {
  const trimmed = channel.trim();
  if (trimmed.length === 0) {
    throw new NucleusSdkError("ERR_INVALID_CHANNEL", "IPC channel must be a non-empty string.");
  }
  return trimmed;
}

function detectDefaultAdapter(): NativeBridgeAdapter | undefined {
  const g = globalThis as unknown as NucleusWindowHost & NucleusQuickJsHost;
  if (g.__NUCLEUS_BRIDGE__ !== undefined) {
    return g.__NUCLEUS_BRIDGE__;
  }
  if (g.__nucleus !== undefined) {
    const qjs = g.__nucleus;
    return {
      platform: "quickjs",
      protocol: qjs.protocol,
      invoke: (channel: string, payloadJson: string) => qjs.ipc.invoke(channel, payloadJson)
    };
  }
  return undefined;
}

function parseJsonResponse<TResult extends JsonValue>(raw: string, channel: string): TResult {
  if (raw.length === 0) {
    return null as TResult;
  }
  try {
    return JSON.parse(raw) as TResult;
  } catch (err) {
    throw new NucleusSdkError(
      "ERR_IPC_INVOCATION_FAILED",
      `IPC channel "${channel}" returned invalid JSON: ${raw}`,
      { cause: err }
    );
  }
}

function withTimeoutAndAbort<T>(
  channel: string,
  operation: () => Promise<T>,
  options?: IpcInvokeOptions
): Promise<T> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_IPC_TIMEOUT_MS;
  const signal = options?.signal;

  if (signal?.aborted) {
    return Promise.reject(
      new NucleusSdkError("ERR_IPC_ABORTED", `IPC call "${channel}" was aborted before starting.`)
    );
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = (): void => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (signal !== undefined) {
        signal.removeEventListener("abort", onAbort);
      }
    };

    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new NucleusSdkError("ERR_IPC_ABORTED", `IPC call "${channel}" was aborted.`));
    };

    if (signal !== undefined) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(
          new NucleusSdkError(
            "ERR_IPC_TIMEOUT",
            `IPC call "${channel}" timed out after ${timeoutMs}ms.`
          )
        );
      }, timeoutMs);
    }

    operation().then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (err: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
    );
  });
}

export function createIpc(initialAdapter?: NativeBridgeAdapter): IpcBridge {
  const handlers = new Map<string, IpcHandler>();
  let explicitAdapter: NativeBridgeAdapter | undefined = initialAdapter;

  const bridge: IpcBridge = {
    async invoke<
      TResult extends JsonValue = JsonValue,
      TPayload extends JsonValue = JsonValue
    >(
      channel: string,
      payload?: TPayload,
      options?: IpcInvokeOptions
    ): Promise<TResult> {
      const validChannel = validateChannel(channel);
      const localHandler = handlers.get(validChannel);
      const safePayload: JsonValue = payload === undefined ? null : payload;

      if (localHandler !== undefined) {
        return withTimeoutAndAbort<TResult>(
          validChannel,
          async () => {
            try {
              const result = await localHandler(safePayload);
              return result as TResult;
            } catch (err) {
              if (err instanceof NucleusSdkError) throw err;
              throw new NucleusSdkError(
                "ERR_IPC_INVOCATION_FAILED",
                `IPC handler "${validChannel}" failed: ${err instanceof Error ? err.message : String(err)}`,
                { cause: err }
              );
            }
          },
          options
        );
      }

      const adapter = explicitAdapter ?? detectDefaultAdapter();
      if (adapter === undefined) {
        throw new NucleusSdkError(
          "ERR_IPC_HANDLER_NOT_FOUND",
          `No IPC handler or native bridge registered for channel "${validChannel}".`
        );
      }

      const rawResponse = await withTimeoutAndAbort<string>(
        validChannel,
        async () => {
          try {
            return await adapter.invoke(
              validChannel,
              JSON.stringify(safePayload),
              options
            );
          } catch (err) {
            if (err instanceof NucleusSdkError) throw err;
            throw new NucleusSdkError(
              "ERR_IPC_INVOCATION_FAILED",
              `Native IPC invocation failed for "${validChannel}": ${err instanceof Error ? err.message : String(err)}`,
              { cause: err }
            );
          }
        },
        options
      );

      return parseJsonResponse<TResult>(rawResponse, validChannel);
    },

    handle<
      TPayload extends JsonValue = JsonValue,
      TResult extends JsonValue = JsonValue
    >(channel: string, handler: IpcHandler<TPayload, TResult>): () => void {
      const validChannel = validateChannel(channel);
      const wrapped: IpcHandler = (payload) => handler(payload as TPayload);
      handlers.set(validChannel, wrapped);

      const g = globalThis as unknown as NucleusQuickJsHost;
      if (g.__nucleus !== undefined && explicitAdapter === undefined) {
        g.__nucleus.ipc.handle(validChannel, (payloadJson) => {
          const parsed = JSON.parse(payloadJson) as TPayload;
          const out = handler(parsed);
          return JSON.stringify(out);
        });
      }

      return () => {
        if (handlers.get(validChannel) === wrapped) {
          handlers.delete(validChannel);
        }
      };
    },

    removeHandler(channel: string): boolean {
      const validChannel = validateChannel(channel);
      return handlers.delete(validChannel);
    },

    hasHandler(channel: string): boolean {
      const validChannel = validateChannel(channel);
      return handlers.has(validChannel);
    },

    listChannels(): readonly string[] {
      return [...handlers.keys()].sort();
    },

    setAdapter(adapter: NativeBridgeAdapter | undefined): void {
      explicitAdapter = adapter;
    }
  };

  return bridge;
}

export const ipc: IpcBridge = createIpc();
