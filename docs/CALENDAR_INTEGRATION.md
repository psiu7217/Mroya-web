# Calendar frontend integration

Contract source: [Calendar API, Backend PR #28](https://github.com/psiu7217/Mroya-api/blob/e0fcc38738e83fdfb4a84ff69ff42dc4c8d773ac/docs/CALENDAR-API.md), checked against its Django views, serialization, recurrence expansion and Google configuration code. The frontend depends on this API being installed; it does not install or modify Backend.

`calendar_rest` enables Calendar CRUD. `calendar_rest` plus `connections_rest` enables access to Google Calendar settings. The authenticated connection endpoint decides account access. For ordinary accounts this requires the public-access setting in [API PR #162](https://github.com/psiu7217/Mroya-api/pull/162). A `feature_unavailable` response hides the Google connection entry for the session. Google sign-in for Mroya and Calendar consent are independent.

All traffic uses the existing `MroyaApi`/live source, same-origin `/api/v1/`, Django session and CSRF. DTO/read validation is in `src/api/calendar.ts`; presentation and recurrence conversion in `src/hooks/calendarAdapters.ts`; one account-scoped controller/hook in `src/hooks/useLiveCalendar.ts`. Both existing views get the same confirmed Google connection. Design keeps its separate offline simulation.

## REST and recurrence

- GET `calendar/events/?start_date=...&end_date=...&limit=100&offset=...` loads the visible range, paginating and deduplicating occurrences. Changing month/year reloads the range. A bounded 5,000-occurrence client limit reports an error rather than pretending completeness; narrow the view if exceeded.
- POST `calendar/events/`: `{submission_id,event}`.
- GET/PATCH/DELETE `calendar/events/{UUID}/`: detail or versioned mutation (`{submission_id,version,changes}` for PATCH; no changes for DELETE).
- Occurrence UI keys use `occurrence_id`; mutations use `series_id`/`id` and the observed version. Edit fetches the master before populating the existing editor. The date input edits its complete DTSTART. Recurrence edits/deletes affect the entire series; provider exceptions/read-only instances cannot be edited.
- RecurrenceEditor numeric weekdays map to MO–SU; `endDate`/`endCount` map to mutually exclusive `until`/`count`. Backend expands instances, with no second browser expansion in live mode. Opaque Google rules survive ordinary title/time edits and can be replaced with an explicit normalized rule.
- Time is an event-local wall clock with its IANA timezone displayed. Enter HH:MM or `All day`; exact creation uses the account timezone. All-day end dates remain exclusive. No end/duration is invented when the API has none. Unsupported person/counterparty and reminder controls are disabled in live Calendar; their separate APIs are not invented.
- Forms wait for confirmation and retain their draft after failure. A lost response retains the exact mutation body/submission UUID in memory. Only explicit **Retry / check calendar** replays it. A successful retry closes only the matching unchanged form; navigation or a changed draft cannot cause an automatic new write. 409/404 refresh the server range and require review; 401 follows normal session expiry, 403 uses normal CSRF refresh on manual retry.

## Google state

GET `calendar/google/connections/` is authoritative. POST `google/start/` returns a validated Google HTTPS authorization URL. Reconnect supplies the server-issued connection UUID. The browser removes the `calendar_google` return hint and displays success after GET confirms a connected account with a selected, available primary calendar. The success notice tells Android users to switch back to Mroya, which refreshes the connection on resume.

API PR #162 assigns the primary calendar and issues the `calendar.events.owned` OAuth scope. Web shows the existing connections so owners can reconnect or revoke each one. PATCH `google/connections/{UUID}/` sends `sync_enabled`. POST `.../sync/` requests one cycle without enabling automatic sync. DELETE disconnects the chosen account and reports whether Google confirmed revocation. These actions are followed by GET. Periodic visible-page and focus refreshes show progress. Requests are aborted and late account-scoped results ignored on logout or unmount.

The Privacy page reads and writes calendar chat consent through `GET/PATCH me/privacy/`. The `google-data-ai-v2` notice explains the OpenRouter to Fireworks route in English and Russian. PATCH includes the version shown to the user. If it changed, Web refreshes the notice and waits for another choice. Users can withdraw existing consent while calendar chat is unavailable.

Pending/initial/running, partial failures, per-calendar errors, conflicts, reconnect and retry deadlines are presented from confirmed responses. OFF's `paused` status is not mistaken for failure. Turning OFF remains available during work/errors. Conflict has no fake resolution action. Last synced is the backend timestamp, not a browser success timer. The API exposes job totals but no per-event status or import/export counts; the frontend does not turn those into invented success badges/counts.

## Staging acceptance

1. Use the staging API and worker from [API PR #162](https://github.com/psiu7217/Mroya-api/pull/162), public calendar access, calendar chat, and a Google OAuth test account. Sign in as an ordinary user.
2. Open Settings → Connections → Google Calendar, complete consent, and verify that the callback returns to the Google Calendar settings with a server-confirmed result. Switch back to Android and confirm the connection refreshes.
3. Use a fictional event to verify creation or rescheduling in both directions. Check Sync now and the automatic sync switch in the same screen.
4. Open Privacy, enable calendar chat, and ask about the fictional event. Withdraw the consent and check that calendar chat stops using Google events while sync continues. Verify the notices in Russian and English.
5. Disconnect the test connection and check the API’s revocation status.


## Calendar UX and Upcoming commitments

Every creation entry point opens on the selected complete civil date. Reopening
(after Cancel) resets that date; changing the selected day never overwrites an open
form's manually entered date. Both exact-time editors accept four digits (1630 ->
16:30), reject incomplete/out-of-range times before any mutation and expose an
explicit All day checkbox. Backend validation remains an additional boundary.
The month title has a stable 150px / 160px width. The large desktop Google banner
is hidden only for a connected account with confirmed autoSync=true and no displayed
attention state; the mobile Settings entry remains present during background sync.

Upcoming is separate controller state, never the visible grid's event page. It
queries the same existing Calendar REST source over at most 366 civil dates
(including two days of timezone overlap), paginates independently (100/page, max
50 pages), deduplicates occurrence IDs, then sorts/filter-selects five starts.
The horizon is approximately 12 months; a larger result reports an explicit error,
not a fabricated complete list. Empty state describes the horizon and read errors
have a separate Retry. No new endpoint, timer, persistence or browser live recurrence
expansion is used. Offline Design repeats use the existing recurrence helper only.

Exact starts are compared as instants in each event's IANA timezone/explicit offset;
all-day entries remain civil dates and stay upcoming throughout their current day.
The lower bound is max(now, selected future date in the profile timezone). Account
changes/logout/date changes fence old reads; visible-page polling/focus, successful
CRUD and existing sync refreshes reload Upcoming independently of the grid.
No existing event date/time is rewritten by changing the profile timezone.
