# Site builder — Motion (animations) — plan, 2026-12-17

## The user's words (2026-12-17)

> "like our admin how we build blocks, can we have a website builder, contents will be from mint and design also
> from the website builder, structured as json, integrated with gsap in such a way that we can add animations?
> what will be the plan?"

## What already exists (don't rebuild it)

The builder itself is done (README + WORK_ORDERS, SB-01…33):

| Piece | Where | State |
|---|---|---|
| Pages = JSON trees of blocks (`Node`), validated against the block manifest | `mint-sites/src/types.ts`, backend `library/siteBuilder/validate.ts` | done (SB-02/03) |
| Editor (outline, inspector Settings/Style, drag/drop, undo, publish) | `mint-builder/src/editor/*` at builder.mintapp.shop | done (SB-05…08, SB-26) |
| Every word in **Contents**, lists as models with a public API | backend `library/siteBuilder/connect.ts`, `kit.ts` | done (SB-09, SB-29, D27/D28) |
| Look in **Site design** (theme, tokens, fonts, header/footer layouts) | `SiteDesign` + kit model `/site-design` | done (SB-07, D27) |
| One shared renderer for every site, small inline scripts only on pages that use a block | `mint-sites/src/render/interactive.ts`, `SiteDocument.tsx` | done (SB-04) |
| CSS-only entrance + hover keys | SB-22 | **open, superseded by this plan** |

So the missing part is **motion**: a typed, JSON way to animate any block, a runtime that plays it on the published
site, and an editor to set it up. Contents stay content and the design stays in Site design. Motion is design, so
it lives **in the tree** (per block) and in **Site design** (site-wide feel).

## Licence finding — read before choosing the engine

GSAP is free since April 2025, but its Standard "No Charge" licence (gsap.com/community/standard-license, effective
2025-04-30, modified 2025-05-30, © Webflow) restricts **Prohibited Uses**. That covers use "in tools that allow users to
build visual animations without code" that compete with Webflow. Section III bars them "without prior written
consent". A builder where tenants pick animations visually is that use. Using GSAP in **our own hand-written sites**
(circle-holdings-site, thinkcrypt-website…) is fine. Using it **inside mint-sites as a builder feature** needs Webflow's
written consent (contact: gsap.com/contact).

**Decision M1 (recommended, open for the user):** write the motion JSON **engine-neutral**. Ship it on
**Motion** (`motion` on npm, motion.dev, MIT licence: `animate`, `scroll`, `inView`, `stagger`, springs, sequences),
and add a **GSAP adapter** later only if Webflow gives written consent (MO-11). The JSON, editor, validator, AI and
Contents never change between engines. Only `mint-sites/src/motion/engine-*.ts` does.

## Decisions

| # | Decision | Why |
|---|---|---|
| M1 | Engine-neutral JSON. Default engine Motion (MIT); GSAP adapter only with Webflow's written consent. | Licence (above); one schema, swappable engine. |
| M2 | **Fixed, typed keys, no raw JS or CSS** (same rule as D14): presets, enums, numbers with ranges, node ids. Never a user-written tween string or callback. | No script injection; the AI can't invent properties; the backend can validate. |
| M3 | **Four per-block effects + page sequences**: `enter` (once, in view), `scroll` (tied to scroll position), `hover`, `loop`. Choreographed scenes (a hero intro, a pinned story) are **sequences** on the page, which target node ids. | Covers about 95 % of what Framer/Webflow sites do. Per-block effects stay one dropdown; sequences are the "timeline" for power users. |
| M4 | **Content is visible without JavaScript and with reduced motion.** The server renders the final state. A tiny head snippet hides `enter` targets only when JS runs, with a 3 s failsafe. `prefers-reduced-motion: reduce` and Site design → Motion *Off* skip every effect. | Accessibility, SEO, no blank page if the script fails. |
| M5 | **Transforms + opacity (+ blur, clip presets) only.** Nothing animates layout. Pins reserve their space. | No layout shift (CLS 0); smooth on cheap phones. |
| M6 | **The runtime loads only on pages with motion**, after first paint, from mint-sites' own origin (no CDN): `/_mint/motion.<hash>.js`. Budget: ≤ 20 KB gzip with Motion. | Pages without motion pay nothing (same rule as `interactive.ts`). |
| M7 | **Motion works on bound Contents.** Text splitting (words/chars/lines) happens at runtime on the rendered text, so editing a Contents record never breaks an animation. A `collection`'s items stagger like children. | D28: every word is in Contents. |
| M8 | **The site's motion feel is part of the design.** Themes carry motion tokens (level, duration scale, default ease). Site design gets a **Motion** field (Off / Subtle / Normal / Lively). Blocks inherit and can override. | Switching theme changes the feel; an owner can turn it all down in one place. |
| M9 | **The canvas is still while editing.** Animations play on demand (Play button, hover over a preset, scrub a sequence). There is also a toolbar *Preview motion* toggle. | You can't edit text that is mid-fade. |

## Data shapes

### On a block (`Node.motion`, next to `style`)

