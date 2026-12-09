/**
 * Runs on the Verity app's own pages. Copies the buddy profile and voice the
 * trader set up on the website into the extension, so the buddy that floats
 * over a chart is the same buddy, with the same rules.
 *
 * It reads; it never writes back. The website stays the source of truth.
 */

(function syncFromVerity() {
  const PROFILE_KEY = "verity.buddy.profile.v1";
  const VOICE_KEY = "verity.buddy.voice.v1";

  function readJson(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  let timer = null;

  // When the extension is installed, reloaded or updated, a copy of this
  // script left running in an already-open tab loses its connection
  // ("Extension context invalidated"). It must stop quietly then; the fresh
  // copy takes over when the tab is reloaded.
  function stop() {
    window.removeEventListener("storage", push);
    if (timer !== null) window.clearInterval(timer);
  }

  function push() {
    if (!chrome.runtime || !chrome.runtime.id) return stop();
    const profile = readJson(PROFILE_KEY);
    const voice = readJson(VOICE_KEY);
    try {
      chrome.runtime.sendMessage({ type: "sync", profile, voice, appUrl: window.location.origin }).catch(stop);
    } catch {
      stop();
    }
  }

  push();
  // The setup page saves when the trader finishes or edits; pick that up.
  window.addEventListener("storage", push);
  timer = window.setInterval(push, 5000);
})();
