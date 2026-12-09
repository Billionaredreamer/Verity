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

  function push() {
    const profile = readJson(PROFILE_KEY);
    const voice = readJson(VOICE_KEY);
    chrome.runtime.sendMessage({ type: "sync", profile, voice, appUrl: window.location.origin });
  }

  push();
  // The setup page saves when the trader finishes or edits; pick that up.
  window.addEventListener("storage", push);
  window.setInterval(push, 5000);
})();
