# Feather design system

This file covers the look of the signed-in app and the public site. Both use the same tokens.
Calendly's home page was the reference. From it we took the warm off-white grounds, the solid navy actions, the large rounded panels, soft mesh light on feature tiles, a dark rounded footer, and quiet motion.

## Where it lives

| What                     | File                                                                                                                                                                 |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tokens (the only values) | `src/styles/tokens.css`                                                                                                                                              |
| App stylesheet           | `src/styles/app.css`. It imports, in order: `base`, `shell`, `buttons`, `page`, `forms`, `menus`, `tables`, `dashboard`, `audit`, `proforma` and `motion`.           |
| Public site stylesheet   | `src/styles/landing.css`. It maps the design kit in `public/assets/` onto the tokens.                                                                                |
| Shared JSX components    | `src/views/ui.tsx`: `PageHead`, `Crumbs`, `StatusPill`, `Figure`, `Panel`, `Notice`. Also `src/views/table.tsx` for data tables and `src/views/icons.tsx` for icons. |
| Build                    | `pnpm build:client` bundles both stylesheets with esbuild into `public/app.css` and `public/landing.css`. Both outputs are gitignored.                               |

Change a value in `tokens.css`, never in a copy of it.

Token names are `--fe-*`. `base.css` maps them to the app's short names: `--bg`, `--paper`, `--ink`, `--accent`, `--r-lg`, `--ease-out` and so on. It also maps them onto Pico's variables.

There is one exception. The design kit's scripts read its `--p-*` palette as hex, so `landing.css` repeats those light values. A comment beside each value names the token it copies.

## Colour

- **Three grounds.**
  - **Sand** (`--fe-sand`) is the shell behind the sidebar.
  - **Canvas** (`--fe-canvas`) is the rounded page sheet.
  - **Paper** (`--fe-paper`) is for cards that sit on the canvas.
  - Quiet tiles, such as the dashboard figures and the step cards, are sand.
- **One ink** (`--fe-ink`, deep navy) and one muted ink. Lines are ink at 9% (`--fe-line`) or 18% (`--fe-line-strong`).
- **Action.** The primary button is solid ink, inverted in dark mode. Teal is not used for the primary action.
- **Accent.** Teal (`--fe-teal`) marks links, the current place, focus and data. It is never a large fill.
- **Secondary hues.** Coral, sun and sky each have `-ink` and `-soft` variants. They are for identity: the figure tones, feature icons and tags. They never show state on their own.
  - State has its own tokens: `--fe-ok`, `--fe-danger` and their `-soft` variants.
- **Mesh.** `--fe-mesh` layers teal, sky, sun and peach radial light over a pale base. It is used on:
  - the feature figure
  - the proforma header
  - the avatar
  - the hero, the screen tiles and the demo panel on the public site
  - Never violet.
- **Night.** `--fe-night` is for the dark rounded band and footer of the public site.
- **Themes.** All colours use `light-dark()`.
  - The app follows the system, or the theme toggle: the `feather_theme` cookie becomes `data-theme` on `<html>`.
  - The public site is light only.

## Type

- **Font.** Epilogue (`/vendor/epilogue*.woff2`) everywhere.
- **Display size.** `--fe-t-display` is a clamp from 30 to 40px in the app. The site's h1 runs from 40 to 76px.
- **Tracking.** It tightens as size grows: display −0.035em, headings −0.02em, body 0. Uppercase labels get +0.08em (`--fe-track-label`).
- **Leading.** It closes as size grows: 1.05 on the display, 1.5 on body text.
- **Weight.** Use weight, not only size, for hierarchy: titles 600, body 400, labels 600.

## Shape and depth

- **Radii.** `xs` 8, `sm` 12, `btn` 14, `md` 16, `lg` 24, `xl` 32, `pill`.
  - Cards and tables use `lg`.
  - The page sheet, the sign-in card and the site's panels use `xl`.
- **Edges.** A card is a 1px inset hairline plus a soft drop (`--fe-shadow-sm`). It never has a border and a heavy shadow at once.
  - Raised surfaces use `--fe-shadow-md`: menus, the current nav pill, the selected tab.
  - Floating screens use `--fe-shadow-lg`.
- **Materials.** Translucency only where content scrolls under chrome: the app's top bar under 1024px and the site's nav. These use `backdrop-filter: blur(16px) saturate(160%)`.

## Layout

