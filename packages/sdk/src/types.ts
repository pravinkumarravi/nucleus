export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
  readonly [key: string]: JsonValue;
}
export type JsonArray = readonly JsonValue[];

export type NucleusPlatform = "desktop" | "android" | "ios" | "web" | "quickjs";

export type WindowState = "open" | "closed";

export interface WindowOptions {
  readonly id?: string;
  readonly title: string;
  readonly width?: number;
  readonly height?: number;
  readonly resizable?: boolean;
  readonly url?: string;
  readonly entry?: string;
}

export interface WindowHandle {
  readonly id: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly resizable: boolean;
  readonly url: string;
  readonly state: WindowState;
  navigate(target: string): void;
  setTitle(title: string): void;
  resize(width: number, height: number): void;
  close(): void;
}

export type IpcHandler<
  TPayload extends JsonValue = JsonValue,
  TResult extends JsonValue = JsonValue
> = (payload: TPayload) => TResult | Promise<TResult>;

export interface IpcInvokeOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface NativeBridgeAdapter {
  readonly platform: NucleusPlatform;
  readonly protocol: string;
  invoke(
    channel: string,
    payloadJson: string,
    options?: IpcInvokeOptions
  ): string | Promise<string>;
}

export interface IpcBridge {
  invoke<
    TResult extends JsonValue = JsonValue,
    TPayload extends JsonValue = JsonValue
  >(
    channel: string,
    payload?: TPayload,
    options?: IpcInvokeOptions
  ): Promise<TResult>;
  handle<
    TPayload extends JsonValue = JsonValue,
    TResult extends JsonValue = JsonValue
  >(
    channel: string,
    handler: IpcHandler<TPayload, TResult>
  ): () => void;
  removeHandler(channel: string): boolean;
  hasHandler(channel: string): boolean;
  listChannels(): readonly string[];
  setAdapter(adapter: NativeBridgeAdapter | undefined): void;
}

export interface NucleusWindowHost {
  readonly __NUCLEUS_BRIDGE__?: NativeBridgeAdapter;
}

export interface NucleusQuickJsHost {
  readonly __nucleus?: {
    readonly protocol: string;
    readonly ipc: {
      invoke(channel: string, payloadJson: string): string;
      handle(channel: string, fn: (payloadJson: string) => string): void;
    };
  };
}
