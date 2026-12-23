---
name: DataMind MCP
colors:
  surface: '#111318'
  surface-dim: '#111318'
  surface-bright: '#37393f'
  surface-container-lowest: '#0c0e13'
  surface-container-low: '#1a1b21'
  surface-container: '#1e1f25'
  surface-container-high: '#282a2f'
  surface-container-highest: '#33353a'
  on-surface: '#e2e2e9'
  on-surface-variant: '#c2c6d6'
  inverse-surface: '#e2e2e9'
  inverse-on-surface: '#2e3036'
  outline: '#8c909f'
  outline-variant: '#424754'
  surface-tint: '#adc6ff'
  primary: '#adc6ff'
  on-primary: '#002e6a'
  primary-container: '#4d8eff'
  on-primary-container: '#00285d'
  inverse-primary: '#005ac2'
  secondary: '#d0bcff'
  on-secondary: '#3c0091'
  secondary-container: '#571bc1'
  on-secondary-container: '#c4abff'
  tertiary: '#ffb786'
  on-tertiary: '#502400'
  tertiary-container: '#df7412'
  on-tertiary-container: '#461f00'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#d8e2ff'
  primary-fixed-dim: '#adc6ff'
  on-primary-fixed: '#001a42'
  on-primary-fixed-variant: '#004395'
  secondary-fixed: '#e9ddff'
  secondary-fixed-dim: '#d0bcff'
  on-secondary-fixed: '#23005c'
  on-secondary-fixed-variant: '#5516be'
  tertiary-fixed: '#ffdcc6'
  tertiary-fixed-dim: '#ffb786'
  on-tertiary-fixed: '#311400'
  on-tertiary-fixed-variant: '#723600'
  background: '#111318'
  on-background: '#e2e2e9'
  surface-variant: '#33353a'
typography:
  headline-lg:
    fontFamily: Inter
    fontSize: 32px
    fontWeight: '600'
    lineHeight: 40px
    letterSpacing: -0.02em
  headline-lg-mobile:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.015em
  headline-sm:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 26px
    letterSpacing: -0.01em
  title-md:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '500'
    lineHeight: 24px
  body-lg:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: '400'
    lineHeight: 22px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  body-sm:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 18px
  label-md:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.01em
  mono-metric:
    fontFamily: JetBrains Mono
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.02em
  mono-code:
    fontFamily: JetBrains Mono
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 20px
  mono-label:
    fontFamily: JetBrains Mono
    fontSize: 11px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.03em
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  full: 9999px
spacing:
  gutter: 1rem
  margin: 1.5rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2rem
---

## Brand & Style

This design system establishes a focused, high-precision visual language for **DataMind MCP**, an enterprise AI-powered business intelligence and predictive analytics platform. Built for data engineers, analysts, and executive decision-makers, the interface prioritizes cognitive clarity, rapid data scanning, and operational trust over decorative flair.

The aesthetic draws from **Minimalism** and **Corporate / Modern** systems, characterized by a disciplined dark-mode canvas, crisp 1px structural hairlines, and generous breathing room around dense analytical modules. The emotional tone is calm, authoritative, and technically exact—evoking the speed and restraint of modern developer-first tools without excessive gradients or glowing effects.

## Colors

The palette is anchored in a deep charcoal canvas (`#0B0D12`) and midnight navy (`#111520`) secondary regions, creating a low-glare environment suited for extended analytical sessions. Elevated card surfaces sit at `#161B26`, separated from the canvas by subtle 1px borders (`#232A3B`) rather than heavy shadows.

- **Text Hierarchy:** Primary content uses crisp off-white (`#F3F4F6`) for maximum legibility, while secondary metadata, axis labels, and descriptions use muted slate (`#94A3B8`).
- **Accents:** Electric blue (`#3B82F6`) serves as the primary interactive and focus color, paired with violet (`#8B5CF6`) for AI-driven insights, MCP tool indicators, and predictive model states.
- **Data Visualization:** Charts and predictive overlays use a high-contrast, colorblind-conscious sequence: electric blue (`#3B82F6`), violet (`#8B5CF6`), emerald (`#10B981`), amber (`#F59E0B`), and rose (`#F43F5E`).

