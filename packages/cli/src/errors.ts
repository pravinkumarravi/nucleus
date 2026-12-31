export type NucleusErrorCode =
  | "ERR_CONFIG_NOT_FOUND"
  | "ERR_CONFIG_INVALID"
  | "ERR_INIT_TARGET_EXISTS"
  | "ERR_TEMPLATE_NOT_FOUND"
  | "ERR_INVALID_ARGS"
  | "ERR_UNKNOWN_COMMAND"
  | "ERR_BUILD_FAILED"
  | "ERR_DEV_FAILED"
  | "ERR_ARCHIVE_INVALID"
  | "ERR_ARCHIVE_IO"
  | "ERR_ARCHIVE_CORRUPT"
  | "ERR_NOT_IMPLEMENTED";

export class NucleusError extends Error {
  public readonly code: NucleusErrorCode;

  public constructor(
    code: NucleusErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "NucleusError";
    this.code = code;
  }
}

export class NucleusConfigError extends NucleusError {
  public constructor(
    code: "ERR_CONFIG_NOT_FOUND" | "ERR_CONFIG_INVALID",
    message: string,
    options?: ErrorOptions
  ) {
    super(code, message, options);
    this.name = "NucleusConfigError";
  }
}

export class NucleusBuildError extends NucleusError {
  public constructor(message: string, options?: ErrorOptions) {
    super("ERR_BUILD_FAILED", message, options);
    this.name = "NucleusBuildError";
  }
}

export class NucleusArchiveError extends NucleusError {
  public constructor(
    code: "ERR_ARCHIVE_INVALID" | "ERR_ARCHIVE_IO" | "ERR_ARCHIVE_CORRUPT",
    message: string,
    options?: ErrorOptions
  ) {
    super(code, message, options);
    this.name = "NucleusArchiveError";
  }
}
