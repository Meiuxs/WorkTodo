---
name: Warm Tactile Productivity
colors:
  surface: '#fef9ed'
  surface-dim: '#dfdace'
  surface-bright: '#fef9ed'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f9f3e7'
  surface-container: '#f3ede2'
  surface-container-high: '#ede8dc'
  surface-container-highest: '#e7e2d7'
  on-surface: '#1d1c15'
  on-surface-variant: '#40484e'
  inverse-surface: '#323029'
  inverse-on-surface: '#f6f0e5'
  outline: '#70787f'
  outline-variant: '#c0c7cf'
  surface-tint: '#07658e'
  primary: '#00628c'
  on-primary: '#ffffff'
  primary-container: '#2f7ba6'
  on-primary-container: '#fcfcff'
  inverse-primary: '#89cefd'
  secondary: '#934b00'
  on-secondary: '#ffffff'
  secondary-container: '#fd8f2f'
  on-secondary-container: '#653200'
  tertiary: '#006385'
  on-tertiary: '#ffffff'
  tertiary-container: '#007ea7'
  on-tertiary-container: '#fbfcff'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#c8e6ff'
  primary-fixed-dim: '#89cefd'
  on-primary-fixed: '#001e2e'
  on-primary-fixed-variant: '#004c6d'
  secondary-fixed: '#ffdcc5'
  secondary-fixed-dim: '#ffb782'
  on-secondary-fixed: '#301400'
  on-secondary-fixed-variant: '#703700'
  tertiary-fixed: '#c2e8ff'
  tertiary-fixed-dim: '#75d1ff'
  on-tertiary-fixed: '#001e2b'
  on-tertiary-fixed-variant: '#004d67'
  background: '#fef9ed'
  on-background: '#1d1c15'
  surface-variant: '#e7e2d7'
typography:
  display:
    fontFamily: Geist
    fontSize: 2.25rem
    fontWeight: '600'
    lineHeight: 2.75rem
    letterSpacing: -0.025em
  headline-lg:
    fontFamily: Geist
    fontSize: 1.75rem
    fontWeight: '600'
    lineHeight: 2.25rem
    letterSpacing: -0.02em
  headline-lg-mobile:
    fontFamily: Geist
    fontSize: 1.5rem
    fontWeight: '600'
    lineHeight: 2rem
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Geist
    fontSize: 1.375rem
    fontWeight: '500'
    lineHeight: 1.875rem
    letterSpacing: -0.015em
  headline-sm:
    fontFamily: Geist
    fontSize: 1.125rem
    fontWeight: '500'
    lineHeight: 1.625rem
    letterSpacing: -0.01em
  title-md:
    fontFamily: Geist
    fontSize: 1rem
    fontWeight: '500'
    lineHeight: 1.5rem
    letterSpacing: -0.005em
  body-lg:
    fontFamily: Geist
    fontSize: 1rem
    fontWeight: '400'
    lineHeight: 1.65rem
    letterSpacing: 0em
  body-md:
    fontFamily: Geist
    fontSize: 0.875rem
    fontWeight: '400'
    lineHeight: 1.45rem
    letterSpacing: 0em
  body-sm:
    fontFamily: Geist
    fontSize: 0.8125rem
    fontWeight: '400'
    lineHeight: 1.35rem
    letterSpacing: 0.005em
  label-md:
    fontFamily: Geist
    fontSize: 0.8125rem
    fontWeight: '500'
    lineHeight: 1.25rem
    letterSpacing: 0.01em
  label-sm:
    fontFamily: Geist
    fontSize: 0.75rem
    fontWeight: '500'
    lineHeight: 1rem
    letterSpacing: 0.02em
  code:
    fontFamily: JetBrains Mono
    fontSize: 0.8125rem
    fontWeight: '400'
    lineHeight: 1.35rem
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  gutter: 1.25rem
  gutter-sm: 0.75rem
  margin: 2rem
  margin-mobile: 1rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 0.875rem
  space-lg: 1.25rem
  space-xl: 2rem
  space-2xl: 3rem
---

## Brand & Style
The design system embodies a serene, thoughtful workspace crafted for mindful productivity, task planning, and structured thinking. It draws inspiration from the paper-grade tactile simplicity of Things 3 and the modular typographic clarity of Notion. The interface avoids cold, clinical software tones in favor of an inviting, warm-alabaster atmosphere that lowers cognitive fatigue during extended sessions of planning and writing.

The aesthetic blends Modern Warm Minimalism with tactile, physical-notebook cues:
- **Atmosphere:** Quiet, focused, organic, and distraction-free.
- **Audience:** Knowledge workers, writers, designers, and organized professionals who prioritize intentionality, clarity, and visual calm over hyperactive dashboards.
- **Emotional Response:** A sense of mental spaciousness, quiet satisfaction upon completion, and effortless order.

## Colors
The palette is rooted in low-saturation warm canvas tones and crisp paper whites, punctuated by purposeful semantic accents:

- **Canvas & Surfaces:**
  - `surface-canvas`: `#F7F6F3` (warm limestone base)
  - `surface-elevated`: `#FFFFFF` (pure sheet white for primary cards, task rows, and dialogs)
  - `surface-recessed`: `#FBFBFA` (soft parchment tint for sidebars and collapsible panels)
  - `surface-hover`: `rgba(55, 53, 47, 0.04)`
  - `surface-active`: `rgba(55, 53, 47, 0.08)`

- **Linework & Separators:**
  - `border-subtle`: `#E8E6DF` (primary structural division)
  - `border-hairline`: `rgba(55, 53, 47, 0.09)` (fine task dividers)
  - `border-focus`: `rgba(51, 126, 169, 0.45)`

