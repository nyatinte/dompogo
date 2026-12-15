async function ensureOffscreen() {
  const has = await chrome.offscreen.hasDocument();
  if (!has) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["DOM_SCRAPING"],
      justification: "worker feasibility probe",
    });
  }
}

async function pingOffscreen() {
  let lastError = null;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const result = await chrome.runtime.sendMessage({
        type: "probe-offscreen-ping",
      });
      if (result) {
        return result;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw lastError ?? new Error("offscreen worker probe did not respond");
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "probe-offscreen") {
    return undefined;
  }
  ensureOffscreen()
    .then(() => pingOffscreen())
    .then(
      (result) => sendResponse(result),
      (error) =>
        sendResponse({
          ok: false,
          label: "offscreen-worker",
          name: error && error.name ? error.name : "Error",
          message: error && error.message ? error.message : String(error),
        }),
    );
  return true;
});
