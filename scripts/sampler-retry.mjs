export const SAMPLER_MAX_ATTEMPTS = 4;
export const SAMPLER_RETRY_INTERVAL_MS = 19 * 60 * 1000;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function fatalSamplerError(message, status = null) {
  const error = new Error(message);
  error.retryable = false;
  if (Number.isInteger(status)) error.status = status;
  return error;
}

function isRetryable(error) {
  if (error?.retryable === false) return false;
  if (!Number.isInteger(error?.status)) return true;
  return error.status === 408 || error.status === 425 || error.status === 429 ||
    (error.status >= 500 && error.status <= 599);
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
      warn(`[Sampler] ${error.message}; retry ${attempt}/${attempts - 1} in 19 minutes.`);
      await wait(SAMPLER_RETRY_INTERVAL_MS);
    }
  }
  throw new Error("Sampler retry loop exited unexpectedly");
}
