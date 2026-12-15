chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "probe-offscreen-ping") {
    return undefined;
  }
  let settled = false;
  const finish = (result) => {
    if (settled) {
      return;
    }
    settled = true;
    sendResponse(result);
  };
  try {
    const worker = new Worker("worker-probe.js");
    worker.onmessage = (event) => {
      worker.terminate();
      finish({ ok: true, label: "offscreen-worker", reply: event.data });
    };
    worker.onerror = (event) => {
      worker.terminate();
      finish({
        ok: false,
        label: "offscreen-worker",
        name: event.error?.name ?? "ErrorEvent",
        message:
          event.message ||
          event.error?.message ||
          "worker onerror with empty message",
      });
    };
    worker.postMessage("ping");
    setTimeout(
      () =>
        finish({
          ok: false,
          label: "offscreen-worker",
          name: "Error",
          message: "timeout after 3000ms: offscreen-worker",
        }),
      3000,
    );
  } catch (error) {
    finish({
      ok: false,
      label: "offscreen-worker",
      name: error && error.name ? error.name : "Error",
      message: error && error.message ? error.message : String(error),
    });
  }
  return true;
});
