# Email & SMS marketing — plan

Status: **ES-01…ES-09 (SMS, WO-65) live since 2026-12-31. ES-10…ES-13 (email: the account, designs, the designer, campaigns) live since
2027-01-01.** The user's go-ahead: "SMS first. Build the widget, set-up and SMS through BulkSMSBD; email shows as Coming". There is
no switch any more: every project can choose email. **ES-14 (sign-up form, contacts API) live since 2027-01-01.** **ES-15
(Twilio, more countries) live since 2027-01-01.** **ES-16 (any other SMS company) live since 2027-01-02.** **ED-01…ED-05 (the email
designer, second time) built 2027-01-02, not deployed.** Next: ES-17. What differs from the plan is in §15 to §23.
Work orders ES-01…ES-20 are in §12. This plan widens the campaign part of
`README.md` (MK-02, MK-12…MK-16, stores only) into a **Marketing widget any project can add** in the
tenant panel. Where the two differ, this file wins; §11 lists what it replaces.

## 1. The user's words (2026-12-30)

> on mint tenant, plan email/sms marketing widget. plan an extensive widget. Scheduled email/sms. write sms and
> schedule the delivery, same for email. for sms gateway for now only we'd have bangladeshi, bulksmsbd that we
> already have. plan other sms gateways internationally. emails should have options to design emails easy and fast -
> the designer. sms should have word count. the marketing pages should be very easy to use so that people do not face
> any difficulty. take reference from email/sms marketing applications which are the best globally. marketing tab
> should have contacts/contact groups etc

Then, after seeing the first version:

> instead of every project having the section, must have widget, in the widget should have configuration, like sms +
> email or just email then connect the email, choose sms country/provider. and then after configure a sidebar category
> with items would appear that would help in the marketing campaign, also a marketing dashboard under the section, which
> shows the calendar, marketing stuffs, analytics and all.

## 2. The idea in six lines

