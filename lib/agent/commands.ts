"use client";
import { emitCommand } from "./bus";

export function openPage(page: "upload" | "forecast" | "abc" | "eoq") {
  const path =
    page === "upload"
      ? "/upload"
      : page === "forecast"
      ? "/forecast"
      : page === "abc"
      ? "/abc"
      : "/eoq";
  if (typeof window !== "undefined") window.location.assign(path);
}

export function setFilter(page: "upload" | "forecast" | "abc" | "eoq", filter: Record<string, any>) {
  emitCommand({ type: "setFilter", page, filter });
}

export function selectSKU(page: "upload" | "forecast" | "abc" | "eoq", sku: string) {
  emitCommand({ type: "selectSKU", page, sku });
}

export function download(filename: string, mime: string, dataBase64: string) {
  if (typeof window === "undefined") return;
  const bin = atob(dataBase64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: mime || "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || "download.bin";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
