/** Ждать, но не дольше `signal`. Саму работу это не прерывает: её останавливают тем же сигналом. */
export const until = <T>(job: Promise<T>, signal: AbortSignal): Promise<T> => new Promise((ok, no) => {
  const stop = (): void => no(signal.reason as Error);
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
  job.then(ok, no).finally(() => signal.removeEventListener('abort', stop));
});
