const $ = (id) => document.getElementById(id);

async function refresh() {
  const s = await chrome.runtime.sendMessage({ type: "settings" });
  $("url").value = s.appUrl;
  const status = $("status");
  if (s.profile) {
    const when = s.syncedAt ? new Date(s.syncedAt).toLocaleString() : "earlier";
    status.innerHTML = "";
    const strong = document.createElement("span");
    strong.className = "ok";
    strong.textContent = `${s.profile.name} is ready.`;
    status.append(strong, ` Rules synced from your Verity app (${when}).`);
    $("show").disabled = false;
  } else {
    status.innerHTML = "";
    const warn = document.createElement("span");
    warn.className = "warn";
    warn.textContent = "No buddy yet.";
    status.append(warn, " Open your Verity app, set up your buddy on the Buddy page, then come back.");
    $("show").disabled = true;
  }
}

$("show").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["overlay.js"] });
    window.close();
  } catch {
    $("status").textContent = "Chrome doesn't let extensions run on this page (for example, the Chrome Web Store or settings pages). Try it on your chart.";
  }
});

$("open").addEventListener("click", async () => {
  const s = await chrome.runtime.sendMessage({ type: "settings" });
  chrome.tabs.create({ url: `${s.appUrl}/buddy` });
});

$("save").addEventListener("click", async () => {
  const url = $("url").value.trim().replace(/\/+$/, "");
  let origin;
  try {
    origin = new URL(url).origin;
  } catch {
    $("status").textContent = "That isn't a web address. Example: http://localhost:3000";
    return;
  }
  // A deployed app needs permission to call it and to sync from it.
  if (origin !== "http://localhost:3000") {
    const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
    if (!granted) {
      $("status").textContent = "Permission wasn't granted, so the address wasn't changed.";
      return;
    }
  }
  await chrome.runtime.sendMessage({ type: "setAppUrl", appUrl: origin });
  await refresh();
});

refresh();