```ts
type Motion = {
  enter?:  Enter;
  scroll?: ScrollFx;
  hover?:  HoverFx;
  loop?:   LoopFx;
  off?: { base?: true; md?: true; lg?: true };   // turn this block's motion off per breakpoint
};

type Ms = number;                                  // validated range + step per key
type Ease = 'smooth' | 'snappy' | 'gentle' | 'bounce' | 'spring' | 'linear';   // each engine maps these
type Size = 's' | 'm' | 'l';                        // distance / strength, from the design's motion tokens

type Enter = {
  preset: 'fade' | 'rise' | 'fall' | 'slide-left' | 'slide-right' | 'scale' | 'blur'
        | 'clip-up' | 'clip-left' | 'flip'
        | 'count'        // stat / number blocks: count up to the bound value
        | 'draw';        // icons, dividers (SVG stroke)
  duration?: Ms;       // 100–2000, step 50
  delay?: Ms;          // 0–2000, step 50
  ease?: Ease;
  distance?: Size;
  stagger?: { each: Ms /* 0–300 */; from?: 'start' | 'end' | 'center' | 'random' };  // children / collection items
  split?: 'words' | 'chars' | 'lines';                                               // heading + text only
  trigger?: 'view' | 'load';                         // default 'view'; above the fold plays on load
};

type ScrollFx = {
  preset: 'parallax' | 'fade-through' | 'scale-through' | 'rotate' | 'reveal-mask'
        | 'progress'     // a bar that fills with page / section progress
        | 'horizontal'   // section: children scroll sideways while the section is pinned
        | 'pin';         // stays fixed for `length` while the page scrolls
  speed?: number;      // parallax: -5…5
  length?: 50 | 100 | 150 | 200 | 300;               // pin / horizontal: % of viewport height
  start?: 'top' | 'center' | 'bottom';               // when the block's top reaches this part of the screen
  scrub?: 0 | 0.5 | 1 | 2;                           // 0 = play once at start, else follow scroll with lag
};

type HoverFx = { preset: 'lift' | 'scale' | 'tilt' | 'magnetic' | 'glow' | 'shine' | 'underline'; strength?: Size };
type LoopFx  = { preset: 'float' | 'pulse' | 'spin' | 'wiggle' | 'marquee'; duration?: Ms /* 1000–30000 */ };
```

### On a page (`SitePage.draft.motion`, published with the page)

```ts
type PageMotion = { sequences: Sequence[] };

type Sequence = {
  id: string; name: string;
  trigger: { on: 'load' | 'view' | 'scroll' | 'action'; target?: string /* node id */;
             start?: 'top' | 'center' | 'bottom'; scrub?: 0 | 0.5 | 1 | 2; pin?: boolean; length?: 100 | 200 | 300 };
  steps: Step[];
};

type Step = {
  id: string; target: string;                        // node id (in the page or its layout)
  preset?: Enter['preset'];                          // either a preset…
  to?: Tween;                                        // …or typed values
  at?: Ms | { after: string /* step id */; offset?: Ms } | { with: string; offset?: Ms };
  duration?: Ms; ease?: Ease; stagger?: Enter['stagger']; split?: Enter['split'];
};

type Tween = {                                       // the whole whitelist
  x?: { n: number; unit: 'px' | '%' }; y?: { n: number; unit: 'px' | '%' };
  scale?: number /* 0–3 */; rotate?: number /* -360–360 */; opacity?: number /* 0–1 */; blur?: number /* 0–40 px */;
  color?: string /* token */; background?: string /* token */;
};
```

### Actions (D12) gain

```ts
| { type: 'play' | 'reverse' | 'restart' | 'toggle'; sequence: string }
```

A button can open a menu with a sequence, or replay the hero.

### Design (`SiteDesign` + theme tokens, D27 kit field **Motion**)

```ts
motion: { level: 'off' | 'subtle' | 'normal' | 'lively'; durationScale: 0.5–2; ease: Ease;
          distance: { s, m, l } /* px */ }
```

`subtle` halves distances and durations and turns `loop` and `hover: tilt/magnetic` off. `off` = M4's no-motion path.
Header/footer layouts carry `Node.motion` like any tree.

## Architecture

```
mint-builder (editor)            backend                             mint-sites (renderer)
Motion tab, Sequence panel  ──►  validate.ts reads manifest.motion   compileMotion(tree, page, design)
ops: update {motion}             ops.ts / MCP tools accept motion    → <script type="application/json" id="mint-motion">
postMessage 'motion' (play) ◄──► publish snapshots trees (as now)    + head guard + /_mint/motion.<hash>.js (deferred)
                                                                     engine adapter: engine-motion.ts | engine-gsap.ts
```

- **`mint-sites/src/motion/`**: `schema.ts` (keys, ranges, presets, which blocks allow `split`/`count`/`draw`/
  `horizontal`), `compile.ts` (tree → a flat plan of only the nodes with motion, defaults resolved from design tokens,
  breakpoints resolved into `matchMedia` groups), `runtime.ts` (reads the plan, finds `[data-n=id]`, calls the
  adapter), `engine.ts` (adapter interface: `enter`, `scroll`, `hover`, `loop`, `sequence`, `kill`), `engine-motion.ts`.
