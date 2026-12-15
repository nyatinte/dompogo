function sendToggle(tabId: number | undefined): void {
  if (tabId === undefined) {
    return;
  }
  chrome.tabs.sendMessage(tabId, { type: "dompogo:toggle" }).catch(() => {});
}

chrome.action.onClicked.addListener((tab) => {
  sendToggle(tab.id);
});

chrome.commands.onCommand.addListener((command) => {
  if (command !== "toggle-dompogo") {
    return;
  }
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    sendToggle(tabs[0]?.id);
  });
});
