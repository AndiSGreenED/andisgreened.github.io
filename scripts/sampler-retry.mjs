export const SAMPLER_MAX_ATTEMPTS = 3;
export const SAMPLER_RETRY_INTERVAL_MS = 60 * 1000;
// Anforderung A9: Nach jeweils 3 erfolglosen Versuchen eine Pause, die stufenweise wächst.
// Die ungeraden Minuten verhindern, dass Wiederholungen dauerhaft im Takt der Modellläufe liegen.
// Die Stufen folgen den Fenstern der Anbieter-Limits (Minute, Stunde); 121 min ist die Obergrenze.
export const SAMPLER_BACKOFF_LADDER_MIN = [10, 31, 61, 121];
export const SAMPLER_BACKOFF_MS = SAMPLER_BACKOFF_LADDER_MIN[0] * 60 * 1000;
// Anforderung A9: Zwei Abrufe starten nie in weniger als 3 Sekunden Abstand (je Prozess).
export const REQUEST_MIN_INTERVAL_MS = 3000;
let lastRequestStartedAt = 0;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function fatalSamplerError(message, status = null) {
  const error = new Error(message);
  error.retryable = false;
  if (Number.isInteger(status)) error.status = status;
  return error;
}

export function backoffAfterFailures(failedAttempts) {
  if (!Number.isInteger(failedAttempts) || failedAttempts < 1) return 0;
  const blocks = Math.floor(failedAttempts / SAMPLER_MAX_ATTEMPTS);
  if (blocks < 1) return 0;
  const step = Math.min(blocks, SAMPLER_BACKOFF_LADDER_MIN.length) - 1;
  return SAMPLER_BACKOFF_LADDER_MIN[step] * 60 * 1000;
}

// previous = bisheriger lastAttempt. Erfolglose Versuche zählen fort, bis ein Erfolg sie zurücksetzt.
export function samplerFailureMetadata(error, nowMs = Date.now(), previous = null) {
  const checkedAt = new Date(nowMs).toISOString();
  const message = typeof error?.message === "string" ? error.message : String(error ?? "Unknown error");
  const before = previous?.status === "error" && Number.isInteger(previous.failedAttempts) ? previous.failedAttempts : 0;
  const thisRun = Number.isInteger(error?.attempts) && error.attempts > 0 ? error.attempts : 1;
  const failedAttempts = before + thisRun;
  const pauseMs = (Math.floor(failedAttempts / SAMPLER_MAX_ATTEMPTS) > Math.floor(before / SAMPLER_MAX_ATTEMPTS))
    ? backoffAfterFailures(failedAttempts) : 0;
  return {
    status: "error",
    checkedAt,
    failedAttempts,
    nextAttemptAt: new Date(nowMs + Math.max(pauseMs, REQUEST_MIN_INTERVAL_MS)).toISOString(),
    ...(pauseMs ? { pauseMinutes: pauseMs / 60000 } : {}),
    error: message
  };
}

// A10: Antwortet eine Quelle, liefert aber nur alte Messwerte, gilt dieselbe Pausenstaffel wie bei Fehlern
// (je 3 veraltete Abrufe eine Stufe: 10, 31, 61, höchstens 121 min), mindestens aber das normale Intervall.
// Ein frischer Messwert setzt die Zählung zurück.
export function staleBackoff(status, previous, nowMs, intervalMs) {
  if (status === "fresh") return {};
  const before = previous && previous.status !== "fresh" && previous.status !== "error" && Number.isInteger(previous.staleChecks)
    ? previous.staleChecks : 0;
  const staleChecks = before + 1;
  const pauseMs = backoffAfterFailures(staleChecks);
  if (!pauseMs) return { staleChecks };
  return { staleChecks, pauseMinutes: pauseMs / 60000,
    nextAttemptAt: new Date(nowMs + Math.max(pauseMs, intervalMs)).toISOString() };
}

export async function waitForRequestSlot(wait = sleep, now = () => Date.now()) {
  const delay = REQUEST_MIN_INTERVAL_MS - (now() - lastRequestStartedAt);
  if (lastRequestStartedAt && delay > 0) await wait(delay);
  lastRequestStartedAt = now();
}

export async function throttledFetch(url, options) {
  await waitForRequestSlot();
  return fetch(url, options);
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
      if (error && typeof error === "object") error.attempts = attempt;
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
