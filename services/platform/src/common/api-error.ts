/** The error codes of the API, and the HTTP status of each. */
export const API_ERROR_STATUS = {
  invalid_request: 400,
  not_found: 404,
  internal: 500,
  unavailable: 503,
} as const;

export type ApiErrorCode = keyof typeof API_ERROR_STATUS;

/** An error whose message a caller of the API can read. */
export class ApiError extends Error {
  readonly code: ApiErrorCode;

  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