## Typography

This design system pairs **Inter** for all interface copy, navigation, and headings with **JetBrains Mono** for numerical metrics, SQL queries, MCP tool identifiers, and system IDs.

- **Tabular Alignment:** All numerical data—including KPIs, table cells, and timestamps—must use tabular figures (`tabular-nums`) to ensure vertical alignment across dashboards.
- **Scale & Hierarchy:** Headlines use tight negative tracking (`-0.01em` to `-0.02em`) to maintain a compact, engineered feel. On mobile viewports, `headline-lg` steps down to `headline-lg-mobile` (24px) to preserve screen real estate for charts and data tables.

## Layout & Spacing

The interface uses a **12-column fluid grid** with a `1rem` (16px) gutter and `1.5rem` (24px) outer canvas margins. This structure accommodates dense multi-widget dashboards while maintaining predictable alignment.

- **Desktop (>= 1024px):** Full 12-column grid with a persistent collapsible sidebar. Analytical cards typically span 3, 4, 6, or 12 columns depending on data density.
- **Tablet (768px – 1023px):** Reflows to an 8-column grid; side-by-side 4-column widgets stack into 2-column rows.
- **Mobile (< 768px):** Collapses to a 4-column grid with `1rem` outer margins. Complex data tables convert to horizontally scrollable containers with pinned primary identifier columns.

## Elevation & Depth

Hierarchy is communicated through **tonal layers** and **low-contrast outlines** rather than drop shadows or blur effects.

- **Surface Tiers:** The base canvas (`#0B0D12`) recedes behind secondary navigation panels (`#111520`) and primary analytical cards (`#161B26`).
- **Hairline Borders:** Every elevated surface, popover, and input container is defined by a crisp 1px border (`#232A3B`). Active or focused states shift the border to `#3B82F6` (or `#8B5CF6` for AI/MCP contexts) without outer glow.

## Shapes

The design system uses a **Soft** (`1`) roundedness scale (`0.25rem` base, `0.5rem` for `rounded-lg`, `0.75rem` for `rounded-xl`). This subtle corner softening keeps cards, buttons, and code blocks approachable while preserving the crisp, structured geometry expected in enterprise analytics.

## Components

All components adhere to the dark tonal hierarchy, 1px `#232A3B` borders, and `0.25rem`–`0.5rem` corner radii.

- **Buttons:** Primary actions use solid `#3B82F6` with `#F3F4F6` text. Secondary actions use `#161B26` surfaces with a 1px `#232A3B` border. Ghost buttons use transparent backgrounds with `#94A3B8` text, transitioning to `#F3F4F6` on hover.
- **Cards:** Elevated `#161B26` containers with `1px solid #232A3B` borders, `0.5rem` radius, and `1.5rem` (`space-lg`) internal padding.
- **Chips & Badges:** Compact `0.25rem` radius pills. Status and MCP tool badges use `JetBrains Mono` (`mono-label`) with 10% opacity tinted backgrounds (e.g., `#8B5CF6` at 10% opacity with `#8B5CF6` text for AI-generated tags).
- **Input Fields:** `#0B0D12` background with `1px solid #232A3B` border and `0.25rem` radius. Focus states transition the border cleanly to `#3B82F6`.
- **Checkboxes & Radio Buttons:** `1px solid #232A3B` borders on `#0B0D12` fill; checked states fill with `#3B82F6` and crisp `#F3F4F6` indicators.
- **Lists & Data Tables:** Single-line rows separated by `1px solid #232A3B` dividers, with `#111520` hover states and `JetBrains Mono` for numeric cells and IDs.
- **Product-Specific Components:**
  - **MCP Tool Call Pill:** Inline monospace badge displaying tool name, execution status dot (emerald/amber/rose), and latency in milliseconds.
  - **Predictive Metric Card:** Combines a `mono-metric` KPI value, a muted delta percentage, and a minimal sparkline using the data visualization palette.