// ChatCurate v2.1.1 Least-Privilege MV3 Service Worker
// Toolbar click opens full ChatCurate Studio tab; Edge Side Panel remains available from the toolbar right-click / sidebar menu.
chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && typeof chrome.sidePanel.setPanelBehavior === "function") {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  }
});

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL("studio.html") });
});
