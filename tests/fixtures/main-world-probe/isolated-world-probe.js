(() => {
  const wasmBytes = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
  WebAssembly.instantiate(wasmBytes).then(
    () => {
      document.documentElement.setAttribute(
        "data-dompogo-isolated-world-probe",
        JSON.stringify({ ok: true }),
      );
    },
    (error) => {
      document.documentElement.setAttribute(
        "data-dompogo-isolated-world-probe",
        JSON.stringify({
          ok: false,
          name: error && error.name ? error.name : String(error),
          message: error && error.message ? error.message : String(error),
        }),
      );
    },
  );
})();
