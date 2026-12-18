const canvasWorker = new Worker("canvas-worker.js");
const canvasChannel = new MessageChannel();
let canvasWorkerReady = false;
const readyWaiters = [];
const resolveReady = () => {
  canvasWorkerReady = true;
  for (const waiter of readyWaiters.splice(0)) {
    waiter();
  }
};
canvasWorker.onmessage = (event) => {
  if (event.data && event.data.type === "attached") {
    resolveReady();
  }
};
canvasWorker.postMessage(
  { type: "attach", port: canvasChannel.port1 },
  [canvasChannel.port1],
);

function workerPing(url) {
  return new Promise((resolve) => {
    try {
      const worker = new Worker(url);
      let settled = false;
      const finish = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        worker.terminate();
        resolve(result);
      };
      worker.onmessage = (event) =>
        finish({ ok: true, label: "iframe-hosted-worker", reply: event.data });
      worker.onerror = (event) =>
        finish({
          ok: false,
          label: "iframe-hosted-worker",
          name: event.error?.name ?? "ErrorEvent",
          message:
            event.message ||
            event.error?.message ||
            "worker onerror with empty message",
        });
      worker.postMessage("ping");
      setTimeout(
        () =>
          finish({
            ok: false,
            label: "iframe-hosted-worker",
            name: "Error",
            message: "timeout after 3000ms: iframe-hosted-worker",
          }),
        3000,
      );
    } catch (error) {
      resolve({
        ok: false,
        label: "iframe-hosted-worker",
        name: error && error.name ? error.name : "Error",
        message: error && error.message ? error.message : String(error),
      });
    }
  });
}

window.addEventListener("message", async (event) => {
  if (!event.data) {
    return;
  }
  if (event.data.type === "probe") {
    const result = await workerPing("worker-probe.js");
    window.parent.postMessage({ type: "probe-iframe-worker", result }, "*");
    return;
  }
  if (event.data.type === "canvas-port-request") {
    const sendPort = () => {
      event.source.postMessage(
        { type: "canvas-port" },
        "*",
        [canvasChannel.port2],
      );
    };
    if (canvasWorkerReady) {
      sendPort();
    } else {
      readyWaiters.push(sendPort);
    }
  }
});
