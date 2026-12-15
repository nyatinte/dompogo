const worker = new Worker("sim-worker.js");
const channel = new MessageChannel();
const readyWaiters = [];
let workerReady = false;

worker.onmessage = (event) => {
  if (event.data && event.data.type === "frame-ready") {
    workerReady = true;
    for (const waiter of readyWaiters.splice(0)) {
      waiter();
    }
  }
};
worker.postMessage({ type: "connect", port: channel.port1 }, [channel.port1]);

window.addEventListener("message", (event) => {
  if (!event.data || event.data.type !== "harness-port-request") {
    return;
  }
  const sendPort = () => {
    event.source.postMessage({ type: "harness-port" }, "*", [channel.port2]);
  };
  if (workerReady) {
    sendPort();
  } else {
    readyWaiters.push(sendPort);
  }
});
