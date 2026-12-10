/**
 * The extension's only network client.
 *
 * Content scripts run inside other people's pages (a charting site), so a
 * fetch from there would be subject to that page's rules. Every request to
 * Verity goes through here instead, to the app URL the trader configured,
 * with the profile synced from the website. Nothing else is called: the
 * extension has no market data of its own, exactly like the buddy.
 */

const DEFAULT_APP_URL = "http://localhost:3000";

async function settings() {
  const s = await chrome.storage.local.get(["appUrl", "profile", "voice", "syncedAt"]);
  return { appUrl: s.appUrl || DEFAULT_APP_URL, profile: s.profile || null, voice: s.voice || null, syncedAt: s.syncedAt || null };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    if (msg.type === "sync") {
      // Only accept a profile from the configured Verity app, never from
      // whatever page happens to run a script that sends this message.
      const { appUrl } = await settings();
      if (!sender.url || !sender.url.startsWith(appUrl)) return sendResponse({ ok: false });
      if (msg.profile && typeof msg.profile.name === "string") {
        await chrome.storage.local.set({ profile: msg.profile, voice: msg.voice || null, syncedAt: new Date().toISOString() });
      }
      return sendResponse({ ok: true });
    }

    if (msg.type === "settings") return sendResponse(await settings());

    if (msg.type === "capture") {
      // A picture of the tab the trader put their buddy on. activeTab (granted
      // by their click on "Show my buddy") covers it until they navigate away.
      try {
        const tab = sender.tab;
        if (!tab || !tab.windowId) return sendResponse({ image: null });
        const image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 60 });
        return sendResponse({ image: image.length <= 1_500_000 ? image : null });
      } catch {
        return sendResponse({ image: null });
      }
    }

    if (msg.type === "buddy") {
      const { appUrl, profile } = await settings();
      if (!profile) return sendResponse({ error: "No buddy yet. Open your Verity app and set one up on the Buddy page." });
      try {
        const res = await fetch(`${appUrl}/api/buddy`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...msg.body, profile }),
        });
        const json = await res.json();
        return sendResponse(res.ok ? json : { error: json.error || "Verity returned an error." });
      } catch {
        return sendResponse({ error: `Couldn't reach Verity at ${appUrl}. Is the app running?` });
      }
    }

    if (msg.type === "setAppUrl") {
      const url = String(msg.appUrl || "").replace(/\/+$/, "");
      await chrome.storage.local.set({ appUrl: url });
      // Keep the profile sync working on a deployed app, not just localhost.
      try {
        await chrome.scripting.unregisterContentScripts({ ids: ["verity-sync"] });
      } catch {
        /* not registered yet */
      }
      if (url && url !== DEFAULT_APP_URL) {
        await chrome.scripting.registerContentScripts([
          { id: "verity-sync", matches: [`${url}/*`], js: ["sync.js"], runAt: "document_idle" },
        ]);
      }
      return sendResponse({ ok: true });
    }

    sendResponse({ error: "unknown message" });
  })();
  // Keep the channel open for the async response.
  return true;
});
