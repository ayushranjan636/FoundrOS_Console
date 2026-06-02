# FoundrOS Design System

Apple Liquid Glass design language for FoundrOS Team.

## Color Tokens

| Token | Dark | Light | Usage |
|-------|------|-------|-------|
| `--bg` | `#000000` | `#f5f5f7` | Page background |
| `--glass` | `rgba(255,255,255,0.06)` | `rgba(255,255,255,0.72)` | Frosted surfaces |
| `--accent` | `#0a84ff` | `#007aff` | Primary actions |
| `--text` | `#f5f5f7` | `#1d1d1f` | Body text |
| `--muted` | `#8e8e93` | `#6e6e73` | Secondary text |

Full tokens: `frontend/src/styles/tokens.css`

## Typography Scale

| Class | Size | Weight | Use |
|-------|------|--------|-----|
| `.text-display` | 44px | 600 | Hero headlines |
| `.text-headline` | 28px | 600 | Page titles |
| `.text-title` | 20px | 600 | Section titles |
| `.text-body` | 15px | 400 | Paragraphs |
| `.text-caption` | 13px | 400 | Meta text |
| `.text-label` | 11px | 600 | Uppercase labels |

Font stack: SF Pro Display / SF Pro Text / system-ui

## Spacing (4px grid)

`--space-1` (4px) through `--space-16` (64px)

## Motion

| Token | Value |
|-------|-------|
| `--ease-spring` | `cubic-bezier(0.22, 1, 0.36, 1)` |
| `--duration-fast` | 180ms |
| `--duration-normal` | 320ms |
| `--duration-slow` | 550ms |

Respects `prefers-reduced-motion`.

## Button Library

```html
<button class="btn">Primary</button>
<button class="btn btn-secondary">Secondary</button>
<button class="btn btn-ghost">Ghost</button>
<button class="btn btn-danger">Danger</button>
<button class="btn btn-sm">Small</button>
<button class="btn btn-block">Full width</button>
<button class="icon-btn" aria-label="Menu">...</button>
```

## Form Controls

```html
<div class="field">
  <label>Email</label>
  <input type="email" placeholder="you@company.com" />
  <span class="hint">We'll never share your email.</span>
</div>
```

Focus: soft blue ring (`--input-focus-ring`). Placeholder fades on focus.

## Liquid Glass Surfaces

```html
<div class="lg-surface panel-shine">
  <span class="lg-edge" aria-hidden="true"></span>
  ...
</div>
```

Layers: blur backdrop → glass fill → shine gradient → top edge highlight.

## Blur Tiers

| Token | Blur |
|-------|------|
| `--blur-sm` | 20px |
| `--blur-md` | 40px |
| `--blur-lg` | 64px |
| `--blur-xl` | 80px |

## Files

| File | Purpose |
|------|---------|
| `tokens.css` | Colors, spacing, typography, motion |
| `liquid-glass.css` | Components (buttons, forms, cards, nav) |
| `globals.css` | App layout, pages |
| `motion.css` | Ambient lighting, page transitions |
| `responsive.css` | Breakpoints, mobile drawer |

## Accessibility

- WCAG contrast on text/background pairs
- `:focus-visible` rings on all interactive elements
- Keyboard-navigable sidebar and forms
- `prefers-reduced-motion` disables animations

## Theme Toggle

Stored in `localStorage.theme`. Applied via `document.documentElement.dataset.theme`.
