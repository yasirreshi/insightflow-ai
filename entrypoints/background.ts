import { defineBackground } from 'wxt/utils/define-background';
import { browser, type Browser } from 'wxt/browser';

/**
 * Background service worker.
 * - Toolbar button, keyboard shortcut and context menu all open the side panel and ask it to
 *   extract the tab. Each of these is a user gesture that grants temporary `activeTab` access
 *   to that tab only — no broad host permissions are needed.
 * - The worker never touches provider websites.
 */
type CaptureMode = 'page' | 'selection';

export interface PendingCapture {
  tabId: number;
  windowId: number;
  mode: CaptureMode;
  url?: string;
  at: number;
}

function capture(tab: Browser.tabs.Tab | undefined, mode: CaptureMode) {
  if (!tab?.id || tab.windowId === undefined) return;
  // sidePanel.open must run synchronously inside the user gesture, before any await.
  browser.sidePanel.open({ windowId: tab.windowId }).catch(() => {
    /* panel may already be open */
  });
  const pending: PendingCapture = { tabId: tab.id, windowId: tab.windowId, mode, url: tab.url, at: Date.now() };
  void browser.storage.session.set({ pendingCapture: pending });
}

export default defineBackground(() => {
  browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});

  browser.runtime.onInstalled.addListener(() => {
    browser.contextMenus.removeAll().then(() => {
      browser.contextMenus.create({ id: 'if-page', title: 'Analyse this page with InsightFlow', contexts: ['page', 'frame', 'link', 'image'] });
      browser.contextMenus.create({ id: 'if-selection', title: 'Analyse selected text with InsightFlow', contexts: ['selection'] });
    });
  });

  browser.action.onClicked.addListener((tab) => capture(tab, 'page'));

  browser.contextMenus.onClicked.addListener((info, tab) => {
    capture(tab, info.menuItemId === 'if-selection' ? 'selection' : 'page');
  });

  browser.commands.onCommand.addListener((command, tab) => {
    if (command === 'analyse-page') capture(tab, 'page');
  });
});
