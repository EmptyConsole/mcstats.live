# mcstats design

How the site looks and why, with the exact values, so a new page or feature matches the rest.
The source of truth is the `:root` block and the "shape" section of [public/style.css](public/style.css);
if this file and the stylesheet disagree, the stylesheet wins and this file needs updating.

## The idea

A quiet, dense stats dashboard that sits comfortably beside Minecraft pixel art (player heads, item
icons, the grass-block logo) without dressing up as the game.

- **Pixel where it counts, plain everywhere else.** Numbers and titles use a pixel typeface. Body
  text, labels, tables and controls use an ordinary sans-serif.
- **Everything is built on a 2px unit.** Corners are cut by one 2px square, the way pixel art rounds
  a rectangle. Shadows are the same shape again in one flat colour, offset down and right at 45°,
  like the shadow under text in the game. Nothing has a curved radius, a blur or a gradient.
- **Soft greys, not black and white.** Light mode is grey-on-grey ("day"), dark mode is near-black
  slate ("deepslate"). Neither uses pure white or pure black for a surface.
- **One accent, and it means everyone together.** Grass green by default; a server can wear blue or a
  colour of its own instead (see "Accent and tab style"). Any other strong colour on a page belongs to a
  team, or to a state (good, warning, critical).
- **Tight.** Panels are 14px apart, padding is small, and rows are close. Favour more data on screen
  over breathing room, on small windows and phones too. But leave space where the eye needs it: never so
  cluttered that it overwhelms.

## The name

The service is **mcstats.live** wherever its name stands alone: page titles, link previews, the email sender and
subjects, error messages, the Discord bot's labels, and phrases like "sign in to mcstats.live" or "on mcstats.live".
**mcstats** is the short form where it describes something: "your mcstats account", "the mcstats mod", "an mcstats
server". The wordmark in the top bar and the footers stays "mcstats", and so do commands, file names and anything
hidden (cookies, storage keys, identifiers). Long documents (Terms, Privacy) say "mcstats.live" once at the top and
"mcstats" after that.

## Colour tokens

