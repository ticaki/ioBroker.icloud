![Logo](admin/icloud.png)
# ioBroker.icloud

[![NPM version](https://img.shields.io/npm/v/iobroker.icloud.svg)](https://www.npmjs.com/package/iobroker.icloud)
[![Downloads](https://img.shields.io/npm/dm/iobroker.icloud.svg)](https://www.npmjs.com/package/iobroker.icloud)
![Number of Installations](https://iobroker.live/badges/icloud-installed.svg)
![Current version in stable repository](https://iobroker.live/badges/icloud-stable.svg)

[![NPM](https://nodei.co/npm/iobroker.icloud.png?downloads=true)](https://nodei.co/npm/iobroker.icloud/)

**Tests:** ![Test and Release](https://github.com/ticaki/ioBroker.icloud/workflows/Test%20and%20Release/badge.svg)

## icloud adapter for ioBroker

This adapter integrates your Apple iCloud account with ioBroker. It gives you access to a wide range of Apple services — from device locations and reminders to drive files, contacts, notes, calendar events, and your photo library — all readable and (where supported) writable as ioBroker states or via `sendTo()`.

[![Deutsche Dokumentation](https://img.shields.io/badge/Doku-Deutsch-green?logo=readme)](README_GERMAN.md)

[![English documentation](https://img.shields.io/badge/docs-English-blue?logo=readme)](README_ENGLISH.md)


---

## Credits

This adapter would not have been possible without the following open-source projects:

- **[icloud.js](https://github.com/foxt/icloud.js)** by foxt — the original JavaScript iCloud client library that this adapter is derived from and builds upon.
- **[pyicloud](https://github.com/picklepete/pyicloud)** by picklepete — the Python reference implementation for Apple's iCloud APIs that guided many of the service integrations.
- **[pyicloud (timlaing fork)](https://github.com/timlaing/pyicloud)** by timlaing — an actively maintained fork of pyicloud that served as the reference implementation for modern Reminders (CloudKit v2) and other up-to-date API details.

A big thank you to all contributors of these projects!


## Disclaimer

This adapter is an independent, community-developed open-source project. It is **not affiliated with, endorsed by, or in any way officially connected to Apple Inc.**

*iCloud*, *Find My*, *Apple ID*, *iCloud Drive*, and all other Apple trademarks are the property of Apple Inc. All product names, logos, and brands are property of their respective owners. The use of these names is for identification purposes only.

The adapter accesses Apple's iCloud services using the same APIs that are used by Apple's own clients. Use of those APIs is subject to Apple's Terms of Service. By using this adapter, you agree to comply with all applicable Apple terms and conditions. The author accepts no liability for any misuse of the adapter or any violations of Apple's Terms of Service.


## Changelog
<!--
	Placeholder for the next version (at the beginning of the line):
	### **WORK IN PROGRESS**
-->
### **WORK IN PROGRESS**
* (ticaki) fixed: the Blockly blocks "Get data", "iCloud Drive: Get file" and "iCloud Calendar: Create event (with result)" work now — with JavaScript adapter 8.5.0 or newer no code could be generated for them, before that they always returned `undefined`; they now wait for the answer of the adapter (inside blocks such as "toBoolean" or "JSON to object" store the answer in a variable first)
* (ticaki) changed: the Blockly blocks register their generators in `forBlock`, as Blockly 10 and newer expects

### 2.2.1 (2026-12-29)
* (ticaki) fixed: after a restart with a saved session the adapter crashed into a restart loop with `Invalid status code: 421` when Apple still accepted the session but no longer the session token — the saved session is now used without a further `accountLogin`, and a failing `accountLogin` no longer crashes the adapter
* (ticaki) changed: the login now takes the same steps as pyicloud — an expired session is first renewed with the saved session and trust token, and the password is only used when Apple does not accept them (refs #142)
* (ticaki) fixed: the login is tried again after 5 minutes when Apple cannot be reached (e.g. the host starts before its network is up), and after about an hour on any server error during the login, instead of staying offline
* (ticaki) fixed: a server error during the login no longer leads to an unnecessary MFA request; an SMS code Apple accepts with `HTTP 412` (account data to be reviewed) is no longer reported as wrong
* (ticaki) fixed: the login no longer fails permanently when Apple refuses its first step (`SRP init failed (400)`, Apple error `-900007`) — the request is repeated once within the same session, as icloud.com does; if Apple refuses again, the adapter retries after about an hour instead of staying offline (refs #142)
* (ticaki) fixed: a `503` (or any other `5xx`) on the first login step is now retried after about an hour, like a `503` on the second step; the retry time is slightly randomised so that several instances do not hit Apple at the same moment
* (ticaki) fixed: cookies that Apple had deleted or that had expired came back after an adapter restart and were sent again; the saved cookies are now also kept up to date while the adapter is running
* (ticaki) fixed: Find My devices missing from a single answer (e.g. all family devices right after a login) are no longer deleted at once, but only after they have been missing for 7 days
* (ticaki) changed: the Find My state `horizontalAccuracy` now has the role `value.gps.accuracy` and the unit `m`; `altitude` (`m`) and `distanceKm` (`km`) got their missing unit as well

### 2.2.0 (2026-12-14)
* (ticaki) fixed: login fails with `SRP init failed (503)` since 2026-12-11 — Apple now requires the `X-Apple-Frame-Id` header on the sign-in requests (fixes #136)
* (ticaki) fixed: a `sendTo` request (e.g. calendar events or reminders) arriving while the adapter is not logged in no longer crashes the adapter into a restart loop; it is answered with an error instead
* (jbraeuer) fixed: `photosDownload` took minutes per photo in large libraries, because it paged through 'All Photos' to find the id (and again for every fallback version). Photos returned by `photosGetPhotos` are now kept (up to 5000) and downloaded with one request; a failed download (e.g. expired URL) falls back to the old lookup. A non-OK download response now raises an error instead of returning an error page as image data
* (ticaki) new: when an Apple account has more than one trusted phone number, the instance configuration now offers them for selection before the SMS code is requested — Apple confirms a request to its own default number with `HTTP 200` even when that number is no longer reachable, so no SMS arriving was indistinguishable from a broken request
* (ticaki) fixed: the SMS request now carries the `nonFTEU` flag and the full retry payload of the *selected* number instead of always those of Apple's default
* (ticaki) new: the log and the admin UI name the number a code was actually requested for, and the log lists the account's remaining trusted numbers when the SMS does not arrive
* (ticaki) fixed: when Apple has locked the Apple Account for security reasons (Apple error `-20209`), the adapter no longer reports it as a wrong password / stale session and retries — it stops with a clear message: unlock the account at https://iforgot.apple.com and start the instance again
* (ticaki) fixed: the session recovery gives up after 5 re-authentications in a row instead of logging in every 30 minutes forever — such a series of logins can get the Apple Account locked
* (ticaki) fixed: the security-key login no longer fails after a successful touch — Apple answers a valid assertion with `HTTP 409` without an error code; the adapter now continues with the trust step (as it already did for the 6-digit code) instead of aborting with "Security-key verification failed (HTTP 409)"
* (ticaki) fixed: refreshing the security-key challenge keeps Apple's rotating session headers, and an empty answer from Apple is reported as such instead of `Unexpected end of JSON input`

### 2.1.2 (2026-09-15)
* (ticaki) fixed: when Apple requires the account holder to accept updated iCloud terms and conditions (`termsUpdateNeeded`; Find My answers `HTTP 450` although the session is valid), the adapter stops with a clear error message — accept the terms at icloud.com or on an Apple device and start the instance again — instead of re-authenticating in an endless loop
* (ticaki) fixed: a session recovery now performs a real re-login — session token and cookies are dropped, the trust token is kept so no new MFA is required — and backs off (10 s, 1 min, 5 min, 15 min, 30 min) when it keeps failing, instead of re-validating the same session token every 10 s
* (ticaki) new: option "Accept updated iCloud terms automatically" (off by default) — when Apple flags the account with `termsUpdateNeeded`, the adapter fetches the current terms version via `/getTerms`, confirms it via `/repairDone` and re-runs `accountLogin`, the way pyicloud's `accept_terms` does; enabling it means agreeing to Apple's terms without reading them
* (ticaki) fixed: a failed refresh during startup no longer reports "iCloud connection established"

### 2.1.1 (2026-09-15)
* (ticaki) fixed: the adapter crashed with `UNCAUGHT_EXCEPTION` (unhandled promise rejection `HTTP 450`) when Find My rejected the session — the Find My service started a second, unmonitored `refresh()` in its constructor in parallel to the adapter's own call; the adapter's error handling and session recovery now apply
* (ticaki) fixed: reminders text containing U+2028/U+2029 line separators or control characters is normalised before being stored

### 2.1.0 (2026-09-10)
* (ticaki) new: `calendar.agenda` — every event of a configurable window (days back / days ahead, selectable calendars) as one JSON object keyed by local day, with calendar title and colour and absolute alarm times; rebuilt on every refresh and shortly after midnight, written only when it changes
* (ticaki) fixed: an event that started before today and is still running (e.g. a multi-day all-day event) no longer disappears from the calendar slots
* (ticaki) changed: the calendar refresh and `queryCalendarEvents` share one month-by-month fetch

Older changes are listed in [CHANGELOG_OLD.md](CHANGELOG_OLD.md).

## License
MIT License

Copyright (c) 2026-2027 ticaki <github@renopoint.de>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.