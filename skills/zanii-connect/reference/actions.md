# Zanii Connect — action catalog

Every action is `provider.action` and takes `connection_id` plus the params below.
Actions marked ⛔ are `requires_confirmation` (return an approval link, not a result).
Call `GET /tools` / `tools/list` for the live, authoritative schema.

## Google — fully built out (36 actions)
All 35 of the original actions certified live on 2026-09-08 — every one round-tripped on
real data (`example/test_google_all35.py` is the rerunnable proof). Since then:
Google Meet links, `calendar.respondEvent` and Gmail attachments were added and each
verified live on 2026-09-30 / 10-01.

### Gmail (10) — connect provider `gmail`
- `gmail.search {query, max_results}` — Gmail search syntax.
- `gmail.getMessage {message_id, format?}` · `gmail.getThread {thread_id}`
- `gmail.listLabels {}` · `gmail.getProfile {}`
- `gmail.sendEmail {to, subject, body, cc?, bcc?, attachments?[]}` ⛔
- `gmail.reply {thread_id, to, body, subject?, message_id?, attachments?[]}` ⛔ (message_id =
  RFC-822 Message-ID for correct threading)
- `gmail.createDraft {to, subject, body, cc?, bcc?, attachments?[]}`
- **Attachments** (send / reply / draft): `attachments: [{filename, mime_type?, content_base64}]`,
  **2.5 MB total across all files**. Standard base64 (line-wrapped is fine); invalid base64 is
  rejected rather than silently mailing a corrupt file, and going over the cap fails with
  `attachments exceed 2.5 MB in total`. `mime_type` defaults to `application/octet-stream`.
  Unicode filenames work. Omit `attachments` and the message stays plain text, exactly as before.
- `gmail.modifyMessage {message_id, add_labels?, remove_labels?}` — read/unread
  (UNREAD), archive (remove INBOX), star (STARRED), etc.
- `gmail.trashMessage {message_id}` ⛔

### Calendar (7) — provider `google-calendar`
- `calendar.listEvents {max_results?, time_min?}` · `calendar.getEvent {event_id}`
- `calendar.listCalendars {}` (needs full calendar scope)
- `calendar.createEvent {summary, start_time, end_time, timezone?, location?, description?, attendees?[], add_meet?}` ⛔ (notifies attendees; `timezone` defaults UTC — give the times an explicit offset like `+04:00`; apostrophes/URLs in `description` are fine)
- `calendar.updateEvent {event_id, summary?, start_time?, end_time?, timezone?, description?, location?, attendees?[], add_meet?}` ⛔
- `calendar.deleteEvent {event_id}` ⛔
- `calendar.respondEvent {event_id, response: accepted|declined|tentative, email, comment?}` ⛔ —
  RSVP to an invite. `email` is your own address **as it appears on the invite**. Changes only
  your own `responseStatus`; the organizer's guest list is left intact (verified live on a
  multi-guest event).

**Google Meet links.** Pass `add_meet: true` to `createEvent` (or `updateEvent`, to add one to an
existing booking) and the event comes back with a real Meet URL.
**Read it from `hangoutLink`** — Google's own camelCase key, which the vault passes through
unmapped. ⚠️ The published `response_schema` currently advertises `hangout_link`; that name does
**not** exist in the response. Trusting the schema yields `None` and a bot will think Meet failed.

### Contacts (6) — provider `google-people`
- `people.listContacts {page_size?}` · `people.getContact {resource_name}`
- `people.searchContacts {query, page_size?}` (new contacts index asynchronously)
- `people.createContact {name, email?, phone?}` ⛔
- `people.updateContact {resource_name, etag, name?, email?, phone?}` ⛔ (etag from getContact)
- `people.deleteContact {resource_name}` ⛔

### Drive (7) — provider `google-drive`
- `drive.listFiles {page_size?, query?}` · `drive.getFile {file_id}`
- `drive.downloadFile {file_id, mime_type?}` — mime_type exports Google-native files
  (e.g. text/csv); returns `{content}`.
- `drive.createFolder {name, parent_id?}` · `drive.copyFile {file_id, name?}` — need full `drive` scope
- `drive.shareFile {file_id, email?, role?, type?}` ⛔ · `drive.deleteFile {file_id}` ⛔