Always use the variable, never the hex. Every page is dark (`data-theme="dark"` on `<html>`) until someone picks light
with the theme switch; the media query is only a fallback. The dark values are declared twice in the stylesheet (the
media query and `:root[data-theme="dark"]`): change both.

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| `--page` | `#e3e5e8` | `#111315` | Page background |
| `--surface` | `#f2f3f5` | `#1a1d21` | Panels, tooltips, popovers |
| `--surface-2` | `#e7e9ec` | `#121417` | Controls set into a panel: inputs, segmented controls, icon buttons |
| `--raise` | `#fbfbfc` | `#272b30` | Things that sit above a panel: badges, the pressed segment, plain buttons |
| `--bar` | `#f2f3f5` | `#0c0e10` | Top bar |
| `--stage` | `#dcdfe3` | `#0e1012` | Backdrop behind a 3D model, the Liveview world, or a game screen shown on a page |
| `--ink` | `#262a30` | `#eceef0` | Main text |
| `--ink-2` | `#50565e` | `#b6bcc4` | Secondary text, labels |
| `--muted` | `#757c86` | `#878e97` | Notes, units, sub-labels |
| `--edge` | `#ced2d7` | `#2e333a` | Panel frames, input borders, the top bar's bottom line |
| `--grid` | `#dfe2e5` | `#24282d` | Chart gridlines, table row lines |
| `--axis` | `#bdc2c8` | `#4a5159` | Chart axes, scrollbar thumb |
| `--pit` | `#aab0b8` | `#3b4149` | The flat drop shadow under panels and badges |
| `--pit-float` | `rgba(20,24,30,.24)` | `rgba(0,0,0,.55)` | The shadow under floating layers |
| `--hover` | `rgba(26,29,33,.06)` | `rgba(255,255,255,.06)` | Hover wash on rows and tabs |
| `--accent-green` | `#3d8a26` | `#62b443` | The green accent (the default, and the site's own pages) |
| `--accent-blue` | `#2f7de0` | `#4a90e8` | The blue accent |
| `--series-1` | the accent in use | | Primary buttons, focus rings, links, "everyone" in charts, the line under whatever's picked. Never use `--accent-green` or `--accent-blue` directly |
| `--accent-ink` | `#ffffff` | green `#0e1d08`, blue `#ffffff` | Text on the accent (white can't be read on the night's green) |
| `--series-2` | `#ea6a33` | `#e0703a` | Second chart series, the chat-time cursor |
| `--series-3` | `#dd9a00` | `#d9a02a` | Third chart series |
| `--good` | `#1fa64a` | `#3fbf5a` | Server up, positive state |
| `--warning` | `#f2ad1c` | `#f0b429` | Warnings, advancement markers, Liveview's controls being on |
| `--admin-only` | `#9c6d00` | `#ebbd3e` | What only a server's admins see: the "Only admins see this" tag (`.adm-only-tag`, on a 13% wash of itself) and an admin-only section's title on Admin → Layout & UI. A gold that reads as text. Never a chart colour |
| `--afk` | `#a06b00` | `#dcab45` | A player away from their keyboard: the word "AFK" wherever "online" would be green (chips, leaderboard, find box, player card), its badge and tags. A calm amber, the usual colour for "idle", darker than `--warning` so it reads as text. Never a chart colour |
| `--afk-quiet` | 82% `--afk` on `--raise` | 65% `--afk` on `--raise` | "AFK" on an Online now chip, where several can sit in a row: the same amber, closer to the chip behind it |
| `--critical` | `#dc4343` | `#e5534b` | Errors, deaths, destructive actions, unread badge |
| `--lv0` | `#e5e7ea` | `#14171a` | Heatmap: near zero |
| `--lv-green-1`…`4` | `#c9e6b9` `#93cf74` `#5aa83c` `#2f7a1c` | `#1d4519` `#2f7524` `#4fa537` `#8fdb6a` | Heatmap steps in green |
| `--lv-blue-1`…`4` | `#bcd6f7` `#7fb1ef` `#3f86e3` `#1f5fb5` | `#173d6e` `#2565b5` `#4f96e8` `#a4cbf7` | Heatmap steps in blue |
| `--lv1`…`--lv4` | the accent's steps | | What heatmaps use (with `--lv0`). Never use the green or blue steps directly |
| `--picked` | `--raise` with 20% `--ink` | same | Background of whatever's picked (current tab, pressed segment, chosen option) |
| `--picked-line` | `inset 0 -2px 0 var(--series-1)` | same | The 2px line in the accent under it |
| `--team-red` | `#d93a33` | `#f27a72` | Fallback team colours; real ones come from Admin → Teams |
| `--team-blue` | `#2a6fe3` | `#6ea8f5` | (each team has a light and a dark colour) |

### Accent and tab style

Each server picks these on Admin → Layout & UI; the Worker puts the choice on `<html>` before the page is drawn
([src/pages/look.js](src/pages/look.js)), and the stylesheet's "accent" block turns it into `--series-1` and `--lv1`…`--lv4`.

| On `<html>` | Values | What it does |
| --- | --- | --- |
| `data-accent` | absent or `green` (default), `blue`, `custom` | Which accent `--series-1` and the heatmap steps are. `custom` reads the colour from `--accent-custom` (set inline, with `--accent-ink` worked out so text on it can be read); it is used as given by day, mixed 16% towards white by night, and its heatmap steps are mixed from it (30%, 55%, 78%, 100% over `--lv0`) |
| `data-tabs` | absent or `line` (default), `frame` | How the current tab and a pressed segment are marked. `line`: `--picked` with the frame and `--picked-line`. `frame`: no colour; the top tabs are set in (`--surface-2` with the frame), segments raised (`--raise`) |

The site's own pages (`/`, `/join`, `/new`) carry neither, so they are green with the line. Write new components
against `--series-1`, `--lv*`, `--picked` and `--picked-line` and they follow whatever a server chose. A chosen
option that isn't a tab (a swatch, Private/Public) is always `--picked` with the line, in either tab style.

Layering, from back to front: `--page` → `--surface` (panel) → `--surface-2` (set in) or `--raise`
(set above). A chart sits directly on `--surface`.

## Type

Fonts load from Google Fonts in every page's `<head>` ([public/index.html](public/index.html), for one).

| Token | Face | Use at exactly | For |
| --- | --- | --- | --- |
| `--font` | Archivo (400–800), then system-ui | any size | All text and controls |
| `--px-20` | Jersey 10 | 20px | Small numbers, the wordmark on phones |
| `--px-30` | Jersey 15 | 30px | Wordmark, page titles, smaller headline numbers |
| `--px-40` | Jersey 20 | 40px | Headline numbers, a player's name |
| `--px-50` | Jersey 25 | 50px | The biggest scoreboard numbers |

Each Jersey face is drawn for one size, so always pair them as above (`font: 400 40px/1.1 var(--px-40)`).
Weight is always 400 for pixel type. Never set body text, labels or buttons in a pixel face.

Sans-serif sizes: body 15px/1.45; tabs 14px semibold; panel titles 15px bold; controls, badges and
most secondary text 13px; notes and table headings 12–12.5px; small tags 11–11.5px. Numbers in tables
and tooltips use `font-variant-numeric: tabular-nums`.

Animated numbers sit in a 1.2em line box (`.odo`, `.odo-static`) so a number that animates and one
that doesn't share a baseline.

## Shape: the 2px system

No `border-radius` anywhere (`--r` and `--r-float` are `0px`). The one exception is the round marker
that rides a chart's line.

All of these are built from box-shadows, declared on every element so they pick up local colours:

```css
--pc: var(--edge);   /* the colour the cut-corner shape is drawn in */
--pixel: -2px 0 0 var(--pc), 2px 0 0 var(--pc), 0 -2px 0 var(--pc), 0 2px 0 var(--pc);
--frame: var(--pixel);
--drop: 0 2px 0 var(--pit), 4px 2px 0 var(--pit), 2px 0 0 var(--pit), 2px 4px 0 var(--pit);
--drop-sm: var(--drop);
--lift: 2px 4px 0 var(--pit-float), 6px 4px 0 var(--pit-float), 4px 2px 0 var(--pit-float), 4px 6px 0 var(--pit-float);
```

`--pixel` grows an element by 2px on each side and leaves the four corner squares empty. What it
looks like depends on `--pc`:

| Kind of thing | Recipe | Result |
| --- | --- | --- |
| Panel (`.card`, `.now`, `.tiles`) | `background: var(--surface); box-shadow: var(--frame), var(--drop);` | Edge-coloured cut-corner frame, shadow one 2px step down-right |
| Badge (`.chip`), primary button | `--pc: <own background>; box-shadow: var(--pixel), var(--drop-sm);` | Cut corners in its own colour (one layer, no outline), shadow one step |
| Control (segmented, icon button, status pill, theme switch) | `--pc: var(--surface-2); background: var(--surface-2); box-shadow: var(--pixel);` | Cut corners, no outline, no shadow |
| Pressed segment / current tab | `--pc: var(--raise)` or `box-shadow: var(--frame)` | A raised or framed block inside the control |
| Floating layer (tooltip, popover, menu, toast) | `box-shadow: var(--frame), var(--lift);` | Frame plus a shadow two steps away |
| Text input, dropdown | `border: 1px solid var(--edge); background: var(--surface-2); color: var(--ink);` | Plain square box with a hairline. Placeholder `--muted`. A dropdown's caret is the 10×6 pixel arrow in `--muted` |
| Checkbox, radio, colour well | inventory slot | Set in (dark top-left, light bottom-right). A ticked box is `--good` with the white pixel check. A chosen radio holds a 6px `--series-1` square. A colour well is the same slot, 28×28, filled with the colour |
| Tags, swatches, status dots | no shadow | Plain squares |

Because the shape extends 2px past the box, anything with cut corners needs at least 6px between it
and its neighbour to show a clear 2px gap; with a shadow, allow more (badges are 16px apart).

Elements with a transparent background (`.cg-toggle`, `.tile-select`) must not get `--pixel`: it
would draw a stray box.

Pixel art (heads, icons, logo) always has `image-rendering: pixelated` and is shown at a whole
multiple of its size (24px heads in badges, 14px in tooltips).

The logo (`.logo`, the favicons, `apple-touch-icon.png`, `og.png`, `brand/mcstats-logo.png`) is always square, never with rounded
corners, like everything else.

## Spacing and layout

- Content column: `max-width: var(--page-w)` (1152px), centred, `padding: 14px 16px 32px`. Wide mode (`data-wide` on `<html>`) makes `--page-w` the whole screen, and the top bar, the page and the foot move out to it together over 0.38s (at once with reduced motion).
- Top bar: `min-height: 48px`, `padding: 7px` vertical, `--bar` background, 1px `--edge` line under it.
- Between panels: **14px** (`.card { margin: 14px 0 }`, `.grid2 { gap: 14px }`).
- Panel padding: `14px 16px 16px`; panel header to content: 10px.
- Cells joined inside one panel (the four number tiles) are separated by 1px `--edge` lines made
  with `gap: 1px` on an `--edge` background, not by borders.
- Common gaps: tabs 6px; range controls 6px; segments inside a segmented control 2px; badges 16px;
  form fields 8px; a note after a form or table 12px.
- Breakpoints in use: 1100px (top bar tightens), 860px (top bar goes to two rows), 800px (tiles go 2-up, numbers drop a size, page
  sections stack full width, the admin menu becomes a scrolling strip and the player editor shows
  either the list or the player), 600–640px (top bar wraps to two rows, grids go single column),
  520px (layout-editor blocks stack), 420px (smallest paddings).

## Components

| Component | Class | Exact values |
| --- | --- | --- |
| Wordmark | `.brand` | "mcstats", `400 30px/1 var(--px-30)`, 24px logo, 10px gap; 20px face on phones |
| Tab | `.tabs a` | 14px/600, `padding: 5px 12px`, `--ink-2`; current: `--ink`, marked by the server's tab style (line: `--picked`, frame, `--picked-line`; frame: `--surface-2` with frame) |
| Number tile | `.tile` | `padding: 10px 16px 11px`; label 13px/500 `--ink-2`; value `400 40px/1.1 var(--px-40)`; sub 12.5px `--muted` |
| Panel | `.card` | see Shape; title `h2` 15px/700; `.card-sub` 13px `--muted` |
| Player badge | `.chip` | `padding: 2px 11px 2px 2px`, 8px gap, 24px head, 13px/550, `--raise`; hover mixes in 18% `--ink` |
| Segmented control | `.seg` | `padding: 2px; gap: 2px`; buttons 26px tall, `padding: 0 10px`, 13px; pressed is 600 and marked by the tab style (line: `--picked` with `--picked-line`; frame: `--raise`) |
| Icon button | `.icon-btn` | 30×30px, `--surface-2`; hover `--grid`; disabled 35% opacity |
| Cursors | | a hand on whatever can be clicked or ticked (its label too), the arrow on a button or tick box that's off just now, `not-allowed` on a field or menu that's off, the arrow where only a tooltip comes (never `help`, the question mark), `grab` on what's dragged, the arrow over a chart's labels |
| Button | `.btn` | 13px/600, `padding: 6px 14px`, `--raise` with frame; hover `--surface-2` |
| Primary button | `.btn-primary` | `--series-1` background, `--accent-ink` text, cut corners + drop; hover `brightness(1.08)` |
| Admin field | `.srv-fields` > `.site-field` | Admin → Server: fields stacked 14px apart in a 640px column; label 13px/600 `--ink-2`, hint 12.5px `--muted`, error 13.5px `--critical`; text boxes 14px, `padding: 6px 9px`, up to 340px wide |
| Admin menu | `.adm-rail` | 196px column, sticky under the top bar; section links 14px/600, `padding: 6px 10px`; current one `--picked` with a 3px `--series-1` bar on the left (frame tab style: a frame, no bar). Unsaved count `.adm-rail-n` on `--warning`. Under 800px the links sit in one scrolling row and the current one uses the tab's underline |
| Admin save bar | `#adm-bar` > `.adm-bar` | one bar for every section, sticky 12px off the bottom, only while something is unsaved; 10px `--warning` square, the count, a "What changes" list, Reset and Save (`.btn-primary`) |
| Player row | `.adm-prow` | Admin → Players list: 24px head, name 13.5px/600, the other name 12px `--muted`; current row `--picked` with the 3px accent bar. A 7px `--warning` square marks a player with unsaved edits |
| Layout block | `.lay-block` | Admin → Layout & UI: the page drawn small on `--stage`. Each block is a panel (frame + drop) spanning 2, 3, 4 or 6 of 6 columns; grip is the same six 2px dots as a server-list row; a 44px pixel drawing of the section; width control is a `.seg`. A hidden section sits in the tray as a `.lay-chip`. Drop target is a 4px `--series-1` bar |
| About header | `.about-card` | top of Activity once the server has an icon or a description: 64px pixel icon, name `400 40px/1.05 var(--px-40)`, description 15px `--ink-2`. Under 600px it's a strip: a 72px icon with the words beside it, never under it, the name at 30px and the short description (`.about-short`) at 13px |
| Colour swatch | `.srv-swatch` | a raised button (`--raise`, frame), `padding: 6px 12px 6px 8px`, 16px colour square, 13px/600; chosen: `--picked` with `--picked-line` |
| Quiet button | `.btn-quiet` | transparent, `--muted`, `padding: 4px 10px`; hover `--surface-2` |
| Text input | `input`, `textarea`, `.adm-input` | every text, email, password, search, url, number and date field, and every textarea: 1px `--edge` border, `--surface-2`, `--ink`, no radius. `.adm-input` is 13px with `padding: 4px 8px`. Placeholder `--muted`. Autofill is painted `--surface-2` too. The search field in the search popover stays borderless |
| Dropdown | `select:not(.tile-select)` | the same box as a text input; caret is a 10×6px pixel arrow in `--muted`, 9px from the right, `padding-right: 28px`. Options use `--surface` and `--ink`. `.tile-select` (a dropdown inside a sentence, including the season picker) stays transparent. A long list (time zones) gets `data-search`: a search box at the top of the list (`.mc-select-search`, sticky, a hairline under it) that narrows it as you type. An option with `data-color` has an 8px square of it before its label, and one with `data-count` that number after it in `--muted`, on the button too. An option with `data-hint` has a line under its label saying what it does (12.5px, `--ink-2`), as a Discord channel's settings do. |
| Language menu | `.lang-pick` | a dropdown with a 12px pixel globe before what's picked, each language named in its own words in the list. In a server's footer it's a `.tile-select` beside the time zone menu, showing the language's name. In the landing page's top bar it's a 28px block like the light/dark switch beside it (`--surface-2`, 12.5px/600 `--ink-2`), showing the short name (EN, DE) so the bar keeps its shape; under 600px it's a 28px square with the globe alone. The switch and the menu are one group (`.top-prefs`) that wraps as one |
| Checkbox | `input[type=checkbox]` | 16×16, set in like an inventory slot (cut corners, dark top-left and light bottom-right); ticked: `--good` with the white pixel check (`--pixel-check-white`) and a drop. The /new checklist is the same box at 20×20 |
| Radio | `input[type=radio]` | 16×16 set-in square; chosen: a 6px `--series-1` square in the middle. `.wiz-vis-radio` is hidden; its card is the control |
| Colour well | `input[type=color]` | 28×28 inventory slot, `--surface-2`, the chosen colour filling the inside with square corners |
| Tooltip | `.tooltip` | `--surface`, frame + lift, `padding: 8px 10px`, 13px, max 260px wide |
| Popover | `.range-pop` | 270px, `padding: 14px`, 10px gap, frame + lift |
| Toast | `.toast` | `--ink` background (errors `--critical`), cut corners + lift, bottom centre |
| Table | `.adm-table`, `.an-table` | headings 12–12.5px/600; rows divided by 1px `--grid`; no zebra stripes |
| Leaderboard bar | `.bar` | 5px tall, `--series-1` (or the team's colour), 4px under its row's text, never narrower than 2px |
| Leaderboard loading | `.lb-loading` | only when a range takes over 0.3s: the old rows at 30%, over them a `--surface` panel (260px, `padding: 12px 14px`, cut corners in `--edge`) with 12.5px `--ink-2` text and a 6px `--surface-2` track filled in `--series-1` as far as the range has really loaded (no bar when it comes in one piece) |
| Sign-in popover | `.acct-pop` | 300px, `padding: 14px`, 10px gap, `--surface`, frame + lift; under the top bar's Sign in button |
| Site card | `.site-card` | a `.card`, max 640px, `padding: 20px 22px 22px`; title `400 30px/1.1 var(--px-30)`; fields 14px apart, labels 13px/600 `--ink-2`, hints 12.5px `--muted` |
| Step list | `.wiz-steps` | 220px column beside the step; number square 22×22 with cut corners, `--surface-2`; current `--picked` with the green line under it; done `--good` with the pixel check (`--pixel-check`, a 9×7 two-pixel-thick tick); current row `--surface-2` with frame. Under 800px a row of squares above the step |
| Quiet scenery | `.site-quiet` | `/new` and `/account` (signing in, making an account, its settings): `.quiet-sky`, the sky's colour alone (blue by day, night blue into purple by night, 60–70%) fading out over the top 440px, and the landing page's footer world as a still picture at 50%. Nothing moves, so it never competes with the steps or the forms. `/mod` and `/security` (`.site-front`), which are read rather than filled in, have the same, under the landing page's whole top bar |
| Ready dialog | `.ready-dialog` | the first time setup is finished: 440px, frame + lift, a light backdrop (black at 35%); title `400 30px/1.1 var(--px-30)` with a 30px X; two `.ready-row`s (`--raise`, frame, 14px padding, a 24px pixel picture in `--series-1`, 15px/700 title over a 13px `--ink-2` line, a pixel chevron); a quiet Not now. A click outside closes it |
| Checklist box | `.wiz-check-head input` | the checkbox above, at 20×20; a ticked row takes a 10% `--good` wash |
| Visibility choice | `.wiz-vis` | two raised options (Private, Public) side by side, one column under 520px; the picked one `--picked` with the green line under it |
| Edition choice | `.wiz-vis.mod-edition` | the same options for Fabric, Paper and Forge (public/js/shared/ui.js `editionChoice`), on /mod, /new and Admin → Mod and commands; nothing picked until the owner picks (or the server's mod said), and the steps for the picked one appear under it |
| Top bar | `.top` | left is the server: `.top-id` (name, then its status as a plain 8px square and 13px `--ink-2` text, no box), a 1px `--edge` rule, the tabs. Right is the visitor's own: search, Save, account, theme, each a 28px control set in (`--surface-2`, cut corners). A long name is cut short with its whole name as the tooltip; where the tabs wouldn't all fit, Find a player becomes its icon (`.top.tight`), then Save does and the theme switch halves (`.tighter`); tabs that still don't fit scroll sideways with Admin kept at the end. On a network (`.top.net`) the server menu (`.bk-top`) takes the status's place: a 28px set-in dropdown, its 8px square the status (or the picked server's colour), its words 13px/600 and the count after them. With one server picked (`.net-one`) its words are in that server's colour, and `.net-tint` gives the bar that colour's hue at about `--bar`'s own brightness (oklch: lightness 0.195 and chroma up to 0.045 in dark, 0.945 and 0.03 in light), with no line under it. Tabs: Activity, Combat, Chat log, then Liveview and Admin for those allowed. 861–1100px: the status is its square alone. Under 860px: two rows (server and controls, then the tabs). Under 600px the name takes what the controls leave, the status is its square, and the tabs scroll sideways |
| Cracked/premium tag | `.auth-tag` | beside the status in the top bar: a plain 22px tag (no shadow), 12.5px/600 `--ink-2` on `--surface-2` tinted 14% with the state (`--warning` cracked, `--good` premium), and a 9×12px pixel padlock (6×8 at 1.5×) in a darker shade of it, which lights up in the state's own colour, with a stronger tint, on hover; an ordinary arrow cursor: shut for premium, its shackle sprung open for cracked. 861–1100px and under 600px: the lock alone. Hover, keyboard focus or a tap opens its card under it (a tooltip: frame + lift, 280px); under 600px the card spans the screen under the bar. The landing page's partner banners can wear it at 26px in the banner's own white-on-dark (off unless an operator switches it on) |
| Wide mode button | `.wide-btn` | a 28px set-in control at the far end of a server's top bar, in the margin, so it stays put when the rest moves out to it; from 1240px only. On: filled `--series-1` with its icon in `--accent-ink` |
| Save button | `.save-btn` | a set-in 28px control with a 10×12 pixel bookmark and "Save"; saved: the bookmark filled in `--series-1`, icon only (as it is under 900px) |
| Account square | `.acct-me` | signed in: a 28×28 set-in square with their picture: a Minecraft head at 24px (pixelated), a Google or uploaded picture filling the square, or else the first letter of their email in `400 20px var(--px-20)`; the whole address is its tooltip and is in its menu. Signed out it's a plain `.btn` "Sign in" |
| Google button | `.g-btn` | a plain `.btn` (`--raise`, frame), 14px/600, `padding: 8px 16px`, Google's own four-colour 18px G (the one place its colours appear) 10px before "Continue with Google"; full width above the sign-in form, with "or with your email" between two 1px `--grid` rules under it (`.auth-or`) |
| Picture choice | `.pic-opt` | `/account`: raised tiles 92px wide (`--raise`, frame), a 48px set-in slot (heads at 40px, pixelated; photos fill it), name 13px/600, sub 11.5px `--muted`; chosen: `--picked` with `--picked-line`, like a colour swatch. The page title has the picture at 64px in the same slot |
| Sign-in way | `.acct-way` | `/account` → Ways to sign in: a set-in row (`--surface-2`, cut corners), 18px icon (the G, or a 2px pixel key in `--ink-2`), name 14px/700 over a 12.5px `--muted` line, its button on the right |
| Connect note | `.chat-howto` | above the chat box when a member has no player: `--surface-2` strip with a 1px `--edge` line on top, like the Connect question; title 13px/700 `--ink` with a quiet Hide; numbered steps 13px `--ink-2`; the command in a mono 12.5px chip on `--surface-2` |
| Location rows | `.live-rows` > `.live-head`, `.live-row` | Admin → Liveview: a table whose columns every row shares (subgrid), one 34px line each, 1px `--grid` between, a 12px `--muted` heading. Grip (six 2px dots, drags by mouse or finger, arrow keys) · name 14px/700 with a Default tag · X, Y and Z, right-aligned · dimension, only when they differ · status square · caching in a word or two (`--series-1` while it's under way) · blocks as `250 / 1000`, lined up at the slash · MB · Edit and a 26px ×. Numbers are tabular. Edit opens the form under the row, with the caching buttons in it (`.live-edit`, `--surface-2`). Drop target is a 4px `--series-1` bar. When the card is under 740px the heading goes, and the coordinates and status are lines under the name |
| Server list row | `.my-row` | `/servers`: set into the panel (`--surface-2`, cut corners), 8px apart; grip (six 2px dots) · name 15px/700 with role tag and address · status square (`--good` up, `--critical` down) and 16px heads · quiet Remove that turns solid `--critical` for its second click. Under 560px who's on drops under the name |
| Server tabs (networks) | `.srv-tabs` | On the Chat log, between Players online and the log: each server, then All servers at the far right, as 8px square, name and how many are on (`--muted`). Each is tinted with its server's colour (`--bk`, 22% into `--surface-2`; the accent for All servers), 34% under the pointer; the one picked is framed, 42% into `--surface`, with a 2px line of the colour under it. A card's own server switch (`.seg-bk`, on Combat) is tinted the same way. Too many for the width scroll sideways, the picked one kept in view |
| Server tag (networks) | `.bk-tag` | Which server of a network something happened on: its name, 11px/600, in that server's colour beside a 7px square (2px radius) of it. The words use `--bk-ink`: the colour with its lightness held to at most 0.53 by day and at least 0.7 by night (OKLCH), so any colour an admin picks can be read (`--bk`, set on Admin → Network, from 16 colours by hue, or any with Custom…). On chat lines, death log rows, online chips and a player's time-per-server bars. Not shown on a single server, or when the top bar's server menu already shows only one. Online now as heads has a row for each server instead (`.head-row`): the tag at 12.5px in a column of up to 130px, its heads after it |
| Server colour menu | `.color-menu` | Admin → Network: a server's 28px colour square opens it. 24px squares, 8 to a row, 6px apart, the picked one ringed 2px in `--ink`; under them a full-width Custom… button, for the browser's own picker |
| Gear menu (networks) | `.p-gear-from` | In the top left corner of a player's 3D model, 8px in: a select with the server's 7px colour square and name, 12px/600, on `--surface`. It lists every server of the network, whether or not it has sent the player's gear |
| Waiting strip | `.wiz-wait` | `--surface-2`, 14.5px/600, a 10px square that blinks in two steps (`--warning`); green (`--good` mixed 16% into `--surface`) once it's done |

Focus is always `outline: 2px solid var(--series-1)` (offset 1–2px, or -1px on inputs).

In-game tooltips are the deliberate exception to the palette: item tooltips are drawn as the game draws them,
in its own bitmap font out of the client jar, with its box (background `#100010` at 94%, a border shading from
`#5000ff` to `#28007f` at 31%), at 2 CSS pixels to the game's (public/js/shared/mcfont.js); until the font is in, or if it
can't be had, they're text in `.tip-item` (dark purple `#150a1f` with a `#2f0a6b` inner line). An enchanted item
in a slot has the game's glint over it (`.item-glint`), and leather is drawn in its dye. Advancement tooltips (`.adv-tip`, blue `#036a96` title,
gold `#a8782a` when earned, green `#55ff55` description) copy the game's own colours in both themes.

**Need something custom?** (`.reach`, app.js `paintReach`) is the last card on every page and Admin section: a question that fits the page, what we can
do, and the home page's contact chips. One card moves between pages. On the Chat log, which fills the window, it's one 13px line that's never
cut off: no question, the chips as icons, and an x. Only the server's admins see it there, and closed it's back the next day, then a week after each
later close. A new page or Admin section adds its question to `REACH` or `REACH_ADMIN`.

## Charts

- Drawn as SVG directly on the panel surface; gridlines `--grid`, axes and tick labels `--axis` / `--muted`.
- One series is the accent (`--series-1`). Several series are team colours first, then `--series-2`, `--series-3`.
- Heatmaps use `--lv0`…`--lv4` only.
- AFK time is never a colour of its own in a chart: it is the same colour paler. A bar's AFK part is its top, at 46%
  (`.dbar.afk`, in the bar's own or its team's colour); a leaderboard bar's is its far end, under a veil of the panel
  (`.bar-afk`); on a player's Online strip it is the strip's background over the session (`.strip-afk`). A chart that
  splits bars this way has a two-square key above it (`.legend-afk`: Active, AFK), grey when the bars are in team
  colours. In a tooltip's list of players the AFK ones come last under a dashed line and a small `--afk` "AFK"
  caption, their names and heads greyed.
- Hide AFK (`.afk-pick`) is a smaller checkbox than usual (13px box, 12px `--muted` label): beside the Players online
  key, and beside the leaderboard's search.
- When a chart scrolls or zooms, the y axis stays fixed and only the plot moves; neighbouring data is
  preloaded so there is no blank edge.
- The marker that rides a line on hover is the only round shape on the site.
- New players are `--series-2` on top of a bar whose returning players are `--series-1` (`.dbar.dnew`).
- Lines that are the same thing at different ages (Retention's months) are one colour fading towards the panel:
  the newest full strength and a little thicker, the oldest faintest. Pointing at a month's key picks its line out.
- A retention table (Admin → Analytics, `.an-cohorts`) is a heatmap in cells: each share takes the `--lv0`…`--lv4` step
  it falls in (0, under 10%, 25%, 50%, more), with `--accent-ink` text on the two strongest, cells 2px apart. The
  week or month still going has a 1px dashed `--ink-2` outline inside its cell.
- A breakdown into bands (Admin → Analytics' session lengths, `.an-hbars`) is labelled horizontal bars: the name, an 8px
  `--series-1` bar on `--surface-2`, the count and its share, as on the site analytics page.
- Which new players come back (`.an-sig`) leads with one figure in `--px-40` and the sentence it belongs to, and draws that figure as a 2px `--ink` line
  through every bar under it, so each reads as over or under the usual. Who the playtime comes from (`.an-share`) leads the same way: a `--series-1` line over a 14% fill of it, a dashed
  `--muted` line for an even split, and an 8px `--ink` square where the sentence's group is.
- The chat search has no panel of its own: the log shows what's found, the words marked in 45% `--warning`. On a line under the pointer is a small
  **Show in chat** (`.found-go`); on a touch screen it's a `--muted` arrow, always there.
- Admin → Analytics' Server view is in groups of cards, each under a pixel heading (`.an-sec`: `400 30px var(--px-30)`, 28px
  above it) with the question it answers beside it in 13px `--ink-2`. **What stands out** (`.an-finds`) comes first: a
  sentence a row, 14px, after an 8px square: `--good`, `--warning`, `--critical`, or `--muted` for something that's just
  so. The whole row is a button to the card it's from.
- A funnel (How far new players get, `.fn`) is a column a stage, 150px tall on `--surface-2`, all to the same scale: solid `--series-1` for who did it, over
  that 2px of the panel and a 135° stripe of it for who missed it but did a later one, and a slope at 16% down to the next stage. Its share is
  over it in `--px-30`, and who missed it and who was last seen there under it in 12px `--muted`. The big figures are in a card of their own
  right under it (`.fn-nums`), in a row, each group of people under a heading saying who they are, with a line between the groups.
  Under 720px each stage is a row with a 14px bar across. Its switches share the card's heading row, and the stages open for changing under that.
- Players gained and lost is stacked up from the line (stayed `--series-1`, back `--series-3`, new `--series-2`, 2px of the panel
  between them) and down from it (lost, `--critical`). The week or month still going is at half strength, with none lost yet.
- Admin → Analytics' **Server / Page** switch is a `.seg` at the right end of the range row (`.an-mode`); on a phone it
  wraps under the range, still at the right.
- Week-against-week figures (`.wk-cell`) show the change as ▲/▼ and a percentage: `--good` up, `--critical` down,
  but `--ink-2` where neither way is good news (deaths, mob kills).
- Site analytics' “vs last week” tiles colour the whole percentage: `--good` above 5%, `--critical` below 0, `--ink` from 0 to 5%.
- The Calendar's squares are sized to the card's width (9–16px), so a year always fits without scrolling; days
  before the server's data starts are hatched, like any chart's time before its data.
- A scale for each line on one chart (Combat's Over time): the left side's lines are keyed at the top left, one under another,
  the right side's at the top right. Each scale's figures are in its line's colour, and two on one side sit one under the
  other at each gridline, in the keys' order, with one plain 0. All the scales share the gridlines. The keys are buttons (`.cbt-item`): a 12px box in the line's colour with one 2px square cut
  from each corner, like a checkbox with no tick or shadow, filled while the line shows and hollow when it's off, on
  a `--hover` wash when pointed at. One that can't be switched on yet is grey with the arrow cursor and a tooltip saying
  why. Mob kills are `--series-3`, so they never match a green accent.
- Time nobody recorded (a silence mcstats can't explain, or a gap around imported history) is hatched the same way
  as the time before the data starts and labelled "Nothing recorded", in the chart and its tooltip: never drawn as an
  empty or offline server. Time after the server said it stopped is drawn as offline, as before.
- Imported data is marked quietly, never loudly: a small `.imp-tag` ("from Plan") in `--ink-2` on a `--surface-2`
  chip with a 1px `--edge` inset, beside a player's name, a session or a death. What an import couldn't know says
  "Unknown" (never 0 or a blank); a death with no exact time shows "Unknown time" where its time would be, and the
  session it happened in underneath.
- On a right-to-left page (Arabic) the page mirrors, but time still runs left to right: charts and the range
  controls that step through time (`.range-ctl`) keep `direction: ltr`.

## Liveview

The Liveview tab ([public/js/dashboard/liveview.js](public/js/dashboard/liveview.js); for admins, and for visitors where a server lets them in) is built from the same parts as the
rest: a page title with a segmented control for its sections, panels, number tiles, tables. Three things are its own.

**The stage** (`.lv-stage`) is the 3D view: `--stage` behind it, `height: clamp(360px, 62vh, 760px)`, no frame of
its own (it sits in a panel). It comes first on the page, above the tiles, because the world is what the page is for.
Everything that floats over it follows the floating-layer recipe, so it reads over any sky, by day or night:

| Over the stage | Class | Exact values |
| --- | --- | --- |
| Tool buttons (top right) | `.lv-tools button` | 28px tall, `padding: 0 9px`, 13px/600, 14px icon; `--surface` with cut corners in its own colour + lift; hover and open: `--raise`. Icons only under 640px |
| Popover (settings, keys) | `.lv-pop` | 300px (keys 340px), 12px in from the stage's edge, `padding: 12px 14px 14px`, 10px gap, frame + lift |
| Following bar, error banner | `.lv-follow`, `.lv-banner` | centred, 52px from the top, frame + lift; the banner adds `inset 3px 0 0 var(--critical)` |
| Camera position | `.lv-hud b`, `.lv-hud button` | `400 20px/1.1 var(--px-20)`, white, `text-shadow: 2px 2px 0 rgba(0,0,0,.6)`: the game's debug text. In the Liveview tab it's a button that turns into a field to type coordinates in, on 65% black with a 2px accent underline |
| Touch controls | `.lv-pad`, `.lv-big` | bottom left, 14px in: a round stick, 104px across. Round on purpose, the one exception to the shapes above: black at 38% with a 2px white edge at 45%, a white knob, solid while held. Bottom right, 14px in, fullscreen as a 44px `.btn` with only its icon. Both hidden while a screen or list is open. The chat above them is drawn at about 4/3 instead of 2 |
| Slider | `.lv-range input` | 6px set-in track (`--surface-2`, 1px `--edge`), 10×18px square handle in the accent |
| Key cap | `.lv-keys kbd` | 11.5px/700, 18px tall, `--raise`, `0 0 0 1px var(--edge), 0 2px 0 var(--pit)` |
| Key that can be changed | `.lv-cap` | the same cap with a 65% accent edge; solid accent while it waits for a key, `--critical` when it has none |
| Command being typed | `.lv-chat-input.command` | `14px/20px ui-monospace` on 72% black; the command white, fixed words `#b8b8b8`, arguments in turn the game's aqua, yellow, green, light purple, gold |
| Dimensions | `#lv-dims`, `.lv-dim-more` | a `.seg`: Overworld, Nether, End, then up to three of the server's own worlds. With more, those are in a 30px borderless dropdown beside it, "Other worlds" until one is picked, then its name, marked like a pressed segment; past ten it has a search box |
| Players menu | `.lv-side` | covers the stage from 50px down (under the tool buttons, so they stay in reach) in solid `--surface`; rows divided by 1px `--grid` |

White text straight on the world (the position, the hint, chat) always has a flat 1–2px black shadow, never a blur.

**Amber means the world can be changed.** Watching is the default and looks like any other control
(`.lv-control`: 30px tall, `--surface-2`, a pixel padlock). Switched on, the same button is `--warning` with dark
text (`#241b02`), cut corners + drop, and the padlock's shackle lifts. Anything that only exists while controls are
on carries the same mark: a `inset 3px 0 0 var(--warning)` bar and a 9% `--warning` wash (`.lv-acts-control`).
What needs controls is swapped for a short note and a **Turn on controls** button while they're off
(`.lv-locked` / `.lv-unlocked`), rather than shown disabled. Destructive actions are `--critical` text
(`.btn.lv-danger`) and turn solid `--critical` while they wait for the second click.

**The game's own screens are copied, not restyled**: inventories and chests (`.mc-screen`), item tooltips
(`.mc-tip`), chat lines and the crosshair are drawn from the game's textures and font, like item tooltips elsewhere.
On a page (a player's inventory) they sit on a `--stage` backdrop. The controls around them (close button, the
"inventory below" dropdown) are ours. The bar above an open screen (`.screen-bar`) is exactly as wide as the screen; with Keys pressed, as wide as the screen and the keys together. Until the game's font is in, text drawn like the game's is `ui-monospace`.

The gate card (`.lv-gate`, max 480px, centred) is what shows when something is in the way of watching: one pixel-art
eye, a title, one or two sentences, and at most one field and one button.

The console (`.lv-console`) and commands typed over the world are the only places with a fixed-width face (`ui-monospace`), so
command output lines up.

## Moderation

Admin → Moderation ([public/js/dashboard/moderation.js](public/js/dashboard/moderation.js)) is a list to work through, so it opens on what's
left **to review**. A row (`.rw-row`) is a 32px head, the name over what they were flagged for, how many flags, a verdict, and
when. Reviewed rows step back to 62% on the head and name. A verdict is a tag in its own colour on 14% of it
(`.rw-verdict`: cheating `--critical`, not cheating `--good`, unsure `--admin-only`).

**One rewind's page** puts the recording first, then two columns: what to decide (3 parts) and the figures (2 parts), one column under 800px.
The player (`.rw-player`) is Liveview's stage with a bar and a strip under it, in one frame:

| Part | Class | Exact values |
| --- | --- | --- |
| Stage | `.rw-stage` | `clamp(320px, 56vh, 640px)`; everything over it is Liveview's own recipe. The players list is a 300px panel at the right, so the world stays in view |
| Play | `.rw-play` | 38×30px, solid `--series-1`: the one filled button in the bar |
| Clock | `.rw-clock` | `400 30px/1 var(--px-30)`, counted from the flag: `−1.1s`, `+2.0s` |
| Strip | `.rw-line` | five 26px lanes; bars 2px wide in `--series-1`, a hit from too far in `--critical` |
| Flag | `.rw-flag` | a pixel pennant on a 2px `--critical` pole, standing where it was raised |
| Playhead | `.rw-head` | 2px `--ink` with a 10×8px square head |

The strip is the page's signature: the evidence and the scrubber are the same thing, so what looks wrong is where you
click. **The before-and-after line** (`.rw-split`) in the settings is the same idea with the flag's red post standing in it.

## Landing page

The home page (`/`, [public/index.html](public/index.html), [public/js/home/home.js](public/js/home/home.js), [public/js/home/homesky.js](public/js/home/homesky.js),
[public/js/home/home3d.js](public/js/home/home3d.js)) introduces mcstats with its own dashboard, not with paragraphs. Each server's
stats stay at `/<server>`. What it shows is one real public server's own stats (docs/HOW-IT-WORKS.md → The home page's
example), put on the page by the Worker so it's drawn complete from the start.

**The examples are the dashboard, not pictures of it.** Each one is built from the dashboard's own classes and
markup, fed by one server so every number agrees with every other. When the
dashboard changes, the example changes with it; a look-alike `.home-*` class for something the dashboard already
has is a bug.

- **Hero**: one centred title (Jersey 20 at 60px, three times its size; `--px-50` on phones), one sentence at
  19px and regular weight, a step greyer than the title (ink mixed 62/38 with `--ink-2`), with no shadow or halo, **Link a server** and **Join a server**. Behind
  it, the game's sky: one flat layer of see-through cloud slabs laid out by the game's cloud texture, seen from the
  ground and thinning toward the horizon, all drifting one way. Night (dark theme) has darker, thinner clouds, stars,
  and now and then a spell of light rain over 70 to 90% of the sky's width (about 20 seconds on, 30 off). The sky runs on under the top of the example and fades out into the page there,
  while the example's backdrop fades in, so no edge shows where the sky stops. Under it, the Activity page in a window frame (frame + lift): the `.now` panel (tiles and online badges),
  and the Players online chart with its real range control (calendar, 6h to 90d, earlier and later), series rules
  and hover tooltip listing who was on.
- **A player's page**: the real layout (3D model card, head and status, the four tiles, Combat; the
  rest of the page is left out to keep the example short). The model is `player3d.js`'s, in the game's textures. Under it the held weapon is named in its
  game colours with the game's tooltip (enchantments included) on hover, focus or tap, and the list beside it puts
  another carried item in the hand. It's always the same one player (`HOME_PLAYER`); other names lead to their own pages.
- **The chat log**: real rows (grouping, join and leave lines, deaths in the red band, advancements and kill weapons
  in game colours with tooltips), the message box, and the who's-online bar. The box is off for anyone who can't talk
  there, and one link in the box's place (`.home-chat-cta`) says what to do about it and leads there.
- **More**: three panels: Busiest times (the real `.weekgrid`), Fights (the top five of the last 7 days in the real
  `.cb-table`) and the death log, cut to the height of the other two and fading out at the bottom.
- **Liveview**: the dashboard's own view with the notes above it (`.ld-notes`): what the demo leaves out, as plain text, and on
  the copy a second one on an amber tint with an amber edge (`.ld-note-copy`). Locations take the place of Players on
  the view. The four boxes under it are only there while the view is live; Players online and Recent activity below them
  are always as tall as four players (`.ld-lists`). The edge of a location is drawn like the game's world border.
  Then a closing call to action, and a footer of grass over dirt.
- **Our partners**: a banner per server in its own art, then a dashed open spot for the next one. Its chips (the
  banner's addresses, our Discord name and email) copy on a click: they lift a shade when pointed at, and a small
  "Copied" label (`.copied`: `--surface`, frame + lift, a `--good` pixel tick) rises a step over the chip and fades.
  The email chip also opens the mail app; the address is copied either way, for browsers with no mail app.
  A banner's words are the server's own description. Its icon and "View their stats" are edged in a soft white
  (`#e4dced`, not pure white); its name is a link to the server's page too, which jumps a pixel up and left when
  pointed at while a 3px `--series-1` bar with a black 2px drop draws itself in under it in four steps.
- **Live data is said to be live**: every part drawn from the example server has "Live data from PLEX SMP" (`.home-real`:
  13.5px/600 `--ink` after an 8px `--critical` square, a recording light: lit for half of each 1.5s beat, while a hard 6px
  ring of the same red steps out from it and fades, then dimmed for the other half; still with a 3px ring under reduced motion) under its
  description, in the first window's bar, once at the top left over the three small panels, and over Liveview while
  that's the server's own world. Nothing made up ever has it.
- Clicking a player anywhere leads to their page on the server's own site.
- **In the visitor's language**: the language menu at the right of the top bar puts the whole page in one of 17
  languages (all but the Liveview example, the players' chat and the game's own messages), dates and numbers too.
  Under 860px the top bar's right-hand group (buttons, the switch and the language) stays together at the right
  edge, and where a long language makes it too wide for one row it wraps inside itself, still against the right.

What is different here and nowhere else:

- **Green.** The site's own pages always wear the default accent (charts, focus, links), whatever any server chose.
- **Buttons are the dashboard's `.btn`**; the main one is the same raised button, not filled.
- **Picked means greyer with a green line under it**: a pressed segment, the current tab, the chosen player
  (`--picked`, `--picked-line`): the "line" tab style, which is also every server's default.
- Titles carry the game's flat text shadow (3px, `--title-shadow`).
- An example steps down by the width of its own frame (container queries at 760px and 540px), where the dashboard
  steps down by the window's.
- Left out on purpose: number odometers, the chart's slide and pinch zoom, and the cards a first look doesn't need
  (advancements, the daily activity bars, the chat log's own graph).

## Joining a server (/join)

Search sends many people to `/join` first, so it wears the landing page's dress rather than a bare form: the landing
page's top bar (its section links and **Link a new server**), its sky behind the whole page
([public/js/home/homesky.js](public/js/home/homesky.js), the same day and night), and its footer world along the bottom. The form is
one `.site-card` (`.join-card`, 460px) floating in the sky, so it has the floating layer's shadow (frame + lift)
instead of a panel's; its button runs the width of the card.

- **One form**: the server's name and its password, with a line saying a public server has none (`.join-pass-note`), then
  **View stats**. What went wrong is said under the button.
- **Back** (`.join-back`, a plain `.btn` with a 5×5 pixel arrow) sits to the left of the card, above it on a small screen.
  It goes to the page before when that was ours, else it says **Home**.
- **Partners** (`.join-partners`): under the card, a small white label and three of the landing page's partner banners made
  small (`.join-partner`: 40px icon, name in the pixel font, the icon's art behind, a pixel `>` at the right). The whole
  banner is a link; its frame turns light and the `>` steps right on hover. With more than three, a small centered
  **View more…** button (`.join-partners-more`) opens the rest in place.

## Security (/security)

For a server owner deciding whether to trust the site, so the answer to "what can it do to my server?" comes first. 960px wide: a centred
title (`400 50px/1 var(--px-50)`) and one sentence on the sky, then a `.sec-card` per question, headed `400 30px/1.05 var(--px-30)`.

- **Switches** (`.sec-switches`): a row per thing the website can do. On the left a 34×18 pixel switch and **Off** or **On** in the
  pixel face, for how it starts out: a picture, not a control, so a header row above says **Default**; on a phone each says "Off by default" instead.
  On the right, the config lines that change it.
- **Config block** (`.sec-config`): the lines to paste, on `--surface-2` with a frame, and a Copy button.
- **Steps** (`.sec-steps`): three in a row, numbered in `--px-40`; one under another below 800px.
- **Roles** (`.sec-table`): Yes in bold `--good`, No in `--muted`, always as words. All four roles fit on a phone.

## Usage

- **Admin → Usage** has a bar for each limit (`.usage-bar`: 8px, square, framed, `--surface-2`). It's the accent, then `--warning` from 90% and `--critical` once the limit is reached,
  and the number beside it always says the same, so colour is never the only sign. Under it, one line of what's counted and what happens at the limit.
- An ordinary mod update's notice (`.mod-update-plain`) isn't shown on a phone, upright or on its side; an urgent one, or a mod that has stopped reporting, is.
- **Warnings** are the mod update's notice (`.mod-update`), yellow, or with a red edge once a limit is reached. A box over the page (`.usage-dialog`) only when something has stopped, once a week.
- `/internals/servers` has the same bars, 4px, one in each cell; a limit of the server's own is bold. Its two parts, **Limits** and **Partners**, are links under the title
  (`.in-parts`), the current one with a 2px accent line; Partners' lists are moved with ↑ and ↓ and saved as you click; **Edit** after them opens a box (`.in-ips-dialog`) with the banner's addresses and links.

## Site analytics

The landing page's top bar links to them for accounts that may see one: **Internals** (`.top-internals`), a `.top-link` like the section links, 22px
from **Link a new server** as those are from each other, and gone under 1001px as they are.

`/internals/…` (operators only; [public/internals.html](public/internals.html), its styles inline there) has the dashboard's header tabs (`.tabs`) for its pages. Site analytics
is built from the same parts: `.page-title`, a `.seg` for the range, `.tiles`, `.card` panels in `.grid2`, small
uppercase section labels (12px/700, `--muted`). It wears the site's green, like the other site pages.

- **Two series colours only**: the accent (`--series-1`) and blue (`--accent-blue`, as `--sa-2`). Checked for colour
  blindness in both themes; orange and amber next to green or each other are not, so a breakdown into more parts
  (what accounts are, versions in use) is a list of **labelled horizontal bars** (`.sa-hbars`: label, an 8px bar in the
  accent, the number, its share) rather than a stacked bar of many colours.
- The **GitHub** half gives each person a colour of their own (`GH_COLORS` in site-analytics.js): automagicle orange
  (`--sa-orange`), ShyGuyGameDev purple (`--sa-purple`), HFang1012 yellow (`--sa-yellow`). The orange is deeper and the
  yellow lighter than `--series-2` and `--series-3`, which are too alike side by side. Anyone else is "Others" in
  `--muted`. By agent (`GH_AGENTS`), Claude is white, Cursor grey, Human black and other agents blue (`--sa-2`), in both
  themes, with a 1px `--muted` line around the pie and the squares, since black or white is always faint on the panel.
  The pie has 2px `--surface` gaps and its names, numbers and shares in a list beside it, since yellow is
  faint on the light panel.
- An **estimate** drawn over bars is a 2px dashed line in `--ink-2`, never a colour.
- Bars have a 2px gap between neighbours and between stacked parts, square ends. The hover marker on a line is the
  usual round one, with a 2px `--surface` ring.

**Performance** (`/internals/performance`, `.pf-…`) starts with two cards that each lead with one answer in `--px-40` after a 16px status square: how it is now, and the month's bill. The 24h allowances come next, then the monthly ones. An allowance is a row (`.pf-limit`): its name, a 12px
bar, what's used, and a verdict in words after a square (`--good`, `--warning`, `--critical`), so colour is never the only sign. The bar is solid for what's used, 135° stripes of the same colour for where it's heading, and a 2px
`--ink` line for how far the month is; it's the accent, `--warning` when close and `--critical` when it will run out. A row opens its history (`.pf-history`): bars in the accent, two 2px `--ink` edges with a 10×22px grip to drag, what's outside them under 70% `--surface`, and the average between them as a dashed `--ink-2` line. Under them, with the same edges, is the share of the allowance used as a 2px accent line, a new one each month, with all of it dashed in `--ink-2` once a quarter is used. Charts use the accent and `--sa-2`; failures are `--critical`. Slow spells are bands of 16% `--warning` behind the line, and a new version
going live is a 2px `--ink-2` tick on the axis.

**Changelog** has the filters in a card, then the commits, newest first. Commits in a row by one person on one day share a card, with how many in its top right corner ("5x commits", when there's more than one) and a 1px `--grid` line between them. The date is in pixel type on the
left, with the person and the mod versions made in those commits under it, staying in view while you scroll, and each commit's message on the right as its heading, 80 characters wide at most, with its tags under it, each filtering by itself. A tag is 13px ink on 30% of its own color over `--surface-2`, with a 3px edge of that color, and the one filtered by has a 2px outline of it; the colors go with what they're about (`TAGS` in `internal.js`: the sky for the home page, red for combat, Discord's own). **Edit tags** opens every tag in the row's place, those it has in color. Its changelog notes are closed until asked for; a breaking change in them has a 3px
`--critical` edge. Whose commit it is is a 4px line beside it and a square by the name, in the person's color from GitHub stats (above); the name itself stays in ink.

## Extensions

Features only some servers have (Egg SMP's eggs) are called extensions. They live in `public/extensions/<id>/` with their own stylesheet, loaded
after the site's on those servers only ([src/pages/extensions.js](src/pages/extensions.js)). An extension's styles use the same tokens and
shapes as everything else, and its classes carry its own prefix (`.egg-…`). Where it copies the game (an egg's
in-game tooltip), it follows the in-game tooltip exception above.

WysternCraft Combat (`.wk-…`) gives bounties gold (`--series-3`) and kill streaks orange (`--series-2`, with a small
flame), so they read apart from the accent and from teams; the most wanted gets a gold-tinted panel at the top of the
bounty board, and its Bounties now tiles fill their section edge to edge like the Activity page's.
WysternCraft Fishing (`.wf-…`) is sea blue-green (`--wf-sea`, a token of its own with light and dark values); its three
counts are buttons in a joined strip like the player page's tiles, the picked one with a sea-coloured line under it.
WysternCraft Classes (`.wc-badge`) is a badge under the player's name shaped like MMOCore's and LuckPerms', first on
the line, its text always Minecraft's aqua `#55ffff` (drawn as the game's colours are: `mcRuns`, so it has the game's
text shadow on a light page). With MMOCore RPG on too, the Character card's class beside the level is this one, in the
same cyan, without MMOCore's class icon.

Admin → Extensions is a section of its own (`.adm-extension-…`): the extensions' switches in one card, then a card per extension
headed by its name (15px/700 with a muted "settings"), its settings in a 640px column under 12px/700 uppercase
`--muted` headings, each group after the first set off by a 1px `--grid` rule and 14px. On/off settings are the
Server section's checkbox rows; text is an admin text box up to 340px (a list of ids up to 520px in a 12.5px fixed
face, with a muted example as placeholder); a choice of a few is a `.seg`.

The MMOCore extension (`.rpg-…`, [public/extensions/mmocore/](public/extensions/mmocore/)) is built from the same parts, with
more color than the rest of the site, since an RPG character is a lot of different things side by side. Each
profession, attribute and kind of stat keeps one color everywhere (its bars, an 8px key square before its name, the
RPG tab), from the extension's own palette in `extension.css`: `--rpg-red` (`--critical`), `--rpg-orange` (`--series-2`),
`--rpg-amber` (`--series-3`), `--rpg-green` (`--good`), `--rpg-blue` (`--accent-blue`), and three of its own,
`--rpg-teal` `#14918c` / `#38c2bb`, `--rpg-purple` `#8a55d6` / `#a982f0`, `--rpg-pink` `#cf4689` / `#ec73ae` (day /
night). A class's bars (its level, its share, its players on the RPG tab) are its own game color mixed 25% toward
`--ink`, so a pale one still shows by day. Text stays `--ink` and `--ink-2`; only bars and key squares are colored.

| Part | Class | Exact values |
| --- | --- | --- |
| Line under the name | `.p-badges` > `.rpg-badge` | 22px set-in tags (`--surface-2`, cut corners, no shadow), 12.5px/600, 6px apart; a muted key ("Level", the guild's tag) before the value; the class in its own game color (made readable like chat names) with its 16px item icon |
| Level | `.rpg-level-v` | `400 40px/1 var(--px-40)` beside a 13px `--ink-2` "Level"; the class's 32px icon and name (15px/700) on the right |
| Progress bar | `.rpg-meter` | 6px (8px for the level, 4px while the profile is short) set-in track (`--surface-2`, 1px `--edge` inset), filled in the item's color (`--c`), never narrower than 2px |
| Resource cells | `.rpg-res` | number cells joined by 1px `--edge` lines like the tiles; 8px square in `--critical` (health), `--accent-blue` (mana), `--series-3` (stamina), `--series-2` (stellium); value `400 20px var(--px-20)` |
| Equipment | `.rpg-equip` > `.rpg-slot` | the game's inventory slots copied (36px, `#8b8b8b`, 2px `#373737` top-left and `#fff` bottom-right), 4px apart, the hands 8px further on, on `--stage`; 32px pixel icons; hover is the game's white wash; each slot has the game's item tooltip |
| Column heading | `.rpg-col-h` | 12px/700 uppercase `--muted`, like site analytics' section labels; "top 6 of 7" after it in 500 sentence case |
| Short and whole | `.rpg-short`, `.rpg-more` | the RPG profile opens short (the top 6 professions, 8 key stats in one list, 4 milestones, a 132px chart, rows 7px apart) with **Show more** at the top right in the place of a card link (13px/600 `--series-1`, a 12px chevron); open, everything shows and stats are grouped. Remembered in the browser |
| Stat list | `.rpg-stats` | 13px, label `--ink-2`, value 600 tabular, right-aligned, rows divided by 1px `--grid`; group names 11.5px/600 `--ink-2` |
| Skill | `.rpg-skill` | 28px set-in tag; the slot number in a 22px square of a palette color, white `--px-20` with a 1px shadow |
| Level chart | `.rpg-chart` | a step line in the class's color (a profession's when it follows one; 2px, square joins), a 5px square at each level-up (squares, not the round hover marker), gridlines `--grid`, labels 11.5px `--muted`, a dashed `--axis` guide on hover |
| Class breakdown | `.rpg-hbar` | labelled bars, each in its class's color; the picked one `--picked` with `--picked-line` |
| Money | `.rpg-money` > `.rpg-cash` | a player's Money section: number cells joined by 1px `--edge` lines like the tiles, Net worth first across the row on a 7% wash of its color; label 13px/500 `--ink-2` after an 8px key square, amount `400 30px var(--px-30)` (short), the exact amount and the rank (600 `--ink-2`) in 12px under it. Currency colors: balance `--rpg-amber`, bank `--rpg-teal`, total `--rpg-green`. Sky Banker's account beside it (`.rpg-bank`: tier, an 8px fill of the limit, interest and next tier as a fact list); the money over time below, a line (not steps) with round joins |
| Richest | `.rpg-money-table` | a column per currency and the total; the sorted column's heading is a quiet button picked with 13% of the accent and its cells 7%, as Combat's leaderboard |
| Collections | `.rpg-colls` > `.rpg-coll` | a `.seg` of categories (a 6px key square in the category's color, then "started/all" in 11.5px `--muted`); a grid of set-in cards (`--surface-2`, cut corners, 190px min): 24px item icon, name 13px/600, the roman level in `--px-20` (MAX in the category's color, on a 12% wash), a 4px bar, "amount / next" in 11.5px `--muted`. Category colors: farming amber, mining blue, combat red, foraging green, fishing teal. Not started: hidden behind a quiet "Show the N not started" |

## Motion

Short and functional: 0.2–0.35s, `cubic-bezier(0.2, 0.8, 0.3, 1)` (a slight overshoot,
`…, 1.2)`, for badges popping in). Numbers roll like an odometer. Everything is switched off under
`prefers-reduced-motion: reduce`.

A click on the empty background of a server's page or the landing page gives off 14 square pixels, 2 to 4px, that spread about 40px and are gone in
under a second, however quickly the clicks follow each other (public/js/shared/particles.js). They're shades of a color, varied in saturation and
brightness: the accent, unless what's there has a better one. A click that does anything gives off none: on a control, a link, a picture or
text, one that opens, closes or picks something, or the end of a drag. The page's empty sides go by height: they're the colors of the box beside
them, the nearest that has colors of its own if there are more.

- **On a server's page** (app.js, after "update effects"): one server of a network picked, that server's color everywhere. Otherwise, on who's online,
  every server's color, or off a network the colors of the names there; on a card with a key, the key's; on a player's page, their name's; on the
  Combat page, reds, with the teams' own on the scoreboard.
- **On the landing page** (public/js/home/homepixels.js), mostly by height, so the empty sides match what's between them: the sky's blue at the top, the colors of who's online
  over the example's numbers, its key's on the chart, the player's own name on theirs, reds on fights and deaths, grass, dirt and sky on
  Liveview, each partner's art beside its banner, and the overworld, portal and Nether along the bottom.
- **On the internal pages** (public/js/site/internalpixels.js): green and blue in even parts on a chart with both, people's colors in proportion on GitHub stats, whoever's box is
  at that height on the changelog, and on Performance the yellow or red of the allowance at that height, or of the box's own
  state (Right now, This month's bill).

Dragging the mouse leaves a trail of them, one every 9px, 2 to 3px and hardly moving, in the same colors. It goes over everything, text and controls
too, except the 3D views, where a drag looks around. A finger leaves none, since its drag scrolls.

## Checklist for a new page or feature

1. Wrap content in `.card` panels, 14px apart; use `.card-head`, `h2`, `.card-sub` for the header.
2. Colours only from the tokens above; check both themes with the switch in the top bar, and both accents and
   tab styles (Admin → Layout & UI tries them on the page as you pick).
3. Big numbers and titles in a Jersey face at its own size; everything else Archivo.
4. No `border-radius`, blur, gradient or soft shadow. Pick the row from the Shape table that matches.
5. Reuse `.seg`, `.btn`, `.icon-btn`, `.chip`, `.adm-input`, `.tooltip` before writing a new control.
6. The accent (`--series-1`) for "everyone" and for actions; team colours only for teams, a group's only for its players. Combat never uses a group's.
7. Check at 800px and 400px wide.
