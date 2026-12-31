export type NucleusSdkErrorCode =
  | "ERR_INVALID_WINDOW_OPTIONS"
  | "ERR_INVALID_CHANNEL"
  | "ERR_INVALID_CAPABILITY_OPTIONS"
  | "ERR_IPC_HANDLER_NOT_FOUND"
  | "ERR_IPC_INVOCATION_FAILED"
  | "ERR_IPC_TIMEOUT"
  | "ERR_IPC_ABORTED"
  | "ERR_PERMISSION_DENIED"
  | "ERR_UNAVAILABLE"
  | "ERR_CANCELLED"
  | "ERR_PLUGIN_ALREADY_REGISTERED"
  | "ERR_INVALID_URL"
  | "ERR_WINDOW_CLOSED"
  | "ERR_UNSUPPORTED_RUNTIME";

export class NucleusSdkError extends Error {
  public readonly code: NucleusSdkErrorCode;

  public constructor(
    code: NucleusSdkErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "NucleusSdkError";
    this.code = code;
  }
}