### Sheets (6) — provider `google-sheets`
- `sheets.readRange {spreadsheet_id, range}` (range e.g. `Sheet1!A1:C10`)
- `sheets.createSpreadsheet {title}` · `sheets.addSheet {spreadsheet_id, title}`
- `sheets.appendRow {spreadsheet_id, range, values[][]}`
- `sheets.updateRange {spreadsheet_id, range, values[][]}` ⛔
- `sheets.clearRange {spreadsheet_id, range}` ⛔

## X / Twitter (25) — provider `x` — deployed 2026-09-14
The complete v2 user-context surface (OAuth 2.0 + PKCE, tokens auto-refreshed via `offline.access`).
Post ids are plain numeric strings, returned by every create action.

- Identity: `x.getMe {}` · `x.getUser {username}`
- Posting ⛔: `x.createPost {text, reply_settings?}` · `x.reply {text, reply_to_id}` · `x.quotePost {text, quote_id}` ·
  `x.createThread {posts[2–25]}` (each replies to the previous) · `x.createPoll {text, options[2–4], duration_minutes?=1440}` ·
  `x.createImagePost {text, image_url | image_base64, mime_type?}` · `x.createVideoPost {text, video_url | video_base64}` ·
  `x.deletePost {post_id}` (destructive)
- Engagement ⛔: `x.like` / `x.unlike` / `x.repost` / `x.unrepost` / `x.bookmark` / `x.unbookmark {post_id}` ·
  `x.follow` / `x.unfollow {user_id | username}`
- Reads: `x.getPost {post_id}` · `x.searchRecent {query, max_results?}` · `x.getMyPosts` · `x.getMentions` ·
  `x.getHomeTimeline {max_results?}` · `x.getDMs {max_results?}`
- DMs ⛔: `x.sendDM {text, user_id | username}`

**What decides success is the X project's paid credits/tier, not the vault.** With no credits every call
except `x.getMe` returns X's own `provider 402: credits depleted` (surfaced verbatim); it clears as soon as
credits or a Basic+ plan are added to the project in the X developer portal — no code change.
Certification script: `example/test_x_all.py` (reports X-gated rows as TIER-GATED, deletes every post it made).

## LinkedIn (9) — provider `linkedin` — all certified live 2026-09-14
Everything a standard (self-serve) LinkedIn app is allowed to do, each round-tripped on a real
account (`example/test_linkedin_all.py`, 12/12). Post URNs look like `urn:li:share:…` /
`urn:li:ugcPost:…` and are returned by every create action.

- `linkedin.getProfile {}` — name, email, picture, person id (OIDC `userinfo`).
- `linkedin.createPost {text, visibility?=PUBLIC|CONNECTIONS, disable_reshare?, link?, link_title?}` ⛔ — text post, optional article card.
- `linkedin.createImagePost {text, image_url | image_base64, alt_text?, visibility?}` ⛔ — one image (vault fetches the URL server-side).
- `linkedin.createMultiImagePost {text, image_urls?[] and/or images_base64?[] (2–20 total), visibility?}` ⛔
- `linkedin.createVideoPost {text, video_url | video_base64, title?, visibility?}` ⛔ — uploads, then waits for LinkedIn to process (up to ~2 min).
- `linkedin.createPoll {question, options[2–4], duration?=ONE_DAY|THREE_DAYS|SEVEN_DAYS|FOURTEEN_DAYS, text?, visibility?}` ⛔
- `linkedin.updatePost {post_urn, text}` ⛔ — edit one of the member's own posts.
- `linkedin.deletePost {post_urn}` ⛔ — delete one of the member's own posts (destructive).
- `linkedin.getReactions {post_urn}` — reactions on a post.

**Scheduling (any provider):** approve with a time — `POST /tools/approval {approval_id, approved:true,
run_at:"<ISO 8601 UTC>"}` → `{status:"scheduled", job_id, run_at}`; the vault publishes at `run_at`
(≤ 7 days ahead; poll `GET /jobs/{id}`). Certified: fired 11 s after `run_at`.

