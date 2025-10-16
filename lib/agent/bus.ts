export type BusEvent =
  | { type: "setFilter"; page: "upload" | "forecast" | "abc" | "eoq"; filter: Record<string, any> }
  | { type: "selectSKU"; page: "upload" | "forecast" | "abc" | "eoq"; sku: string };

const EVENT_NAME = "kenny:command";

export function emitCommand(evt: BusEvent) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: evt }));
}

export function onCommand(handler: (evt: BusEvent) => void) {
  if (typeof window === "undefined") return () => {};
  const listener = (e: Event) => {
    const detail = (e as CustomEvent<BusEvent>).detail;
    if (!detail) return;
    handler(detail);
  };
  window.addEventListener(EVENT_NAME, listener);
  return () => window.removeEventListener(EVENT_NAME, listener);
}
