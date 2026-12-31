export { NucleusSdkError, type NucleusSdkErrorCode } from "./errors.js";

export {
  NUCLEUS_PROTOCOL,
  NUCLEUS_SCHEME,
  NUCLEUS_DEFAULT_HOST,
  NUCLEUS_VERSION,
  isNucleusUrl,
  buildNucleusUrl,
  parseNucleusUrl,
  type ParsedNucleusUrl
} from "./protocol.js";

export {
  type JsonPrimitive,
  type JsonValue,
  type JsonObject,
  type JsonArray,
  type NucleusPlatform,
  type WindowState,
  type WindowOptions,
  type WindowHandle,
  type IpcHandler,
  type IpcInvokeOptions,
  type NativeBridgeAdapter,
  type IpcBridge,
  type NucleusWindowHost,
  type NucleusQuickJsHost
} from "./types.js";

export { createIpc, ipc, DEFAULT_IPC_TIMEOUT_MS } from "./ipc.js";
export { createWindow } from "./window.js";
export {
  detectPlatform,
  getNucleusRuntimeInfo,
  type NucleusRuntimeInfo
} from "./runtime.js";

export {
  CORE_CAPABILITY_CHANNELS,
  createPluginRegistry,
  createNucleus,
  nucleus,
  type NucleusCapabilityPermission,
  type AlertButton,
  type AlertOptions,
  type AlertResult,
  type NotificationOptions,
  type NotificationResult,
  type CameraFacing,
  type CameraCaptureOptions,
  type CameraCaptureResult,
  type NucleusPluginContext,
  type NucleusPlugin,
  type PluginRegistry,
  type NucleusClient
} from "./capabilities.js";
