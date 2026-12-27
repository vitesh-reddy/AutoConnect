/** An error that the API answers with this status and code. */
export function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}