- **Typography & Ink:**
  - `text-primary`: `#2E2D29` (soft charcoal; never absolute black)
  - `text-secondary`: `#6A675E` (warm mid-gray for meta-data, timestamps, and secondary actions)
  - `text-tertiary`: `#9B978F` (placeholders, hotkeys, and completed item states)

- **Semantic & Accents:**
  - `accent-primary`: `#337EA9` (focused state, primary action, informational highlights)
  - `accent-amber`: `#D9730D` (starred items, urgent priorities, subtle project grouping)
  - `accent-sky`: `#2EAADC` (tags, active filter badges, calendar link states)
  - `status-danger`: `#EB5757` (destructive warnings, overdue badges)
  - `status-success`: `#448361` (task completion fills, milestone badges)

## Typography
Typographic rhythm mirrors traditional editorial typesetting with modern geometric precision using `Geist`.
- **Headings:** Set with tight tracking to maintain solid, balanced headlines without overwhelming editorial tasks.
- **Reading Comfort:** Body copy leverages relaxed line heights (1.65 for long-form note views) ensuring easy scanning during task triage.
- **Metatext:** Badges, keyboard shortcuts, and labels use medium weights with slight letter tracking for instantaneous legibility at reduced sizes.

## Layout & Spacing
The layout follows an organized column-and-drawer workspace architecture.

- **Grid Strategy:** Contextual multi-pane layout:
  - **Sidebar Pane:** 240px–280px fixed width, collapsible.
  - **Primary List/Agenda View:** Max width 720px for daily focus lists, centered on desktop displays to emulate an uncluttered desk.
  - **Document & Multi-column Boards:** 12-column fluid grid with `1.25rem` gutters and dynamic outer gutters.
- **Form Factor Adaptations:**
  - **Desktop (1024px+):** Tri-pane support (Navigation, List/Project view, Detail/Notes pane side-by-side).
  - **Tablet (768px - 1023px):** Collapsible off-canvas sidebar; list and note pane toggle via split master-detail view.
  - **Mobile (< 768px):** Full-bleed single view navigation with sheet-based interactions and bottom action bars; canvas margins drop to `1rem`.

## Elevation & Depth
Elevation is expressed through layered physical paper surfaces combined with soft, warm-tinted diffused shadows:

- **Level 0 (Flat Base):** `#F7F6F3` canvas with no shadow. Structural items rely entirely on `#E8E6DF` hairline borders.
- **Level 1 (Resting Cards & Tasks):** `#FFFFFF` background with `0 1px 2px rgba(55, 53, 47, 0.04), 0 0 0 1px #E8E6DF`.
- **Level 2 (Active/Hover/Floating Rows):** `0 4px 12px rgba(55, 53, 47, 0.06), 0 1px 3px rgba(55, 53, 47, 0.04)`.
- **Level 3 (Modals, Quick-Add Dialogs, Context Popovers):** `0 12px 32px rgba(55, 53, 47, 0.1), 0 2px 6px rgba(55, 53, 47, 0.05), 0 0 0 1px rgba(55, 53, 47, 0.08)`.
- **Backdrop Overlay:** `rgba(247, 246, 243, 0.75)` with a `6px` blur filter, preserving the cream warmth behind modal focus windows.

## Shapes
Shapes evoke tactile, friendly edges with an organic radius:
- **Base Components (Inputs, Chips, Task Checkboxes):** `0.5rem` (8px).
- **Cards, Quick-Entry Modals, and Flyout Panels:** `0.75rem` (12px) to `1rem` (16px).
- **Floating Action Pills and Tag Badges:** Full pill-shaped rounding (`9999px`) where appropriate to contrast against structured rectangular note cards.

## Components

### Buttons
- **Primary:** Solid `#337EA9` fill, white text, 8px radius, subtle warm shadow on rest. Transitions slightly darker on active state without dramatic scale distortion.
- **Secondary / Ghost:** Transparent background, `#2E2D29` text, hovering to `rgba(55, 53, 47, 0.05)`.
- **Icon Buttons:** 32x32px square targets with 8px corner radii, muted `#6A675E` icons that shift to `#2E2D29` on hover.

### Checkboxes (Things 3 Inspired)
- **Geometry:** 18x18px round-rect (6px radius) with `#D1CEBE` border and pure white fill.
- **Checked State:** Smooth spring transition to `#448361` or `#337EA9` fill with a crisp white check glyph; completed task label transitions to `#9B978F` with a soft strikethrough.

### Cards & Task Rows
- **Task Row:** Resting on `#FFFFFF` surface with hairline bottom border `#E8E6DF`. On hover, subtle elevation (Level 1) emerges with an understated grab handle for reordering.
- **Content Card:** 12px radius, `#FFFFFF` surface, enclosed with a `1px` `#E8E6DF` border.

### Inputs & Note Fields
- **Title Inputs:** Borderless, background-free editorial fields.
- **Form Inputs:** `#FFFFFF` background, 8px border radius, `1px` solid `#E8E6DF`. Focus state utilizes a soft accent ring: `0 0 0 2px rgba(51, 126, 169, 0.25)`.

### Chips & Badges
- **Tag Chips:** 4px padding-y, 8px padding-x, 6px radius.
- **Tonal Coding:** Soft tinted backgrounds matching semantic colors (e.g., `#EBF3F8` with `#337EA9` text; `#FAF0E6` with `#D9730D` text).

### Quick-Add Bar (Command / Task Entry)
- Floats over content with Level 3 elevation, featuring placeholder text in `#9B978F`, dedicated chip targets for dates and projects, and gentle keyboard shortcut markers (`JetBrains Mono`).