**Gotchas (LinkedIn's rules):** near-duplicate text of a recent post is rejected with
`provider 422: Content is a duplicate of …` — vary the wording. Tokens last **60 days with no
refresh**; the connection then shows `needs_reauth` and the user reconnects.

**Not available to a self-serve app (LinkedIn returns 403 server-side, partner program only):**
reading the feed or your own posts, comments (read/create), creating reactions, reshares,
post analytics, company/organization pages, connections, messaging, search. Applying for
LinkedIn's Community Management API unlocks comments/reactions/reshares/analytics/org pages.

## WhatsApp (22 actions), provider `whatsapp`
Connects by Embedded Signup, not `POST /connect` (see `api.md`). Built and unit-tested;
**not yet certified live against a real number**. `phone_number_id` / `waba_id` are optional
everywhere: they default to the connection's own.

**Free-form sends** (24h window only). All ⛔. `to` is E.164.
- `sendMessage {to, body, preview_url?}` (4096 chars max)
- `sendImage` / `sendVideo` / `sendDocument` / `sendAudio` / `sendSticker`
  `{to, link | media_id | file_url | file_base64, mime_type?}`; `caption?` on image, video and
  document; `filename?` on document. URLs must be public http(s).
- `sendInteractive {to, body, options[{id?, title, description?}], interactive_type?: button|list,
  header?, footer?, button_text?, section_title?}`: 1-3 buttons or 1-10 list rows. Button titles
  are cut to 20 chars, row titles to 24.
- `sendLocation {to, latitude, longitude, name?, address?}`
- `sendContacts {to, contacts[]}` · `sendReaction {to, message_id, emoji?}` (empty emoji removes it)
- `reply_to_message_id?` quotes a message on every send except contacts and reaction.

**Templates**
- `sendTemplate {to, template_name, language? (en_US), body_params?[], components?[]}` ⛔: works
  outside the window. `components` overrides `body_params`.
- `listTemplates {limit?}` · `deleteTemplate {name}` ⛔
- `createTemplate {name, body | components, category? UTILITY|MARKETING|AUTHENTICATION, language?,
  header?, footer?, buttons?}` ⛔: name is lowercase with underscores. Meta reviews it before use.

**Media, inbox, account**
- `uploadMedia {file_url | file_base64, mime_type?}` ⛔ · `getMediaUrl {media_id}` ·
  `downloadMedia {media_id}` (returns `content_base64`)
- `markRead {message_id, typing?}`
- `getConversationWindow {contact}` → `{open, closes_at, seconds_left}`. ⚠️ Pass `contact`
  exactly as it arrived in the inbound webhook (`from`): **digits only, no `+`**. With a `+` it
  finds no record and reports the window closed.
- `getPhoneNumbers {}` · `getBusinessProfile {}` ·
  `updateBusinessProfile {about?, address?, description?, email?, vertical?, websites?}` ⛔

## Other providers (baseline actions — expandable like Google)
- **GitHub** (`github`): `listRepos {}`, `listIssues {owner, repo}`, `createIssue {owner, repo, title, body?}` ⛔
- **Slack** (`slack`): `postMessage {channel, text}` ⛔
- **Notion** (`notion`): `listDatabases {}`, `queryDatabase {database_id}`, `createPage {parent_id, title}` ⛔
- **Jira** (`jira`): `listIssues {jql}`, `createIssue {project_key, summary, issuetype?, description?}` ⛔
- **Outlook** (`outlook`): `listEmails {}`, `sendEmail {to, subject, body}` ⛔
- **Zoom** (`zoom`): `listMeetings {}`, `createMeeting {topic, start_time?, duration?}` ⛔
- **Airtable** (`airtable`): `listRecords {base_id, table}`, `createRecord {base_id, table, fields}` ⛔
- **HubSpot** (`hubspot`): `createContact {email, firstname?, lastname?, phone?}` ⛔
- **Trello** (`trello`): `listBoards {}`, `listCards {list_id}`
- **Stripe** (`stripe`): `listCustomers {}`, `listCharges {}`

## Adding actions (for maintainers)
Each action = a dict in `backend/app/registry/loader.py` + wiring in
`backend/app/mcp/adapter.py`: endpoint in `_resolve_endpoint`, param shaping in
`_transform_params` (returns `(body, query)`), and HTTP method via
`_is_get_action` / `_is_delete_action` / `_is_patch_action` / the `sheets.updateRange`
PUT case (else POST). Dynamic actions can also be registered at runtime via
`POST /registry/actions` (admin) with an endpoint template — no code change.
