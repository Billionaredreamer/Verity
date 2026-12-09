# Verity Buddy — browser extension

Your trading buddy, floating on top of any chart. It is a thin client: the
levels, news watch, rules score and the buddy's replies all come from your
Verity app's `/api/buddy`, so the extension and the website always agree.
It never places trades.

## Install (Chrome or Edge, developer mode)

1. Run the Verity app (`npm run dev` serves it at `http://localhost:3000`).
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**
   and pick this `extension/` folder.
3. Open the app, go to **Buddy**, and teach your buddy your rules. The
   extension copies your buddy from the site automatically while a Verity tab
   is open (it only ever reads; the website stays the source of truth).
4. Go to your chart, click the extension icon, then **Show my buddy on this tab**.

Using a deployed Verity app instead of localhost? Put its address in the
popup and click **Save address**; Chrome will ask permission for that site.

## How it fits together

| File | Runs where | Job |
|---|---|---|
| `sync.js` | Verity app pages only | Copies the buddy profile and voice into the extension |
| `background.js` | Extension service worker | The only network client; calls `/api/buddy` with the synced profile |
| `overlay.js` | The tab you chose, on click | The floating buddy, in a closed shadow root |
| `popup.*` | Toolbar popup | Status, "show on this tab", app address |

Design rules, matching the app's working agreement:

- **Nothing runs on a page you didn't choose.** The overlay is injected with
  `activeTab` when you click; there is no always-on content script on other sites.
- **Text only.** The overlay sets every string with `textContent`. It runs in
  someone else's page, so a reply or event title must never become markup there.
- **Profile sync is origin-checked.** The service worker only accepts a profile
  from the configured Verity app's own pages.
- **No fake controls.** Where the browser or site has no speech recognition, or
  blocks the microphone, hands-free is disabled or stopped with the reason shown.

## Known limits

- Some sites block the microphone through their permissions policy. Typing
  always works.
- Futures (MNQ/NQ) have no data adapter yet, so QQQ's options gamma stands in,
  labelled as practice (MOCK) data until a live provider is connected.
- The journal lives on the website's Session page, not in the overlay.
