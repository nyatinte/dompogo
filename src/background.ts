type DompogoMessageType = "dompogo:contour" | "dompogo:contour-place";

function sendTabMessage(
  tabId: number | undefined,
  type: DompogoMessageType,
): void {
  if (tabId === undefined) {
    return;
  }
  chrome.tabs.sendMessage(tabId, { type }).catch(() => {});
}

chrome.action.onClicked.addListener((tab) => {
  sendTabMessage(tab.id, "dompogo:contour-place");
});

chrome.commands.onCommand.addListener((command) => {
  if (command !== "toggle-dompogo") {
    return;
  }
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    sendTabMessage(tabs[0]?.id, "dompogo:contour");
  });
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if ((message as { type?: unknown } | null)?.type !== "dompogo:capture") {
    return false;
  }
  const windowId = sender.tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT;
  chrome.tabs
    .captureVisibleTab(windowId, { format: "png" })
    .then((dataUrl) => sendResponse({ dataUrl, ok: true }))
    .catch((error: unknown) =>
      sendResponse({ error: String(error), ok: false }),
    );
  return true;
});
