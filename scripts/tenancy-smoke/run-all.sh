#!/bin/sh
# Every tenancy smoke script, in order, against the scratch server on :5001
# (see README.md). org-2.mjs is left out: it needs invitation tokens read from
# the server's dev mail log — run it by hand after org-1.mjs.
# payments.mjs needs the backend started with STRIPE_API_BASE=http://127.0.0.1:12111
# (its stand-in Stripe; ignored in production). courier-connections.mjs needs it started with
# COURIER_STUB_URL=http://127.0.0.1:4599 (the courier stub, which the script starts itself);
# courier-areas-sync.mjs and courier-returns-payouts.mjs also COURIER_SYNC_MS=3000 COURIER_QUIET_MS=1500
# COURIER_PAYOUT_MS=1000. search-index.mjs needs SEARCH_TICK_MS=1000 SEARCH_SWEEP_MS=3000 SEARCH_DRIFT_MS=6000
# and a local SMOKE_MONGO (it skips without one); search-engine.mjs also SMOKE_BACKEND (skips without).
# marketing.mjs needs sms-stub.mjs running and SMS_STUB_URL=http://127.0.0.1:4587 SMS_TICK_MS=1000 SMS_PACE_MS=20 SMS_UNDO_MS=1500
# SMS_LOST_MS=4000 MARKETING_SYNC_MS=3000 SHORT_LINK_BASE=mintapp.site/l and SECRET_ENCRYPTION_KEY.
# marketing-twilio.mjs and marketing-own-gateway.mjs need stand-ins of their own (README.md): run them by hand.
cd "$(dirname "$0")" || exit 1
fail=0
for f in admin tenant-auth org-1 projects models media mcp public public-filters api-builder api-logs project-keys cms-single cms-components cms-blocks cms-drafts website website-mcp secrets yes-no empty-search formula-links analytics oversight platform-mcp access project-invites comments navsearch docx automations activity templates templates-preview templates-manage templates-mcp templates-apply webhooks collections migration countries widgets widgets-cart widgets-setup customer-reset customer-roles customer-api mail mail-designs automation-pdfs automation-email-resend automations-mcp payments site-builder site-builder-data site-builder-starter site-builder-connect commerce-settings commerce-install commerce-stock commerce-orders commerce-lists commerce-categories courier-model courier-connections courier-steadfast courier-deliveries courier-webhooks courier-pathao courier-pathao-flow courier-redx courier-areas-sync courier-bulk courier-customers-mcp courier-manual-risk courier-buyer-check courier-panel-checks courier-order-check courier-buyer-lookup courier-checks-only courier-returns-payouts search-index search-engine search-api search-rules search-recover search-events search-rollup search-insights search-merch search-learn search-mcp search-meaning marketing; do
	printf '%-12s ' "$f"
	out=$(node "$f.mjs" 2>&1)
	last=$(printf '%s\n' "$out" | tail -1)
	echo "$last"
	printf '%s\n' "$out" | grep -q '^FAIL' && { printf '%s\n' "$out" | grep '^FAIL'; fail=1; }
done
exit $fail
