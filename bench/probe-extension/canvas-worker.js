let port = null;
self.onmessage = (event) => {
  if (!event.data || event.data.type !== "attach") {
    return;
  }
  port = event.data.port;
  port.onmessage = (messageEvent) => {
    try {
      const canvas = messageEvent.data.canvas;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ff0000";
      ctx.fillRect(0, 0, 4, 4);
      const pixel = Array.from(ctx.getImageData(0, 0, 1, 1).data);
      port.postMessage({ ok: true, pixel });
    } catch (error) {
      port.postMessage({
        ok: false,
        name: error && error.name ? error.name : "Error",
        message: error && error.message ? error.message : String(error),
      });
    }
  };
  self.postMessage({ type: "attached" });
};
