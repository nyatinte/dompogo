import * as RAPIER from "@dimforge/rapier2d";
import * as bg from "@dimforge/rapier2d/rapier_wasm2d_bg.js";

export type RapierApi = typeof RAPIER;

let pending: Promise<RapierApi> | null = null;

async function initRapier(): Promise<RapierApi> {
  const wasmUrl = chrome.runtime.getURL("rapier_wasm2d_bg.wasm");
  const response = await fetch(wasmUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch rapier wasm: ${response.status}`);
  }
  const imports = { "./rapier_wasm2d_bg.js": bg as unknown as WebAssembly.ModuleImports };
  let instantiated: WebAssembly.WebAssemblyInstantiatedSource;
  if (typeof WebAssembly.instantiateStreaming === "function") {
    try {
      instantiated = await WebAssembly.instantiateStreaming(response, imports);
    } catch {
      const retry = await fetch(wasmUrl);
      const bytes = await retry.arrayBuffer();
      instantiated = await WebAssembly.instantiate(bytes, imports);
    }
  } else {
    const bytes = await response.arrayBuffer();
    instantiated = await WebAssembly.instantiate(bytes, imports);
  }
  bg.__wbg_set_wasm(instantiated.instance.exports);
  return RAPIER;
}

export function loadRapier(): Promise<RapierApi> {
  pending ??= initRapier().catch((err) => {
    pending = null;
    throw err;
  });
  return pending;
}