- **App shell.**
  - The sidebar is 264px on the sand ground.
  - The page is a rounded canvas sheet, inset 10px from the window.
  - Content is at most 1240px wide.
  - Under 1024px the sidebar becomes a drawer with a scrim, and a translucent top bar holds the menu button.
- **Page head.** Every page starts with `PageHead`: breadcrumbs (`Crumbs`, the trail back), the title with an optional `StatusPill`, an optional sub line, and the actions on the right.
- **Public site.** It follows the kit's one section per screen: every `main > section` is one or two screens tall.
  - The hero, the stats band, the demo panel and the footer draw their panel with `::before`, inset 12px from the window (8px on a phone).

## Components

| Component       | Use                                                                                                                                                                                                                                             |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PageHead`      | Title row of every page: crumbs, title, status, sub line, actions.                                                                                                                                                                              |
| `Crumbs`        | Breadcrumb `nav` with chevrons. It is required on detail, edit and new pages.                                                                                                                                                                   |
| `StatusPill`    | Status of a record. Tones: draft, issued, sent, paid, converted, cancelled, active, paused, lead, done.                                                                                                                                         |
| `Figure`        | Dashboard number tile. The `feature` tone uses the mesh, the `alert` tone uses coral. A linked figure lifts 2px on hover.                                                                                                                       |
| `Panel`         | Titled list card with an optional action link and an empty text.                                                                                                                                                                                |
| `Notice`        | Inline message, `ok` or `error`.                                                                                                                                                                                                                |
| `Avatar`        | A client's uploaded logo on paper with a hairline, or else its initials on its identity hue (teal, sky, coral or sun, from the name). Sizes `sm`, `md`, `lg`. Decorative: the name is always beside it, and the table's search and CSV skip it. |
| Project folder  | The projects page: each project is a folder in a sand frame, its back lit with the client's hue, its paper front with a tab holding the name, then the client, the file count and the proformas. A Table view is one click away.                |
| Directory       | A project's files: a typed badge (PDF, PNG, ZIP …), the name as the download link, then size, time and who.                                                                                                                                     |
| Buttons         | Primary is solid ink. `.secondary` / `.outline` are outlined. Also `.tool-button` (toolbars), `.icon-button`, `.link-button` (Delete, Remove) and `.segmented` (list filters).                                                                  |
| Tabs (settings) | A sand track with a paper indicator that slides to the selected tab.                                                                                                                                                                            |
| Site: tour      | Tabs over one paper card: the words, plus the screen on a mesh tile.                                                                                                                                                                            |
| Site: picker    | A vertical tablist. The selected row is opaque with a teal rule; the others are faded. It sits beside a mesh tile whose screen it swaps.                                                                                                        |

## Motion

The rules below follow the animate and apple-design skills.

- **Curves.**
  - `--fe-ease-out` `cubic-bezier(0.23, 1, 0.32, 1)` for entering and leaving.
  - `--fe-ease-in-out` `cubic-bezier(0.77, 0, 0.175, 1)` for moving on screen.
  - `--fe-ease-drawer` `cubic-bezier(0.32, 0.72, 0, 1)` for the drawer.
  - Plain `ease` for hover colour.
  - Never `ease-in`.
- **Durations.** Press 120ms, fast 160ms, base 220ms, slow 320ms. Only the drawer and the moving nav pill use slow.
- **What moves:**
  - Buttons press to `scale(0.97)` on pointer-down.
  - Menus open from the trigger's corner: `@starting-style`, fade plus `scale(0.96)`, 160ms.
  - Page content rises 6px as it enters. The dashboard figures are staggered 40ms apart.
  - Cross-page View Transitions (`@view-transition`) keep the sidebar fixed. The current nav pill slides to the new item.
  - The theme switch crossfades.
  - The settings tab indicator slides.
- **Hover.** Hover motion is gated behind `(hover: hover) and (pointer: fine)`.
- **Reduced motion.** `prefers-reduced-motion` keeps opacity fades and drops every transform and the View Transition movement.
- **What never animates:** data a user reads or acts on (table rows, numbers after load) and keyboard shortcuts.

## Screens on the public site

- **Source.** Screens in `public/images/landing/` are captures of the redesigned app with a fictional firm, Ridgeline Digital Pvt. Ltd. They come from a separate local database. Never use real client data.
- **Sizes.** Each screen has smaller copies (`name-<w>.webp`) chosen by `sizes`.
- **Share image.** `share.jpg` is the hero at 1200 × 630.
- **Recapture.** Recapture whenever the app's look changes.
