---
version: alpha
name: GitHub Stats
description: >-
  Zero-build static GitHub Pages analytics dashboard using Catppuccin Mocha
  (default dark) and Catppuccin Latte (light toggle), system-ui typography,
  subtle card borders, and 12px card radii.
colors:
  primary: "#cba6f7"
  secondary: "#89b4fa"
  tertiary: "#a6e3a1"
  neutral: "#1e1e2e"
  mantle: "#181825"
  crust: "#11111b"
  surface0: "#313244"
  surface1: "#45475a"
  surface2: "#585b70"
  overlay0: "#6c7086"
  text: "#cdd6f4"
  subtext1: "#bac2de"
  subtext0: "#a6adc8"
  yellow: "#f9e2af"
  peach: "#fab387"
  red: "#f38ba8"
  teal: "#94e2d5"
  lavender: "#b4befe"
  latte-base: "#eff1f5"
  latte-mantle: "#e6e9ef"
  latte-crust: "#dce0e8"
  latte-surface0: "#ccd0da"
  latte-surface1: "#bcc0cc"
  latte-text: "#4c4f69"
  latte-primary: "#8839ef"
typography:
  h1:
    fontFamily: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif
    fontSize: 21.6px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: -0.01em
  h2:
    fontFamily: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif
    fontSize: 16px
    fontWeight: 600
    lineHeight: 1.3
  kpi-value:
    fontFamily: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif
    fontSize: 29.6px
    fontWeight: 700
    lineHeight: 1.15
  body-md:
    fontFamily: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.5
  caption:
    fontFamily: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif
    fontSize: 12.8px
    fontWeight: 400
    lineHeight: 1.4
rounded:
  sm: 4px
  md: 8px
  lg: 12px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
components:
  button:
    backgroundColor: "{colors.surface0}"
    textColor: "{colors.text}"
    borderColor: "{colors.surface1}"
    borderRadius: "{rounded.md}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.crust}"
    borderColor: "{colors.primary}"
    borderRadius: "{rounded.md}"
  kpi-card:
    backgroundColor: "{colors.mantle}"
    textColor: "{colors.text}"
    borderColor: "{colors.surface0}"
    borderRadius: "{rounded.lg}"
    padding: "{spacing.md}"
  panel:
    backgroundColor: "{colors.mantle}"
    textColor: "{colors.text}"
    borderColor: "{colors.surface0}"
    borderRadius: "{rounded.lg}"
    padding: "{spacing.lg}"
  control:
    backgroundColor: "{colors.surface0}"
    textColor: "{colors.text}"
    borderColor: "{colors.surface1}"
    borderRadius: "{rounded.md}"
---

## Overview

GitHub Stats is a zero-build static analytics dashboard for GitHub repositories and ESP32 Web Flasher installs. The interface balances dense operational telemetry with calm readability by pairing Catppuccin surfaces, clear typographic hierarchy, and color-coded KPI accents.

## Colors

Catppuccin Mocha is the default palette (`:root` in `public/css/style.css`), with Catppuccin Latte applied via `[data-theme="latte"]` and persisted in `localStorage`.

- **Surfaces**: `base` (`#1e1e2e`), `mantle` (`#181825`) for cards/panels, `surface0` (`#313244`) for interactive controls, and `crust` (`#11111b`) for high-contrast text on primary buttons.
- **Foregrounds**: `text` (`#cdd6f4`) for primary data and headings, `subtext1` / `subtext0` for labels and metadata, meeting WCAG AA contrast against `base` and `mantle`.
- **Accents & KPI Semantics**: `mauve` (`#cba6f7`) primary action and focus ring, `yellow` (`#f9e2af`) stars, `blue` (`#89b4fa`) forks, `peach` (`#fab387`) downloads, `green` (`#a6e3a1`) positive deltas/views, `teal` (`#94e2d5`) clones, `red` (`#f38ba8`) negative deltas/errors.

## Typography

The dashboard uses the native `system-ui` sans-serif stack (`system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`) for instant zero-build rendering with no external font requests.

- **Headings**: Header title at `1.35rem` (`~21.6px`), panel titles at `1rem`.
- **KPIs**: Large tabular numbers (`1.85rem`, weight `700`) paired with compact `0.82rem` labels and delta pills.
- **Body & Controls**: `0.875rem`–`0.9rem` for controls, tables, and buttons; `0.8rem` for muted timestamps and captions.

## Layout

- **Max Width**: Centered `.container` and `.header-inner` capped at `1320px` with `1.5rem` (`24px`) outer padding.
- **Sections**: Sticky/clean top header with brand + filter controls (`repo-select`, date range pill group, theme toggle, lock button), followed by the KPI grid, responsive Chart.js visualization grid, sortable repository overview table, and expandable detail panels.

## Elevation & Depth

Depth relies on tonal separation (`base` vs. `mantle` vs. `surface0`), `1px solid` hairline borders (`--surface0` / `--surface1`), and a subtle `--shadow` (`0 8px 24px rgba(0, 0, 0, 0.25)`) on elevated cards and modals.

## Shapes

- **Cards & Panels**: `--radius` (`12px`) with `3px` colored top accent borders on KPI cards.
- **Interactive Controls & Buttons**: `8px` (`--rounded-md`) on selects, inputs, and buttons; `6px` on nested segmented range buttons; `4px` on inline code badges.

## Components

- **KPI Cards (`.kpi-card`)**: `mantle` background, `surface0` border, `3px` semantic top accent bar, metric value, and period-over-period delta badge.
- **Controls (`.control-select`, `.control-input`, `.range-group`)**: `surface0` fill, `surface1` border, `2px solid var(--mauve)` `:focus` / `:focus-visible` outline.
- **Buttons (`.btn`, `.btn-primary`, `.btn-danger`)**: `8px` radius, `0.45rem 0.8rem` padding, `mauve` fill for primary unlock/submit actions and `red` outline/hover fill for re-lock/destructive actions.
- **Unlock Card (`.unlock-card`)**: Centered `480px` max-width card for client-side PBKDF2-SHA256 + AES-GCM decryption of encrypted `public/data/stats.json` payloads.

## Do's and Don'ts

- **Do** use CSS custom properties from `public/css/style.css` (`--base`, `--mantle`, `--surface0`, `--text`, `--mauve`, etc.) so Mocha and Latte themes stay synchronized.
- **Do** preserve keyboard focus outlines (`--mauve`) and ARIA labels on interactive controls.
- **Don't** introduce external CSS frameworks, custom web-font downloads, or build steps.
- **Don't** hardcode ad-hoc hex colors or inline styles in `public/js/app.js` or `public/index.html`.
