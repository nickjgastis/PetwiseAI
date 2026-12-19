# SmartPaste test kit

A fake PIMS for testing the SmartPaste widget, plus a checklist for desktop apps. Everything here is synthetic. Nothing talks to PetWise.

## Run

```bash
npm run smartpaste:test          # mock PIMS on http://localhost:4175 (cross-origin frame on 4176)
BROWSER=none npm run dev         # PetWise on :3000 and the API on :3001 (restart the API after pulling)
```

Widget styling without logging in: http://localhost:3000/dev/smartpaste (development only).

### Test records (optional)

The local API talks to the real database, so fixtures are locked to accounts you name. Add to the root `.env`, then restart the API:

```bash
SMARTPASTE_FIXTURES=1
SMARTPASTE_FIXTURE_USERS=auth0|your-sub   # comma separated
```

In development the widget footer shows **Seed** and **Clear**. Seed adds, at most once:

- **Max:** the dog (owner Jordan Lee) has a SOAP, a Summary and a Callback. The cat (owner Priya Shah) has a SOAP from the phone.
- **Luna:** a dental record.
- **Bella:** a SOAP without an Objective section.
- **An unnamed patient:** a SOAP.
- **Oscar:** a phone draft that stays "generating".

Clear removes only rows tagged as fixtures, and their "SmartPaste test" cases once they're empty.

## Scenarios

| Tab | What it checks |
| --- | --- |
| Separate SOAP fields | One section per field |
| Combined clinical notes | Full SOAP, or several sections into one big field |
| Inputs and textareas | Multi-line text into single-line inputs |
| Contenteditable | Plain editable regions |
| Rich text | Plain text arriving in a formatted editor |
| Iframes | Same-origin and cross-origin drop targets |
| React controlled | A drop must update React state (count changes) |
| Restricted fields | Rejects drop but accepts paste, 500 char limit, read only |
| Desktop style | Dense legacy layout |

The left list has two patients named Max, so check owner and species before dropping. **Save** and **Reload saved** persist per patient in this browser only. The inspector logs drag, drop and paste events with data types and lengths, never content. A good drop shows `types: text/plain`.

## Walkthrough (browser)

1. **Launch:**
   1. Sign in to PetWise on desktop Chrome or Edge, then click any sidebar link. The widget opens automatically the first time.
   2. Close it with its X, click around, and confirm it stays closed. That's a session dismissal.
   3. Click **SmartPaste** in the sidebar and confirm it opens again.
2. **Toggle:**
   1. Turn the toggle off and confirm the window closes.
   2. Reload and click around. It must not open.
   3. Turn it back on and confirm it opens.
3. **Duplicates:**
   1. Click **SmartPaste** repeatedly: one window only, and it's brought forward.
   2. Open a second PetWise tab. It must not launch its own window.
4. **Tab switching:**
   1. Put the mock PIMS in another tab.
   2. Switch to it. The PiP window stays on top.
   3. Drag each SOAP section into its field and watch the inspector.
5. **Copy:**
   1. Click a section. It shows **Copied**.
   2. Paste with Cmd+V into **Rejects drop, accepts paste**.
6. **Changing records:**
   1. Switch patients and records with the selector, the arrows and the type tabs. The old text must never flash.
   2. Generate a new note in PetWise while the widget shows another patient. It stays on the current record; the new one shows up in the case picker.
7. **States:**
   1. Pick Oscar: generating.
   2. Delete a record shown in the widget: **This record was deleted**.
   3. Go offline: the footer says **Offline · retrying**.
8. **Modes and size:**
   1. Try compact and minimized, then resize the window.
   2. Close and reopen. The mode and size are remembered.
9. **Sign out:** the window closes. Signing in as someone else shows nothing from the previous account.
10. **Fallback:**
    1. Open in Firefox or Safari. You get a normal popup with "This window may not stay on top."
    2. Emulate a phone in devtools: no sidebar item, no auto-launch.

## Desktop apps (Notes, TextEdit, Word, Windows PIMS)

The Document Picture-in-Picture window floats above other apps, not just other tabs.

1. Open the widget from PetWise in Chrome, then switch to the other app (Cmd+Tab or Alt+Tab). The widget stays visible on top.
2. **macOS:**
   1. **Notes:** drag a section into a note, and click to copy then paste. Line breaks and bullets must survive as plain text.
   2. **TextEdit:** test both plain text mode (Format > Make Plain Text) and rich text mode.
   3. **Word or Pages:** drag into the body. The text arrives unstyled.
3. **Windows:**
   1. Try Notepad, Word, and the desktop PIMS (Cornerstone, AVImark, and so on).
   2. Some legacy Win32 fields refuse drops from Chrome. Use click to copy and Ctrl+V there.
4. Full screen apps on macOS sit in their own Space, and the PiP window doesn't follow. Use a normal window.
5. If the widget hides when Chrome loses focus, you're in the popup fallback, not PiP. Check `chrome://flags` isn't disabling Document PiP, or update Chrome (116+).

SmartPaste never inserts into the other app. It only hands text to the drag or the clipboard. The receiving app decides what to accept.
