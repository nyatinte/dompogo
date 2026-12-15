type DompogoMessageType = "dompogo:toggle" | "dompogo:place";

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
  sendTabMessage(tab.id, "dompogo:place");
});

chrome.commands.onCommand.addListener((command) => {
  if (command !== "toggle-dompogo") {
    return;
  }
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    sendTabMessage(tabs[0]?.id, "dompogo:toggle");
  });
});
