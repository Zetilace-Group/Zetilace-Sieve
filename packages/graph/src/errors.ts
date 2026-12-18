/**
 * Input and configuration errors raised by the graph engine.
 *
 * These are deterministic, user-actionable failures (for example an
 * unsupported binary lockfile) rather than internal runtime errors.
 */

export type GraphInputErrorCode =
  "MISSING_MANIFEST" | "INVALID_MANIFEST" | "INVALID_LOCKFILE" | "UNSUPPORTED_LOCKFILE";

export class GraphInputError extends Error {
  readonly code: GraphInputErrorCode;

  constructor(code: GraphInputErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "GraphInputError";
    this.code = code;
  }
}

export class UnsupportedLockfileError extends GraphInputError {
  constructor(message: string) {
    super("UNSUPPORTED_LOCKFILE", message);
    this.name = "UnsupportedLockfileError";
  }
}
