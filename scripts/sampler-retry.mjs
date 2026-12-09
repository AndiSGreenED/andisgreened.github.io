export const SAMPLER_MAX_ATTEMPTS = 3;
export const SAMPLER_RETRY_INTERVAL_MS = 60 * 1000;
export const SAMPLER_BACKOFF_MS = 60 * 60 * 1000;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function fatalSamplerError(message, status = null) {
  const error = new Error(message);
  error.retryable = false;
  if (Number.isInteger(status)) error.status = status;
  return error;
}

export function samplerFailureMetadata(error, nowMs = Date.now()) {
  const checkedAt = new Date(nowMs).toISOString();
  const message = typeof error?.message === "string" ? error.message : String(error ?? "Unknown error");
  return {
    status: "error",
    checkedAt,
    nextAttemptAt: new Date(nowMs + SAMPLER_BACKOFF_MS).toISOString(),
    error: message
  };
}

function isRetryable(error) {
  if (error?.retryable === false) return false;
  if (!Number.isInteger(error?.status)) return true;
  return error.status === 404 || error.status === 408 || error.status === 425 ||
    error.status === 429 || (error.status >= 500 && error.status <= 599);
}

export async function runSamplerWithRetries(operation, {
  attempts = SAMPLER_MAX_ATTEMPTS,
  wait = sleep,
  warn = console.warn
} = {}) {
  if (!Number.isInteger(attempts) || attempts < 1)
    throw new Error(`Invalid sampler retry count: ${attempts}`);

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!isRetryable(error) || attempt === attempts) throw error;
      const delay = Math.max(
        SAMPLER_RETRY_INTERVAL_MS,
        Number.isFinite(error?.retryAfterMs) ? error.retryAfterMs : 0
      );
      warn(`[Sampler] ${error.message}; retry ${attempt}/${attempts - 1} in ${Math.ceil(delay / 1000)} seconds.`);
      await wait(delay);
    }
  }
  throw new Error("Sampler retry loop exited unexpectedly");
}
