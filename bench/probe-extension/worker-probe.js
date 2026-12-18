const wasmBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
self.onmessage = async () => {
  try {
    await WebAssembly.instantiate(wasmBytes);
    self.postMessage({ reply: "pong", wasm: "ok" });
  } catch (error) {
    self.postMessage({
      reply: "pong",
      wasm: "error",
      name: error && error.name ? error.name : "Error",
      message: error && error.message ? error.message : String(error),
    });
  }
};