0. **Marketing is a widget.** Add it in Widgets, choose SMS, email or both, connect them, turn it on. Only then does a **Marketing** section appear in the sidebar.
1. The section opens on a **Dashboard** (calendar, numbers, what's next). Under it: Campaigns, Calendar, Contacts, Groups, Templates, Settings.
2. Email and SMS work the same way: **Who → Message → When → Check and send**. Learn one, know both.
3. The panel always says, before sending, how many people get it, how many SMS that is, about what it costs and when it ends.
4. Nobody starts from an empty page: emails start from a ready design in the business's own logo and colours.
5. Every project sends through its own accounts (BulkSMSBD, email), as couriers and email accounts do today.

## 3. What we take from the best apps

| App | What it does well | What we do |
|---|---|---|
| Mailchimp | The campaign builder is a checklist; each finished part gets a tick, in any order | Four steps, each ticked when ready, any step can be opened; the draft saves itself |
| Klaviyo | Counts characters and parts as you type (160 / 70), shortens links to count clicks, quiet hours, doesn't message the same person twice in 24 hours | All four, plus a word count and the cost in taka |
| Brevo | Quick to a first campaign; email and SMS side by side in every plan | One Campaigns page for both; the dashboard shows what's left before a first send |
| Omnisend | Email and SMS built around a store's orders | Product and coupon blocks, orders and revenue in the report (stores) |

What we leave out on purpose: Mailchimp's audiences + segments + tags + groups. We have **contacts** and **groups**, nothing else.

## 4. What exists already (checked 2026-12-30)

| Piece | Where | Use |
|---|---|---|
| Email accounts per project (SMTP, test, default) | M-14 `mailAccount.model.ts`, `mail.function.ts` | Campaign emails go out through them; needs a separate username and an hourly / daily limit (ES-10) |
| Email designs (logo, colours, footer) | M-03a `mailDesign.function.ts` | Becomes the **brand** every new email starts with |
| BulkSMSBD sender | `library/controllers/marketing/sendSms.controller.ts` | The request only. It uses one key from env, plain `http`, and no log: the new adapter replaces it |
| Drag-and-drop email editor + MJML renderer | SAMC CRM: `samc-crm/src/app/newsletters/[id]/edit/_editor` (≈ 2,700 lines), `samc-crm-backend/services/newsletter` (doc, email, lint, merge tags) | Moved into Mint. Same Chakra v3 panel library. Rich text in place and the image picker (their NL-07) aren't built there yet, so they are built here |
| Minute tick with a lock, one job at a time | `automationDue.function.ts` | Same pattern sends campaigns |
| Phone clean-up | courier code | Moves to `library/functions/phone.ts` (MK4), extended to all countries |
| DNS checks (SPF, MX…) | `/tools/email-check` | "Is this address ready for bulk email?" (ES-10) |
| Old `SendBulkSmsModal`, `buldSmsController` | old platform | Not used: it marks SMS "delivered" without knowing, and rounds Bangla parts wrongly |

## 5. Decisions

| # | Decision |
|---|---|
| E1 | **Marketing is a widget, off by default.** Any project type can add it (Widgets → Add a widget → Marketing); nothing about it shows anywhere until it is set up. Mint-tenant first; the commerce panel and the panel app follow in ES-20. |
| E1a | **A second kind of widget.** Today's widgets go on the customer's website: each has a snippet, and its settings are read publicly by `mint.js`. Marketing is a tool for the team, with no snippet. The catalogue entry gets `kind: 'panel'`, and the picker has two headings: **For your website** and **For your team**. Its settings are **never** put in `SiteWidgets` (that document is public); they live in `MarketingSettings`, keys sealed in `MessagingConnection`. |
| E1b | **Set-up, in the widget wizard people already know:** *Channels* (SMS and email / email only / SMS only) → *Email* (pick one of the project's email accounts, or connect one in the existing dialog, then a test) → *SMS* (choose the **country** you send to → the gateways that work there → key, sender ID, price per SMS → a test SMS and the balance) → *Your business* (name, address, logo, colours, time zone, sending hours; filled in from the project) → *Review and turn on*. Steps for a channel not chosen are skipped. It saves as you go and can be finished later. |
| E1c | **It can only be turned on when every chosen channel has passed its test**, so the section never opens onto something that can't send. Turning it on goes straight to the Dashboard. |
| E1d | **Only what was chosen is shown.** Email only: no SMS buttons, counters, balance or columns anywhere. Another channel, country or gateway is added later from Marketing → Settings, which is the same set-up. |
| E1e | **Turning it off** hides the section and pauses what is scheduled, naming those campaigns first. **Removing it** cancels them. Both keep contacts, reports and unsubscribes, so adding it again picks up where it stopped; deleting the data is a separate, confirmed button. **Unsubscribe links in sent messages keep working either way.** |
| E1f | **Who**: adding and setting up = people who may build (as widgets today) or manage the project. In the section, three new permissions: see marketing, write campaigns and contacts, **send**. Someone without *send* prepares a campaign and asks a manager to send it. |
| E2 | **Contacts are their own list**, not the project's customer pages. One person = one contact, matched by email, then by phone. They come in five ways: typed; **Excel / CSV**; **from a page** (Customers, Leads… pick the page, the name / email / phone fields, and it stays in step); a sign-up form on the website; the public API. Unsubscribing a contact never changes the customer record. |
| E3 | **Groups are the only way to sort people**, of two kinds: **picked by hand**, or **fills itself** by rules ("City is Dhaka", "Joined in the last 30 days", "Didn't open the last 3 emails"; stores add spent, orders, last order, bought product — the MK10 rules). A contact can be in many groups. A group shows how many can get SMS and how many can get email. |
| E4 | **One campaign = one channel**, email or SMS, one or more groups, minus groups to leave out. People in two groups get it once. The list is frozen when sending starts; consent is checked again for each person at that moment. |
| E5 | **Four steps, one draft**: Who, Message, When, Check and send. It saves by itself. A missing thing is said in words beside its step ("Connect BulkSMSBD first"), with the button that fixes it; Send is never just grey. |
| E6 | **SMS counter**: words, characters, and how many SMS one message becomes. English 160 / 153 characters per part, Bangla or any special sign 70 / 67. It also catches the sign that turned an English message into a 70-character one (’ “ ” – ৳) and swaps it in one click. Names are counted at each person's real length in the Check step, so the total there is exact. Over 6 parts is refused. |
| E7 | **The stop line**: marketing SMS end with `Stop: mintapp.shop/l/<8 letters>` (about 30 characters, counted). Bangladeshi gateways don't take replies, so "reply STOP" can't work there. This shortens MK9 / MK15's link: one path, the token knows what it is. |
| E8 | **Emails start fast**, five ways: a **ready design** (12 starters: offer, new arrival, newsletter, event, Eid / Pohela Boishakh / New Year greeting, thank you, reminder, win-back…), a **quick email** (type the words, the brand does the rest), a **past email** copied, a **saved template**, or **blank**. All come in the project's logo, colours and footer. |
| E9 | **The designer is blocks, not a free canvas**: heading, text, image, button, columns, products (stores), coupon (stores), gallery, video, quote, social, divider, space, footer. Drag in, click to edit in place, a short panel on the right. Undo, autosave, computer / phone preview. **What you preview is the real email** (made on the server; by our own renderer instead of MJML, §17). It can't be made to break in Outlook or on a phone, which a free canvas can. |
| E10 | **Before-you-send check** for email: no subject, a picture without a description, an empty link, a button that goes nowhere, over 100 KB (Gmail cuts it), address missing from the footer. Problems open the block they are about. |
| E11 | **When**: now, or a date and time in the project's time zone. "Now" waits 60 seconds with **Undo**. A scheduled one can be moved or cancelled until it starts, paused while it runs. Marketing SMS go out **9:00–21:00**: a time outside is moved to the next morning after telling the person. Repeats (every week, every month) come in ES-17. |
| E12 | **It says when it will finish.** Each email account has an hourly and daily limit (presets: Private Email 500 an hour; the owner can change it). 5,000 emails at 500 an hour = about 10 hours, shown on Check and on the Calendar. Campaigns never use the last 10%, kept for order emails and password resets. |
| E13 | **Bigger lists use a bulk email service through the same Email accounts page**: Amazon SES, Brevo, SendGrid, Mailgun and Resend all accept SMTP, so nodemailer stays (MD1′). It needs a username that isn't the address (SES, SendGrid) → ES-10. |
| E14 | **Sending is a queue.** `CampaignRecipient` rows, claimed one batch at a time under a lock, so a restart carries on and nobody gets it twice. If the gateway doesn't answer, that batch is marked **"Not sure"** and is never sent again by itself: a second SMS costs money and annoys. It runs in the web server like the other ticks; it moves to its own dyno if memory or volume asks for it. The extraction worker isn't used: one big scan would hold up a 9:00 campaign. |
| E15 | **Consent** per contact per channel: can receive / unsubscribed / bounced, with where and when. Imports ask one plain question: "Did these people agree to hear from you?" An unsubscribe is never undone by an import or sync. Stores keep MK8's choice (soft opt-in or opt-in only). |
| E16 | **Don't pester**: people who got a campaign on the same channel in the last 24 hours are left out (Klaviyo's default), a switch in When. |
| E17 | **Reports**: sent, delivered (where the gateway tells us), failed with reasons in words, opened ("about": Apple Mail opens everything), clicked per link, unsubscribed. Stores: orders and revenue (MK14). "Send again to people who didn't open" in ES-17. |
| E18 | **Safety**: a test to yourself first; over 1,000 people asks you to type the number; an optional monthly SMS limit; a campaign stops itself when 10% of the first 200 fail, and says why. |
| E19 | **Money**: the gateway bills the business. Mint shows an estimate from the price per SMS typed in Settings (gateways don't tell it over the API) and the balance left. Not enough balance is said in Check, before sending. |
| E20 | **AI over MCP only** (the user's rule): the person's own AI can add contacts, write SMS and design emails as drafts, and send a test. Sending or scheduling is always done by a person in the panel. |
| E21 | **Data**: shared, tenantScoped collections (the Atlas cap): `MarketingContact`, `MarketingGroup`, `MarketingCampaign`, `CampaignRecipient`, `EmailTemplate`, `MessagingConnection`, `ChannelMessage`, `ShortLink`, `MarketingSettings`, `MarketingDay`. Deleted with the project. |
| E22 | **Explained everywhere**: a guide per page in mint-docs with a link on each card and dialog, in plain words. "Parts", "GSM-7", "DKIM" never appear without saying what they mean. |

## 6. The pages

**Dashboard.** What the section opens on. One period switch (7, 30, 90 days) for all of it, in this order:
- *Buttons*: New SMS, New email.
- *Needs attention*, only when there is something: low SMS balance, a failed campaign, a draft waiting for approval, a sending address that isn't ready.
- *Numbers* against the period before: people you can reach, SMS sent and their cost, emails sent, opened, clicked, unsubscribed. Stores: orders and sales.
- *Calendar*: this week and next, SMS and email in two colours; click a day to plan one, click a campaign to open it, drag to move.
- *Chart*: messages sent per day or week, with clicks.
- *Next out / going now*, with progress and the finish time.
- *Last campaigns* side by side with their results, best links, contacts gained and lost, and the groups that react best.
- Before the first send: two things to do instead (add contacts, make a campaign), so it is never a page of zeros.

Numbers come from daily totals kept as things happen (`MarketingDay`), not counted from every message on each visit: the web server has 512 MB.

**Campaigns.** One table: name, SMS or email, status (Draft, Scheduled, Sending, Paused, Sent, Stopped), people, clicked, date. Row menu: Edit, Copy, Move, Cancel, Report.
- *Who*: groups to send to, groups to leave out, and the sum in words: "1,240 people. 1,312 in these groups, 41 have no mobile number, 23 unsubscribed, 8 got an SMS today."
- *Message (SMS)*: the text, **Add name** and other details, **Add link** (shortened, clicks counted), saved messages, the counter, a phone showing the message as it arrives, *Send me a test*.
- *Message (email)*: from, subject, preview line, and the design: start from §5 E8, then the designer full screen.
- *When*: Now or Pick a time; quick choices (this evening 7:00, tomorrow 10:00, Friday 11:00).
- *Check and send*: everything on one page, the exact number of SMS, about what it costs, the balance left, when it ends. One button: **Schedule for Fri 8 Jan, 11:00**.
- *Report*: E17.

**Calendar.** The dashboard's calendar full size: month and week; SMS and email in two colours; drag a scheduled one to another day; click a day to start one there.

**Contacts.** Table with search and filters. Add one, import, bring in from a page, export. A contact's page: details, groups, can they get SMS / email, and everything they were sent, opened and clicked. *Import* is three steps: drop the file → match the columns (guessed) → see the result before saving ("812 new, 96 already here, 14 numbers aren't valid").

**Groups.** Cards with a count of each. Make one by hand or by rules, with the people shown as the rules change.

**Templates.** Saved emails and saved SMS; the 12 starters; Brand (logo, colours, font, footer, address).

**Settings.** The widget's set-up again, one card per part. *SMS*: countries and gateways, sender ID, price per SMS, balance, test, which gateway for which country. *Email*: links to Email accounts, limits, "Is this address ready for bulk email?". *Rules*: sending hours, 24-hour rule, monthly limit, the stop line's wording, the unsubscribe page's words.

## 7. BulkSMSBD (the only gateway at first)

From its API page and FAQ, read 2026-12-30:

- `POST https://bulksmsbd.net/api/smsapi` — one text to many numbers (comma-separated). `…/smsapimany` — a text of its own per number (names, stop links). `…/getBalanceApi` — balance.
- `202` = accepted, **not delivered**. Every error code gets its own plain sentence: 1007 "Your BulkSMSBD balance is too low", 1002 "This sender ID isn't right or is switched off", 1012 "A brand-name sender can only send Bangla", 1032 "BulkSMSBD is blocking our server".
- **Needs answers from BulkSMSBD's support** before ES-03 is finished: is there a delivery-report webhook or call (their login page shows one, their API page doesn't)? How many numbers per request (100 until we know)? Is the brand name (masking) allowed for offers?
- **Server address:** BulkSMSBD can refuse servers whose IP isn't on its list, and recommends it. Heroku's address changes, so the owner must switch that check off, or Mint buys a fixed outgoing address (one add-on for all projects). The connect dialog explains it.
- Prices on its site: number sender Tk 0.28–0.35, brand name Tk 0.48–0.55 + Tk 500 set-up. Brand names: A–Z and 0–9, up to 11, 3–5 working days.
- Offers normally go from a number sender, in Bangla, between 9:00 and 21:00; a brand name is meant for service messages. This comes from industry articles and BulkSMSBD's own rules, **not from BTRC's text**, which we haven't seen. The composer warns when an offer is in English; it doesn't block.

## 8. International gateways (planned, not in the first release)

One adapter file per gateway behind one interface (README §5): fields to connect, test, balance, send one / many, delivery reports, replies. Adding one never touches campaigns.

| Order | Gateway | For | Why | Watch out |
|---|---|---|---|---|
| Now | **BulkSMSBD** | Bangladesh | Already in Mint; about 100 times cheaper than international gateways there | No documented delivery report |
| 1 | **Twilio** | Everywhere else | Widest coverage, best documented, test numbers, delivery reports, replies | US $0.0083 + carrier fee, UK $0.056, India $0.0832 per SMS |
| 2 | **Any gateway** (fill in your own) | Local gateways anywhere | Paste the address, the fields and what "success" looks like; covers most small gateways with no code | Only public https addresses; needs a passing test |
| 3 | **Infobip** | Gulf, Africa, Asia | Large international network | Prices by quote |
| 4 | **Telnyx** | US and Canada in volume | US $0.004 + carrier fee, about half Twilio's | Registration as Twilio |
| 5 | **MSG91** | Businesses inside India | Works with India's domestic registration (DLT) | Every sender name and template must be registered first |
| Backup | **Alpha SMS / SSL Wireless** | Bangladesh | A second route when BulkSMSBD is down | Alpha SMS suspends English offers |

Plivo, Vonage, Sinch and Bird do the same job as Twilio; one is added if a customer already has an account.

**In set-up, the country comes first.** Choosing a country lists only the gateways that work there, cheapest first, with the price, what it needs and how long that takes. In the first release Bangladesh → BulkSMSBD is the only one that can be connected; the others show as "Coming". A project can add more countries.

**The gateway follows the number.** `+880…` → BulkSMSBD, everything else → the project's international gateway; the owner can change it per country. Countries with no gateway are left out, and *Who* says so. An international gateway for Bangladesh gives a warning: Plivo lists $0.28–0.46 per SMS there, against about Tk 0.35.

**Rules by country** sit in one table the composer reads:

| Country | Before sending | In the message |
|---|---|---|
| Bangladesh | Sender ID from the gateway | Bangla for offers, 9:00–21:00, stop link |
| US | The business registers itself and its messages (10DLC) in its own Twilio / Telnyx account; days to a week or more | "Reply STOP to opt out", replies handled |
| UK | Nothing for most names; some protected brand names | Name as sender can't take replies → stop link |
| India | From abroad: no DLT, but the sender shows as a foreign route. Domestic: DLT registration | No shortened links |

These are what the gateways publish, not legal advice; the dialog links to the gateway's own page for each country.

## 9. The email side: reaching the inbox

- Gmail, Yahoo and Outlook want SPF, DKIM and DMARC from anyone sending 5,000 a day, one-click unsubscribe, and complaints under 0.3%. We hold every project to it: Settings checks the domain and shows the exact DNS lines to add.
- Every campaign email has the one-click header, a visible unsubscribe link and the business's address. They can be styled, not removed.
- An address that refuses mail for good is marked *bounced* and never mailed again. Over plain SMTP we only see refusals given at once; later ones need the bulk service's webhook (ES-18).
- A `@gmail.com` sender gets a warning: Google limits it to a few hundred a day.
- New sending addresses start gently: 200 on day one, doubling, as a suggestion.

## 10. Not in this plan

WhatsApp campaigns (MK-06 keeps it; the same four steps will take it as a third channel), a reply inbox (M-11), pop-ups, multi-branch journeys, buying phone numbers or SMS credit from Mint.

## 11. What this replaces in the store marketing plan

| Was | Now |
|---|---|
| MK-02 SMS channel | ES-03 |
| MK-12 customer consent | ES-05; the store's own fields and checkout boxes stay MK-12 |
| MK-13 segments | ES-09 (groups that fill themselves) |
| MK-14 unsubscribe | ES-05 |
| MK-15, MK-16 campaigns | ES-06, ES-07, ES-13; coupons and revenue ES-19 |
| M-03 block templates, M-07, M-08 (docs/messaging) | ES-11 / ES-12, ES-05, ES-06…ES-13 |

MK-03 (SMS in automations), MK-04 / MK-05 (order messages, ratings) and phases 2 and 4 stay as they are and use ES-03.

## 12. Work orders

Sizes: S small, M medium, L large. Each one ends with its guide, a smoke test against a stub gateway (**never the live one**), a CHANGELOG entry and a commit.

| WO | What | Size | Status |
|---|---|---|---|
| ES-01 | This plan | S | done 2026-12-30 |
| **Phase 1 — the widget and SMS, start to finish** | | | |
| ES-02 | The Marketing widget: `kind: 'panel'` in the catalogue, picker headings, set-up wizard, `MarketingSettings`, on / off / remove, sidebar section only when on (`project.router.ts` → `tenantNav`), permissions | M | done 2026-12-30, not deployed |
| ES-03 | SMS step: country → gateway list, `MessagingConnection`, BulkSMSBD adapter, sealed key, balance, test, price, error sentences | M | done 2026-12-30, not deployed |
| ES-04 | Contacts and Groups (by hand): models, table, contact page, Excel / CSV import, `phone.ts` | L | done 2026-12-30, not deployed |
| ES-05 | Can receive / unsubscribed, short links, Mint-hosted unsubscribe page | M | done 2026-12-30, not deployed |
| ES-06 | Campaign engine: freeze, queue, lock, hours, limits, undo, pause, stop, "not sure" | L | done 2026-12-30, not deployed |
| ES-07 | SMS campaigns: four steps, counter, phone preview, saved messages, report | L | done 2026-12-30, not deployed |
| ES-08 | **Dashboard** and Calendar: `MarketingDay` totals, numbers, calendar, chart, next out, last campaigns, needs attention | L | done 2026-12-30, not deployed |
| ES-09 | Bring in from a page (stays in step), groups that fill themselves | M | done 2026-12-30, not deployed |
| **Phase 2 — Email and the designer** | | | |
| ES-10 | Email step (until then set-up offers SMS only, email shows as "Coming"): username, limits, bulk-service presets, domain check | M | done 2026-12-31, not deployed (§16) |
| ES-11 | Email content: the document format, validator, MJML renderer, plain text, checks (moved from SAMC). Measure MJML's memory before it's imported on the web dyno (512 MB) | M | done 2026-12-31, not deployed; our own renderer, not MJML (§17) |
| ES-12 | The designer: blocks, edit in place, images from the media library, undo, autosave, preview, test; Brand; quick email; 12 starters; Templates page | L | done 2026-12-31, not deployed (§18) |
| ES-13 | Email campaigns: steps, one-click unsubscribe, opens and clicks, report; email on the Dashboard and Calendar | M | deployed 2027-01-01 |
| **Phase 3 — Growing** | | | |
| ES-14 | Sign-up form (a website widget that fills Contacts) + public API for contacts | M | done, live 2027-01-01 (§20) |
| ES-15 | Twilio, more countries in set-up, gateway by country, country rules, delivery reports, STOP replies | L | done, live 2027-01-01 (§21) |
| ES-16 | "Any gateway"; Infobip, Telnyx, MSG91 when asked | M | "Any gateway" done, live 2027-01-02 (§22); the three others wait until asked |
| ES-17 | Repeats, send again to people who didn't open, two subjects tested | M | open |
| ES-18 | Bounce and complaint webhooks (SES, Brevo, SendGrid, Mailgun, Resend) | M | open |
| ES-19 | Stores: product and coupon blocks, orders and revenue per campaign and on the Dashboard, shopping rules in groups | M | open |
| ES-20 | MCP tools (drafts and tests only), commerce panel + panel app, marketing website | M | open |
| **The designer, second time** ("like Mailchimp but way better", 2027-01-02; §23) | | | |
| ED-01 | The format: more columns and widths, cards, background pictures, phone-only settings, new blocks (points, table, menu, countdown, social icons) | L | **done 2027-01-02** |
| ED-02 | The server: ready sections, saved sections, earlier versions, pictures made for email | M | **done 2027-01-02** |
| ED-03 | The designer: sections, outline, "+" on the email, resizing by hand, dropping pictures, picture editor, copy between emails | L | **done 2027-01-02** |
| ED-04 | Checks while you work, phone beside it, dark mode, looks, "Make it with your AI", earlier versions, HTML out | M | **done 2027-01-02** |
| ED-05 | Guide, tests, records | S | **done 2027-01-02** |

SMS goes first because it is shorter end to end and builds everything email needs: the widget, contacts, groups, consent, the queue, the four steps, the dashboard.

## 13. Questions for the user

1. SMS first, then email (as above), or email first? **SMS first** (2026-12-30).
2. After BulkSMSBD, Twilio as the first international gateway?
3. Someone asks BulkSMSBD's support the three questions in §7.

## 14. Sources

Mailchimp checklist: quickbooks.intuit.com help "Create, send regular email" · Klaviyo SMS: help.klaviyo.com 360035661191, 360040039971 · Brevo / Omnisend comparison (written by Omnisend): omnisend.com/blog/brevo-vs-mailchimp · BulkSMSBD: bulksmsbd.com/bulksms-api-bangladesh.php, /faq.php · Bangladesh practice: telerivet.com/blog/bangladesh-sms-compliance-btrc-masking, twilio.com/en-us/guidelines/bd/sms · Prices: twilio.com/en-us/sms/pricing/us, /gb, /in; plivo.com/sms/pricing/bd; telnyx.com/pricing/messaging; sms.net.bd/Pricing · Rules: twilio.com/en-us/guidelines/in/sms, /gb/sms; twilio.com/docs/messaging/compliance/a2p-10dlc · Bulk email: redsift.com/guides/bulk-email-sender-requirements.
All read or searched 2026-12-30; prices change.

## 15. As built (ES-02…ES-09), where it differs from the plan

- **The card isn't in `WIDGET_TYPES`** (E1a): that catalogue is public. Marketing is its own card on the Widgets page
  (`MarketingCard.tsx`) and a tile in **Add a widget**; no `kind: 'panel'`.
- **No `ShortLink`, `ChannelMessage` or `EmailTemplate` collections** (E21). A recipient row holds its own code; links are
  `<code><n>` on it. Models are all in `library/models/tenancy/marketing.model.ts`; logic in `library/functions/marketing/`;
  panel API `routes-tenant/marketing.router.ts`; public links `routes-public/smsLinks.ts` (`/public/l/:code`).
- **Files are read in the browser** (Excel, CSV, pasted) and sent 2,000 rows at a time, so a big file never sits in the web
  dyno's memory. `check: true` is the dry run.
- **Live links are `mintapp.site/l/…`** (`SHORT_LINK_BASE` on Heroku, 2026-12-31): mintapp.shop has expired. Links already sent need that address for good.
- **`mintapp.shop/l/…` is a rewrite in mint-webpage** (`next.config.ts`). Deploy the website before or with the backend, or
  the stop links in sent SMS go nowhere. `SHORT_LINK_BASE` changes the address.
- **Keys are sealed with `SECRET_ENCRYPTION_KEY`**; without it a gateway can't be connected and the page says so.
- **A blank from a ready-made message ("[shop name]", "[20]") stops the send**; other brackets are the writer's own. A new blank
  in the panel's `starters.ts` also goes in `campaigns.ts` `BLANKS`.
- **BulkSMSBD's answers are partly undocumented**: the balance field and per-number results of `smsapimany` are read
  leniently and were only tested against the stub. Before the first real campaign: connect a real account, send the test,
  then one campaign to two or three own numbers, and compare the report with BulkSMSBD's panel. §7's questions still stand.
- **A mistyped API key never replaces a working one**: saving is refused and the old key stays in use.
- **`marketing` is a reserved page name** in projects now. A project that already has a page at `marketing` would be hidden by
  the section: look for one before deploying.
- Smoke: `scripts/tenancy-smoke/marketing.mjs` (103 checks) with `sms-stub.mjs`; nothing is sent outside the stub.

## 16. As built: ES-10, the email step

- *(Until ES-13; the switch is gone now.)* **`MARKETING_EMAIL=on` switched email on** (`functions/marketing/mail.ts` `emailReady`). Without it the API refuses the email
  channel (`email_coming`) and the panel shows email as "Coming", as today. **ES-13 removes the switch** (or sets it on Heroku):
  until email campaigns exist, nobody should be able to choose email. The Email page's own additions (username, big-list
  services, "Will it reach the inbox?") don't depend on it.
- **Accounts are the project's email accounts** (Project → Email), chosen in set-up or Settings; Marketing keeps only which one
  and its test (`settings.mail`). The test is tied to a hash of the server, address, username and password: change one and
  Marketing asks for a new test before the next campaign.
- **Username** on an account is optional; empty means the address, as before. No migration.
- **Limits** (`functions/mailProviders.function.ts`): `perHour` / `perDay` on the account, null = the provider's usual, 0 = none.
  Checked on provider pages 2026-12-31: Google Workspace 2,000 a day, Microsoft 365 10,000 a day, Private Email 500 an hour,
  Hostinger 1,000 a day on the smallest plan. **Not confirmed**: Zoho's 50 / 200, a personal Gmail's daily limit, the bulk
  services' hourly numbers and Brevo's DKIM names. They are careful starting values the owner can change.
- **Domain check** (`functions/mailDomain.function.ts`): SPF, DKIM, DMARC, and MX when it's missing. DKIM can't be proved missing from
  outside unless the provider's names are fixed (`dkimSure`), so it says "we didn't find one" instead of "it's off".
- **A channel joins only with a passed test, and can't be left** while a campaign of it is waiting or sending. The last channel can't
  be left; that's turning Marketing off.
- **For ES-13**: the dashboard's first steps still say "Write your first SMS" for an email-only project; the engine must read
  `usableMail(project).limits` and keep the last 10% (E12).
- Smoke: `scripts/tenancy-smoke/marketing-mail.mjs` (own SMTP stand-in on 2525). `mail`, `mail-accounts` and `mail-designs` all use
  port 2587: run those one after another.

## 17. As built: ES-11, designs into emails

`library/functions/marketing/email/`: `types` (the format), `clean` (words, links, pictures), `validate` (`checkDoc`), `render`
(`renderEmail` once per campaign, `personalize` once per person), `plain` (the text twin), `checks` (`checkEmail`), `brand`, `tags`,
`preview`. One route: `POST /marketing/email/preview` (`marketing:write`, refused while `MARKETING_EMAIL` is off).

- **No MJML on the server.** Measured with Node's memory held at 512 MB: loading it takes about 72 MB and it holds 90 to 102 MB after use, with
  234 packages; the web dyno has 512 MB and runs at 266 to 345 MB. `render.ts` writes the same tables itself (inline-block columns that stack
  under 480 px, "ghost" tables for Outlook) with no new package: about 19 MB after 5,000 copies, under 1 ms to draw and 0.2 ms a person.
  The same email came out 16 KB with a footer, against MJML's 22 KB without one, and looked the same in Chrome at 700 and 375 px.
- **Not SAMC's code moved over, but its ideas.** Same rows, columns and field-by-field validator. Left out: raw HTML blocks, hide on phone /
  computer, PDF, and their old formats. Added: `products` and `coupon`.
- **Products are a copy** (title, prices, picture, link, and `record`, the product's id) made when they're picked, so a sent email never changes.
  ES-12's picker fills them; the renderer doesn't look anything up.
- **Colours, font and logo left out of a design are the brand's.** Until ES-12's Brand settings, `brandOf` reads the project's default email
  design (Project → Email) and Marketing's business name and address.
- **Every email ends with the business's name, address and an unsubscribe link**, whether or not the design has a footer. No address: it can't be sent.
- **Personal details** are the SMS ones (`{{firstName|there}}`), escaped, put in last. They can't be part of a link. One cut in half by bold text
  is reported, not sent.
- **Limits**: 80 rows, 200 blocks, 12 products a block, 20,000 letters a text; pictures `https://` only. Over 102 KB can't be sent (Gmail would hide
  the unsubscribe link). A newsletter of 82 blocks is 55 KB.
- **For ES-13**: `Rendered.links` is the list clicks are counted by; `personalize` takes `link` and `open`. Links to the shop from the header count
  too; `mailto:`, `tel:` and unsubscribe never do.
- **Not checked**: real Outlook, Gmail and phone mail apps. Only Chrome, beside MJML's version. It takes a test send from a real email account.
- Smoke: `scripts/tenancy-smoke/marketing-email-design.mjs` (85; reads the built files in `dist/`, so run `npx tsc` first).

## 18. As built: ES-12, the designer

Backend `functions/marketing/email/`: `draw` (split from `render`: the drawing alone, no server imports), `designs` (saved emails, preview, test,
products), `starters` (12 designs × English and Bangla), `brand` (`brandView`, `saveBrand`). Collection `marketingemails`; the brand is
`MarketingSettings.brand`. Routes under `/marketing/email`: `designs`, `starters`, `products`, `brand`, `preview`, `test`. All refused while
`MARKETING_EMAIL` is off, and Templates is then "Saved messages", as today.

Panel `src/app/marketing/_email/`: `Designer` (takes a `Store` of save / overwrite / latest, so ES-13 can open a campaign's email in it), `Canvas`,
`FormatBar`, `Settings`, `Preview`, `BrandForm`, `SavedEmails`. Pages `/marketing/templates` (Emails, SMS, Brand), `…/email/new`, `…/email/quick`,
`…/email/[id]`.

- **One drawing, two places.** `types.ts` and `draw.ts` are the same files in the panel (only `./types.js` → `./types`), so what's edited is what's
  sent. **Change one, copy it over**; the smoke test compares them.
- **No editor library.** The email is drawn in a frame; the block being written in becomes editable, and its words are read back as the few tags
  the server allows (bold, italic, underline, colour, links, lists). Pasting from Word keeps only those.
- **Names are chips** while writing and `{{firstName|there}}` in what's saved. They're put in by hand, not by the browser's command, which adds a line.
- **Colours can follow the brand**: `brand`, `onBrand` and `soft` instead of a code. On a coloured band the words and the heading turn light or dark
  together.
- **Saving** is by itself, 1.5 seconds after the last change, with a `rev`. Someone else's change in between is a 409 `changed`: keep mine or use theirs.
- **Brand** keeps only what's changed there; the rest follows Project → Email. The business's name and address stay in Settings.
- **Quick email makes an ordinary design**, so the designer opens it. **Products** need the right to see them (`view-<route>`); their link comes from
  the product page address in Brand.
- **Not in it**: saving your own block, a picture editor, pictures cut to size, dark-mode versions of an email.
- **For ES-13**: a `Store` for a campaign's own copy of a design; "Save as template" there; the dashboard's first steps (§16); remove the switch.
- **Not checked**: real Gmail, Outlook and phone mail apps, still (needs a real email account), and touch dragging on a real phone (the
  arrows on a block do the same).
- Smoke: `marketing-email-design.mjs` (103) and `marketing-email-saved.mjs` (24; its own SMTP stand-in on 2587, so not beside `mail-accounts`).

## 19. As built: ES-13, email campaigns

Backend `functions/marketing/`: `running` (what SMS and email sending share: claiming people, pause, carry on, finish, stop itself), `who` (who gets
it and why not, both channels), `codes` (the 8 letters, and what may follow them), `email/deliver` (many emails over one connection), `email/limits`
(how many an account may send now), `email/batch` (the next few emails of a campaign), `email/campaign` (check, preview, test). `MARKETING_EMAIL` is
gone from the code. A campaign has `channel`, `subject`, `preview`, `design` (its own copy) and `rev`.

- **Sending isn't nodemailer's `sendMail`.** When a connection breaks, that can't say if the email had begun to leave. `deliver.ts` can: before the
  data it's tried again, after it it's "Not sure" and never sent again by itself (E14).
- **Pace.** 90% of the account's hourly and daily limit, counted together with order emails and other campaigns on the same account, and an hour's
  worth spread over its minutes (60 a minute where no limit is known). At the limit it waits and says so; it pauses only after a day of "too many".
- **No sending hours for email** (E11 is about SMS). The 24-hour rule is per channel.
- **Codes** under the same `mintapp.site/l/`: `<8>` their unsubscribe page, `<8><n>` a link, `<8>o` the picture that counts an opening. So the website's
  one-segment rewrite needn't change. Emails write `www.mintapp.site/l/`: the bare domain answers with a 308, and inboxes don't
  have to follow one for one-click unsubscribe.
- **One-click unsubscribe** (RFC 8058): `List-Unsubscribe` and `List-Unsubscribe-Post` on every campaign email; a POST to `<8>` takes effect at once. A
  GET only shows the page, because mail scanners open links.
- **Clicks** by known bots and link scanners aren't counted. **Openings** are all counted, once a person: mail apps fetch pictures through their own
  servers, so a filter would drop real ones. That's why "Opened" says "about".
- **"No such address"** while sending marks the contact `bounced`; a new address on the contact puts them back. Bounces that come later by email, and
  spam reports, aren't read (ES-18).
- **The links count into one place each**: people (`counts.clicked`) and clicks per link. A test's links go straight there and its unsubscribe
  changes nothing.
- **Panel**: `Composer` takes a `channel`; `_components/EmailStep`, `_components/useDraft` (one queue of saves with `rev`, so two people don't
  overwrite each other), `_email/{StartEmail,QuickForm,SeeEmail}`, `campaigns/[id]/email` (the campaign's copy in the same `Designer`). With both
  channels the calendar is coloured by channel and drafts are dashed; with one, by status as before.
- **Also fixed**: a report's list of people stayed at "Waiting" after the campaign finished (SMS too); the stop link's built-in address was the
  expired mintapp.shop (live has `SHORT_LINK_BASE`, so nobody got one).
- **Deployed 2027-01-01** (backend v359, mint-tenant, mint-docs), no migration. mint-webpage (feature and changelog) the same day.
- **Not checked**: real Gmail and Outlook (the unsubscribe button, spam folder), a real provider's limits, a real phone.
- Smoke: `marketing-email-campaign.mjs` (74; its SMTP stand-in is on 2525, so not beside `marketing-mail`).

## 20. As built: ES-14, the sign-up form and the contacts API

Backend `functions/marketing/`: `signup` (the form, the confirming email, its page), `api` (contacts from the project's own server). The widget is
`signup` in `functions/widgets.function.ts`; its script `routes-public/widgets/signup.ts`; routes in `public.router.ts`; the confirm page in
`smsLinks.ts`, under the same `/l/<code>` (24 letters, so the website's rewrite is unchanged). No new collection, no migration: a contact gets
`asked { code, email, name, group, at, from, n, done }` with a sparse index.

Decided while building:

- **A stranger can't change anyone.** Someone who's already a contact is only put in the form's group: no new name, no phone added. If the email
  is one person's and the phone is new, the phone becomes a contact of its own.
- **Confirming by email is on by default.** The contact is there at once with `mail.can: 'none'`, `how: 'form'` ("Waiting to confirm"), and gets
  campaigns after pressing the button (`how: 'confirm'`). The link opens a page that asks once more; opening it changes nothing, because mail
  scanners open links. It lasts 7 days, and is dead once they've unsubscribed after it.
- **Someone who unsubscribed, has a wrong address or was deleted** always has to press the button, even with confirming off. Phone numbers aren't
  confirmed (that would cost an SMS); one that stopped SMS stays stopped.
- **Same answer always**: `{ ok, confirm }` depends on the form's settings, never on whether the person was known.
- **The email has only the owner's words**, never what the visitor typed, so the form can't be used to send someone else's text. A name with a web
  address in it isn't kept.
- **Limits**: 15 tries in 10 minutes per visitor; 1,000 new contacts an hour from the form; confirming emails use at most half of the account's hourly
  and daily limit (300 and 3,000 where none is set), then the form says to try later (429 `signup_busy`) and keeps nobody half; one address gets no
  second email within 10 minutes and 3 a day. A hidden field, a form sent in under 0.7 s and known bots get the thank-you and nothing is kept.
- **Only the project's own website** when it has domains (403 `wrong_site`), like the other widgets.
- **Marketing has to be on**: the form can be added before, but not switched on (400 `marketing_not_on`); turned off later, the form is hidden.
- **`?with=marketing`** on the panel's widget calls: the other panels (mint-commerce, mint-panel, admin…) have older copies of the Widgets page that
  can't draw the group option, so they aren't offered the form. Add it there when their page is updated.
- **Private options and texts** (`private: true`): the group, the confirming and the email's words aren't in the public config.
- **Contacts API**, with a server key, never a browser: `POST /public/api/marketing/contacts` (`agreed` is needed), `GET …/contacts?email=|phone=`,
  `POST …/contacts/stop`, `GET …/groups`. It fills in and renames, never undoes a stop, and refuses unknown details and groups with the known ones
  listed. `marketing` is now a reserved first part of a custom endpoint's address: checked before deploying: no live project had one.
- `Mint.signUp({ email, phone, name, agreed })` for a site's own form, and the `signup` event.
- **Not checked**: a real inbox. **Left out**: the form in the site builder's blocks, a pop-up by itself, a CAPTCHA.
- **Deployed 2027-01-01** (backend v360, mint-tenant, mint-docs), no migration. mint-webpage (`860f036`) says so too: feature, widget list, changelog.
- Smoke: `marketing-signup.mjs` (62; its SMTP stand-in is on 2525, so not beside `marketing-mail` or `marketing-email-campaign`).

## 21. As built: ES-15, Twilio and more than one country

Backend `functions/marketing/`: `gateways/twilio` (and `gateways/http`, what the gateways share), `accounts` (one account per gateway, which country
goes where, prices, tests, balances), `rules` (the table of countries), `smsCampaign` (check, test and start of an SMS campaign), `delivery` and
`consent` (reports, answers). Gateways call `routes-public/smsHooks.ts`: `POST /public/sms/<gateway>/<account>/status/<code>` and `…/reply`. Panel:
`_components/SmsAccount.tsx` is now every account with its countries.

Decided while building:

- **A country is in one account at most.** The number decides the country, the country the gateway, price, hours and how people stop. Costs are kept by
  currency and never added up across two. A country can't move while a campaign is on its way there (409).
- **Numbers without a country code** belong to the project's `home` country. All others need `+`. +1 is told apart by area code; the Caribbean isn't US.
- **Countries with rules of their own**: BD, US, CA, GB, AU, SG, PK, IN, MY, AE, SA, from Twilio's guideline pages. Any other gets 8 am to 9 pm, a stop
  link and "look at the rules of this country". Not legal advice; set-up links to Twilio's page.
- **Hours are by the clock where the person is**: the business's own hours and the country's, whichever is narrower. In a country with more zones, its own
  hours have to be met in all of them, and the business's in the one most people live in; Hawaii and Alaska have their own. Each country of a campaign starts by itself; the campaign ends when the last one has.
- **Links**: IN, MY, AE and SA block them. People there are left out of a message with a web address, and get no stop line.
- **How people stop**: "Reply STOP to opt out" in the US and Canada, and in the UK and Australia when the number is from that same country; otherwise the link. A name
  can't be answered, so it always gets the link.
- **Twilio wants the auth token, not an API key**: only the token can check that a report or an answer is really from Twilio. Each call is checked with it.
- **Answers**: on connecting, the reply address is set only if nothing (or Twilio's demo) was there. Anything else stays (`taken`) until the owner presses
  "Send answers to Mint". STOP stops them; START brings back only who had stopped by themselves. Other answers are ignored. Works with the widget off.
- **Delivery reports** come in any order and more than once; the first that says how it ended counts. "Not sure" becomes sent when one arrives. A
  report that says the account or sender is at fault (an unregistered US number) pauses the campaign. Twilio only; BulkSMSBD stays at Sent.
- **One number sends three SMS every two seconds**, so a stop reaches what hasn't left yet. A Messaging Service goes faster.
- **Price** from Twilio's list, the dearest network of the country, without the US and Canadian networks' extra fee. The owner can type their own.
- **A test waits a few seconds** for the report, so an unregistered number shows in set-up and not in the first campaign.
- **The panel from before ES-15 keeps working** (`view.sms`, `price`, `cost`, `currency`, `balance` of the first account): the backend may go first.

No migration, no new package, no new env needed. Old accounts read as Bangladesh; campaigns already on their way go on as they were (tested). Two
indexes on the recipients change. Twilio is given this server's address from `PUBLIC_API_URL`, or without it the one the panel called. On live
it isn't set, and the panel calls `https://api.mintapp.cloud`, straight to Heroku. Changing that address later means saving each Twilio account again.

**Deployed 2027-01-01** (backend v361, mint-tenant, mint-docs). mint-webpage (`6998c20`, 2027-01-02) says so too: feature and changelog.

- **Not checked**: a real Twilio account, a real phone, real delivery reports. Everything was tested against `twilio-stub.mjs`, written from Twilio's
  documentation.
- **Left out**: reading answers other than STOP and START, a local number per country without a Messaging Service, registering for A2P 10DLC from Mint.
- Smoke: `marketing-twilio.mjs` (92), with `twilio-stub.mjs` on 4589. `marketing.mjs` is 104: a campaign from before ES-15 goes on as it was.

## 22. As built: ES-16, any other SMS company

Backend `functions/marketing/gateways/`: `own` (the request, its fields, what a yes looks like) and `ownHttp` (one safe request to an address an owner
typed). Panel: `_components/OwnGateway.tsx` (the form, the answer, the question after a test), `_lib/ownSms.ts` (reads a pasted example). New route:
`POST /sms/confirm`. In the panel it's called **Another SMS company**.

Decided while building:

- **Paste the example, and the form fills itself in**: a web address, a `curl` command or JSON. It's read in the browser and nothing is sent. Keys in an
  example that look like placeholders are left empty.
- **A field holds one of seven things**: their number, the message, the sender ID, a secret key, a fixed value, one of two values by letters (English, or
  others like Bangla), or a new code each time. It goes in the address, a form, JSON (also nested: `messages[0].to`) or a header.
- **A yes is learned from the test, not typed.** The panel shows what the company answered and asks if the SMS arrived. On "yes" the owner picks the part
  of the answer that shows it. Parts that change each time (ids, times, balances) are only offered as "it has one".
- **Any other answer isn't a yes.** 401, 402, 403, 404 and redirects stop the campaign; 429 tries again later; 5xx and no answer are "not sure", and are
  never sent again by themselves. If everyone in a batch of more than two is refused, the campaign pauses, because the cause is most likely the account.
- **Changing anything but the name, the currency or the price needs a new test.** If the address moves to another server, saved keys aren't sent there:
  they have to be pasted again.
- **Only https and public addresses**, checked at the moment of connecting, no redirects, 64 KB of answer, 30 seconds. Keys are sealed, never shown again,
  and hidden in answers the panel shows.
- **One request a person, ten every three seconds.** No balance, delivery reports or STOP answers: an SMS stays at Sent and people stop with the link.
- Up to **five** in a project, each with its own currency and countries. Only people who can set Marketing up see the address and fields.

No migration, no new package, no new env. `webExtract/fetch.ts` now exports its public-address check.

**Deployed 2027-01-02** (backend v362, mint-tenant, mint-docs). mint-webpage (`d3fcd65`, the same day) says so too: feature and changelog.

- **Not checked**: a real SMS company or phone. Everything was tested against `own-sms-stub.mjs`, whose answers follow the API pages of several companies.
- **Can't be connected**: companies that want messages encrypted, or that only take requests from a fixed IP address (Heroku has none).
- **Left out**: many people in one request, a company's balance or delivery reports, a list of ready-made companies, Infobip, Telnyx and MSG91.
- Smoke: `marketing-own-gateway.mjs` (104), with `own-sms-stub.mjs` on 4591.

## 23. The designer, second time (ED-01…ED-05)

The user, 2027-01-02: "now build an email visual designer, like mailchimp but way better". ES-12's designer stays the base (the real email
on the page, words typed on it, one drawing for the panel and the server); this adds what it lacks. Saved emails keep working as they are:
everything new in the format is optional and the version stays 1.

What the others have, from their help pages (read 2027-01-02): Mailchimp's new builder has up to four columns, ready layouts, separate phone
styles and undo; some of its blocks can't go inside layouts, background pictures can look wrong on a phone with several columns, and
reviewers' most common complaint is editing for the phone. Beefree adds rows saved for reuse, "hide on" per block and row, reverse order on
a phone, and earlier versions.

| What | How we do it |
|---|---|
| **Start from parts, not from nothing** | Ready sections in the project's own look, English and Bangla, seen as they will be; drag or click. Their [blanks] hold up sending, like the ready designs'. |
| **Your own parts** | "Save for later" on any section; used from every email. A copy, not a link between emails. |
| **Work on the email itself** | "+" between any two blocks; drag the line between columns; drag a picture's corner or a space's edge; drop or paste a picture from the computer; copy in one email, paste in another. |
| **The phone isn't an afterthought** | Big headings shrink by themselves; hide on a phone or a computer; picture first or words first; columns kept side by side; a live phone beside the email. |
| **Pictures** | Crop, turn and flip in the designer. Every picture picked gets a copy made for email: JPEG or PNG, 1200 px at most. (Uploads are WebP, which Outlook on Windows doesn't show.) |
| **Know it's right before sending** | What's missing and the size, counted while you work, each with "Show me". A look at dark mode. |
| **Nothing is lost** | Earlier versions, kept 90 days, to look at and go back to. |
| **Any look in a click** | Looks made from the brand's colour and ready ones; separate heading font, letter size and corners. |
| **Their own AI** | A prompt with the format and the brand in it to paste into ChatGPT, Claude or Gemini, and its answer pasted back becomes the email. No AI calls from our server (standing rule). |

**Not in it**: sections that change in every email at once, raw HTML blocks, several people in one email at the same time, a free canvas
(it breaks in Outlook), background pictures in Outlook on Windows (it shows the colour behind them).

**As built**

- Backend, `functions/marketing/email/`: `sections.ts` (25 ready sections, en and bn), `versions.ts`, `pictures.ts`, `art.ts` with
  `routes-public/emailArt.ts` (social icons and the countdown, drawn when the email is opened; shapes only, no font on the server).
  Two new collections: `MarketingSection`, `MarketingVersion` (kept 90 days, 25 an email, 10 minutes apart). No migration, no new package. Icons and countdowns
  load from `api.mintapp.cloud` (`ART` in `draw.ts`; `EMAIL_ART_BASE` changes it).
- Panel, `marketing/_email/`: `Left` (Blocks, Sections, Outline), `InsertMenu` ("+" and "/"), `PictureEditor`, `Health`, `LiveEmail`, `Versions`,
  `WithAI` + `ai.ts`, `KeepSection`, `Shortcuts`, `looks.ts`, `dark.ts`, `clip.ts`, `pictures.ts`.
- `types.ts` and `draw.ts` are still the same file twice (backend and panel); `marketing-email-design.mjs` compares them.
- **Deploy the backend first**: the panel asks it for sections, versions, picture copies and `/email/read`.
- Where there's too little room for the computer layout, the canvas is drawn smaller instead of falling to the phone layout (`Frame`, `fit`).
  Anything that turns a place in the frame into one on the page goes through `onPage`.
- What was copied last is what's pasted: a copied block puts its words in the computer's clipboard, and comes back only while they're still there.
- Dark mode is an imitation of the strongest apps (every colour turned over), not any one app's own rules.
- **Not tried**: a real Gmail, Outlook or Apple Mail inbox; Safari and Firefox; a live S3 bucket.
