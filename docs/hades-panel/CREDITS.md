# Hades: basic fee, own key and credits

Decided with the user on 2026-12-16. This answers open questions 1 and 4 in [README.md](README.md). It is built in
HD-23 (wallet, ledger, metering, the Power page), HD-24 (buying credits), HD-25 (the basic fee and plans) and HD-26
(the super admin's pricing settings).

## How a customer pays

| What they choose | What they pay | Who pays the AI |
|---|---|---|
| **Own key** (Anthropic, OpenAI or Gemini) | The **basic fee** only. No credits. | The customer's own AI account bills them directly. |
| **Hades credits** (default) | The **basic fee** plus **credits** bought from us. | We pay Anthropic, plus 15 % VAT, and charge credits for it. |

- **Basic fee:** everyone pays it. It covers the platform: the panel, channels, storage, servers and support. It never
  pays for AI. Plans can include some credits each month (`includedCredits`, default 0).
- **Credits:** used only when a reply runs on provider `hades` (Thinkcrypt's key, Claude Haiku 5.5 by default).
  A reply made with the customer's own key costs no credits.
- **Out of credits:** Hades sends the fallback line and emails the owner. A Hades on its own key keeps working.
  Emails also go out at 20 % left and at empty.

## What a reply costs: metering by real tokens

Each reply is charged by the tokens it actually used, priced with Anthropic's rates. That includes every call in the
reply: a skill such as `capture_lead` makes a second call, and both are counted. A flat price per reply would lose
money on businesses with large knowledge, because the whole knowledge is sent with every reply.

```
apiCostUsd  = Σ tokens of each kind × Anthropic's price for that kind and model
credits     = apiCostUsd × (1 + vatRate) × (1 + overheadRate) × markup ÷ (1 − gatewayRate) ÷ creditPriceUsd
```

The "kinds" of tokens come from Anthropic's `usage` on each call: input, 5-minute cache writes, 1-hour cache writes,
cache reads and output. Haiku 5.5 has two price levels: a request whose prompt is over 100,000 tokens (cache reads and
writes included) pays the higher level for the whole request.

### The factors (super admin settings, `HadesPricing`)

| Setting | Default | What it covers |
|---|---|---|
| `vatRate` | 0.15 | The 15 % VAT we pay on top of the Anthropic bill. |
| `overheadRate` | 0.20 | Our costs beyond the AI: servers, support, trial credits given away, failed replies, exchange-rate swings. |
| `gatewayRate` | 0.03 | The payment gateway's cut of each credit sale (Polar or Paddle, HD-24). Both charge 5 % + 50¢ a payment (December 2026): 10 % of a $10 pack, 6.1 % of $45, 5.3 % of $160. **0.03 is too low**: set it to match the packs that sell most. |
| `markup` | 2.5 | Our margin on the loaded cost. 2.5 leaves 60 % of each sale, after the gateway, as profit. |
| `creditPriceUsd` | 0.01 | What one credit sells for. |
| `creditPriceBdt` | 1.25 | The same in taka. Set it by hand when the exchange rate moves. |
| `prices` | below | Anthropic's prices per model. Edit them when Anthropic changes them. |

With the defaults, **$1 of Anthropic cost = 355.7 credits** (1.15 × 1.20 × 2.5 ÷ 0.97 ÷ 0.01).

Out of each $0.01 credit we sell: about $0.0028 goes to Anthropic, $0.0004 to VAT, $0.0007 to overhead and $0.0003 to
the gateway, and $0.0058 is profit.

### Anthropic's prices (USD per million tokens, read 2026-12-16)

| Model | Input | 5-min cache write | 1-hour cache write | Cache read | Output |
|---|---|---|---|---|---|
| Claude Haiku 5.5, prompt up to 100K tokens | 0.10 | 0.125 | 0.20 | 0.01 | 0.50 |
| Claude Haiku 5.5, prompt over 100K tokens | 0.50 | 0.625 | 1.00 | 0.05 | 2.50 |
| Claude Sonnet 5.5 | 2.00 | 2.50 | 4.00 | 0.10 | 10.00 |

Batch prices don't apply: replies are live. With `inference_geo` set to US-only, every price is 1.1× (we don't set it).

### The rate card that results (credits per million tokens, with the defaults)

| Model | Input | 5-min cache write | 1-hour cache write | Cache read | Output |
|---|---|---|---|---|---|
| Haiku 5.5, up to 100K | 35.6 | 44.5 | 71.1 | 3.6 | 177.8 |
| Haiku 5.5, over 100K | 177.9 | 222.3 | 355.7 | 17.8 | 889.2 |
| Sonnet 5.5 | 711.3 | 889.2 | 1,422.7 | 35.6 | 3,556.7 |

The rate card is worked out from the settings each time; it is never stored on its own. The Power page shows it so a
customer can see how charges are made.

### What that means per reply

With 20,000 tokens of knowledge, 2,000 tokens of chat and a 300-token answer:

| | First message of a chat (cache written) | Later messages (cache read) | One chat of 5 replies |
|---|---|---|---|
| Haiku 5.5 | 1.0 credit ($0.010) | 0.2 credit ($0.002) | ≈ 1.8 credits ($0.018) |
| Haiku 5.5, 90K knowledge | 4.1 credits | 0.4 credit | ≈ 5.9 credits |
| Sonnet 5.5 | 20.3 credits | 3.2 credits | ≈ 33 credits |

So a 1,000-credit pack ($10, ৳1,250) is about 500 chats on Haiku for a small business.

## Rules the engine keeps

- **Keep Haiku prompts under 100,000 tokens.** Above it the whole request costs 5×. Hades's knowledge cap is about
  350,000 characters (roughly 90,000 tokens), lower than the 480,000-character cap for other hosted AIs. The
  knowledge meter in step 3 and on the Knowledge page shows how full it is.
- **Cache the knowledge.** The system prompt already carries `cache_control`. A Hades that gets fewer than one chat
  every 5 minutes loses the cache between chats; use the 1-hour cache for those when it saves money (it costs 2× to
  write instead of 1.25×, and pays off from the third reply that reads it).
- **Charge after the reply is sent**, from the `usage` Anthropic returns. If a reply fails, nothing is charged.
- **Never go below zero by more than one reply.** A reply starts only when the balance is above zero; the last one may
  take it slightly negative, and the next top-up pays that off.
- **Credits are stored as whole milli-credits** (1 credit = 1,000) so small replies add up exactly.

## The ledger

Each `HadesLedger` row of kind `reply` keeps: the conversation, the model, the token counts by kind, `apiCostUsd`, the
credits charged, and the pricing settings' version. So a charge can always be explained later, even after prices change.

Other kinds: `trial`, `topup` (a purchase, with the amount paid and the gateway), `included` (the plan's monthly
credits), `refund`, `adjust` (the super admin, with a reason).

## What the customer sees (Home and Power & credits)

- **Credits left**, and how many replies that is at their own recent average ("≈ 2,300 replies left").
- **Burn rate**: average credits per day over the last 7 days.
- **Days left**: balance ÷ burn rate ("≈ 12 days at this rate"). This number drives the low-balance email too.
- **Usage by day**: a chart of credits, split by model. Tokens by kind are in a details view.
- **Most expensive chats**, so the owner can see what uses the credits.
- **Own key**: no balance. They see tokens by day and an estimate of what their AI provider will bill.

## Knowledge from files and websites (HD-35)

- Reading a file or website takes nothing. Writing entries takes what the AI used, at the same formula and the price of the
  way chosen; the range is shown first and its low end is held while it's written.
- Always Hades AI, so it always takes credits, whichever key the chat runs on. Too few credits: it doesn't start, gateway
  or not. Failed: nothing. Stopped: what was written. Ledger kind `knowledge`.

## Website analysis (HD-33)

An AI reading of the business's website is charged like replies: by the tokens the AI used, through `creditsFor` on the
Hades AI model, at the pricing version saved with it. Before it runs the owner sees a range (`site-estimate`), because
the token count of the pages (3–4.5 characters a token) and the length of the notes are only known afterwards. On the
owner's own key it costs no credits (shown in $, their provider bills it); on Hades's own model it is free. The credits
really taken are kept on `hades.siteAnalysis.milliCredits`.

## When credits stop Hades (as built in HD-23)

- **Only while credits can really be bought:** a gateway is chosen, in live mode, and ready. Then at zero or below, Hades
  AI gives the fallback line without asking the AI, the test chat and the website analysis say why (402
  `out_of_credits`), and an analysis doesn't start with less than the low end of its estimate.
- **Until then** replies are charged down to zero and Hades AI goes on answering for free, so switching credits on
  doesn't cut anyone off before they can pay. Moving from live back to sandbox, or to no gateway, does the same.
- **The wallet is the organization's**, one for sandbox and one for live. Replies only ever use the live one.
- **Trial credits** (the trial plan's Credits included) come once for each organization, the first time its live wallet
  is looked at. Organizations from before HD-23 get them too.
- A reply under way is finished and may take the balance below zero; the next top-up pays that off.
- Failed and refused replies take nothing. A model without a price can't be used on Hades AI.
- Bought credits keep their expiry date, but nothing takes expired credits away yet.

## What the super admin sees

Built in HD-32 (2026-12-16): admin **Hades → Plans & fees** and **Hades → Token pricing** edit the `hades-pricing`
document; **Hades → Hades AI** picks the AI. Still to come with HD-26: credits sold, provider cost, VAT and margin.


- **Hades → Pricing**: the settings above, with the rate card worked out live and a "per reply" example.
- **Hades accounts**: per account, credits sold, Anthropic cost, VAT, and margin; plus credits ± with a reason.

## Still open

- **The basic fee:** how much, and is it monthly, yearly or lifetime? The website sells lifetime plans
  (0 / 199 / 399 / 899).
- **VAT on our own sales:** the 15 % above is the VAT on what we pay Anthropic. If Thinkcrypt must also charge VAT to
  its customers, that is added at checkout, on top of the prices here. Polar and Paddle are the seller of record: they
  add and pay the buyer's sales tax themselves (HD-24).
- **Credit packs and bulk discounts:** suggested 1,000 for $10, 5,000 for $45, 20,000 for $160. Packs are sold at
  checkout with Polar or Paddle (HD-24).
- **Do credits expire?** Suggested: 12 months after purchase.