- `npm run manifest` adds a `motion` part (schema + preset list + one-line `aiHint` each) → synced to the backend copy.
- The edit route runs the same runtime, paused, and plays on `postMessage`.

## Limits (validator)

≤ 200 blocks with motion per page; ≤ 10 sequences, ≤ 80 steps per page; ≤ 3 `pin`/`horizontal` per page; `split` only
on heading/text with ≤ 400 characters (longer text animates as one block); step targets exist in the page or its
layout; every value in its range. Junk values are rejected with a path (`/children/3/motion/enter/delay`).

## Work orders

Every WO updates the guide (mint-docs `/site-builder` → *Motion*) and the marketing site (mint-webpage), logs in
CHANGELOG, and is committed + pushed on its own (standing rules).

| WO | Title | Repo | Size | Depends |
|---|---|---|---|---|
| MO-00 | **Engine decision** (the user): Motion now; ask Webflow for written GSAP consent or not | — | — | — |
| MO-01 | Schema: `Node.motion`, `PageMotion`, Action `play…`, manifest `motion` part, backend validator + limits, unit tests (junk values, limits). Replaces SB-22. | mint-sites + backend | M | MO-00 |
| MO-02 | Runtime v1: `compileMotion`, head guard + failsafe, reduced motion, per-breakpoint off, Motion adapter, **enter / hover / loop**, collection stagger, fixture page showing every preset, size budget test | mint-sites | L | MO-01 |
| MO-03 | Scroll effects: parallax, fade/scale-through, rotate, reveal-mask, progress, **pin**, **horizontal**; refresh after images/fonts load; CLS check | mint-sites | L | MO-02 |
| MO-04 | Text + numbers: split words/chars/lines (accessible: `aria-label` keeps the whole text), `count` on stat blocks with bound values, `draw` on icons/dividers | mint-sites | M | MO-02 |
| MO-05 | Editor **Motion tab** (beside Settings / Style): preset gallery with tiny looping previews, timing, ease curves, stagger, trigger, per-breakpoint off, Play; canvas `motion` messages; *Preview motion* toolbar toggle; doc links on each group | mint-builder + mint-sites | L | MO-02 |
| MO-06 | **Sequences** runtime + data: page `motion.sequences`, load/view/scroll/action triggers, pin + scrub, Action `play/reverse/restart/toggle` in the button's action picker | mint-sites + backend + mint-builder | M | MO-03 |
| MO-07 | **Timeline editor**: bottom drawer with one row per target, drag bars to move/resize, scrub head, add a step by picking a block on the canvas, play/loop | mint-builder | L | MO-06 |
| MO-08 | Site-wide motion: theme motion tokens for all themes, Site design **Motion** field (kit model + builder Design tab + tenant panel), header/footer motion | mint-sites + backend + mint-builder + mint-tenant | M | MO-02 |
| MO-09 | **Motion recipes**: one click sets motion on a whole section (Hero intro, Cards cascade, Parallax banner, Pinned story, Count-up stats, Logo marquee, Text reveal); existing presets and theme demos get tasteful motion; feeds SB-23 | mint-sites + backend | M | MO-03, MO-04, MO-06 |
| MO-10 | AI + MCP: `site_builder_guide` motion section, `edit_nodes`/`update` accept `motion`, `apply_motion_recipe`, `set_page_sequences`; manifest catalogue ≤ 1 line per preset (D21 token budget test) | backend | M | MO-01, MO-09 |
| MO-11 | GSAP adapter (`engine-gsap.ts`, ScrollTrigger + SplitText), env `MOTION_ENGINE=gsap`, same fixture passes on both engines. **Only after written consent from Webflow.** | mint-sites | M | MO-00 consent, MO-06 |
| MO-12 | Final pass: guide *Motion* page with recordings, marketing site section, Lighthouse/CLS on 3 demo sites | mint-docs + mint-webpage | S | all |

Suggested order: MO-01 → MO-02 → MO-05 (the first visible win: pick an animation in the editor, see it live) →
MO-03/MO-04 → MO-08 → MO-06/MO-07 → MO-09 → MO-10 → MO-12. Pages and SitePage rev/publish need no new collection.
Motion is in the trees and the design, so draft/publish/rollback and releases cover it for free.

## Done when (whole plan)

A tenant can pick *Rise, stagger 80 ms* on a card list bound to a Contents list, add a parallax banner and a pinned
three-step story from the timeline. They publish and see the same thing on `<slug>.sites.mintapp.shop`. With reduced
motion, or Motion *Off*, every word is visible and still. Pages without motion load no motion script. The AI over MCP
can apply a recipe in one call.

## Open questions for the user

1. **MO-00**: Motion (MIT) now, and should we write to Webflow for GSAP consent? (Recommended: yes to both. The schema
   doesn't change either way.)
2. Should the tenant panel (mint-tenant) also show motion on its page previews, or only the builder?
