export function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("The operation was aborted", "AbortError");
}

/**
 * Settle an operation from the caller's signal even when a custom transport
 * ignores abort. Late values are still observed so callers can release them.
 */
export function settleWithSignal<T>(
  operation: Promise<T>,
  signal: AbortSignal,
  onLateValue?: (value: T) => void,
): Promise<T> {
  if (signal.aborted) {
    void operation.then(onLateValue, () => undefined);
    return Promise.reject(abortReason(signal));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return false;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      callback();
      return true;
    };
    const onAbort = () => finish(() => reject(abortReason(signal)));
    signal.addEventListener("abort", onAbort, { once: true });
    operation.then(
      (value) => {
        if (!finish(() => resolve(value))) onLateValue?.(value);
      },
      (error) => {
        finish(() => reject(error));
      },
    );
  });
}
