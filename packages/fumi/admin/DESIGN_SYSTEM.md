# Fumi CMS Admin Design System (`#ui/*`)

First-class **`@effect/ui` + `@effect/ui-kit`** component library capturing the **Spooky / Fumi** brand and pixel-exact **WordPress `7.1.5` `wp-admin`** UI metrics.

> **Live Showcase:** Visit `/wp-admin/design-system` (or **Tools -> Design System**) in the running admin to interact with every component live.

---

## Subpath Aliases

Configured across `admin/package.json`, `admin/tsconfig.json`, and `admin/vite.config.ts`:

- `#ui/*` -> `./src/ui/*.ts` (all design-system primitives & `#ui/index` barrel)
- `#lib/*` -> `./src/lib/*.ts` (`cn`, `wp-api`, `wp-types`, `shard-helpers`, `block-codec`)

Always import admin UI primitives via `#ui/*` (e.g. `import { WpButton } from "#ui/button"` or `import { WpPageHeader, WpNotice } from "#ui/page"`).

---

## Design Tokens (`#ui/tokens`)

`wpTokens` mirrors `@theme` in `admin/src/styles/wp-admin.css`:

| Category | Key Tokens |
| --- | --- |
| **Canvas & Surface** | `canvas: #f0f0f1`, `surface: #ffffff`, `surfaceAlt: #f6f7f7`, `border: #c3c4c7`, `borderLight: #dcdcde` |
| **Admin Chrome** | `chrome: #1d2327`, `chromeHover: #2c3338`, `chromeMuted: #a7aaad`, `adminBarHeight: 32px`, `sidebarWidth: 160px` |
| **Brand & Interactive** | `blue: #2271b1`, `blueHover: #135e96`, `blueActive: #0a4b78`, `blueFocus: #3582c4`, `blueLink: #72aee6` |
| **Semantic Status** | `success: #00a32a`, `warning: #dba617`, `danger: #d63638` |
| **Typography** | `sans` (`13px` system UI stack), `editorSans` (`Manrope`), `editorMono` (`Fira Code`), `headingInlineSize: 23px`, `loginInputSize: 24px` |
| **Form & Auth Metrics** | `formTableThWidth: 200px`, `inputRegularWidth: 25em`, `inputSmallWidth: 65px`, `loginCardWidth: 320px`, `installCardWidth: 540px` |

---

## Component Catalog

### 1. Brand Marks & Icons (`#ui/icons`)
- **`RocketGhostMark(h, { tone, inverted, class, label })`** — Renders `ink` (`#f0f0f1`/`#fff` surfaces), `white` (`#1d2327` dark chrome), or `violet` (accent).
- **`Icon(h, LucideNode, { class, strokeWidth, ariaLabel })`** — Typed Lucide SVG renderer.

### 2. Buttons (`#ui/button`)
- **`WpButton(h, options)`** — Wraps `@effect/ui-kit` `Button` with accessible disabled/loading focus behavior (`data-loading`, `aria-busy`).
  - `variant`: `"primary" | "secondary" | "danger" | "link" | "title-action" | "icon"`
  - `size`: `"default" | "sm" | "lg"`
  - `type`, `loading`, `disabled`, `onPress` / `onClick`
- **`wpButtonVariants(options)`** — Class helper for styling `h.a` links or `FileDrop` triggers as WordPress buttons.

```ts
import { WpButton } from "#ui/button"

WpButton(h, {
  type: "submit",
  variant: "primary",
  loading: model.saving
}).children(model.saving ? "Saving…" : "Save Changes")
```

### 3. Inputs & Form Controls (`#ui/input`)
- **`WpInput(h, options)`** — Wraps `@effect/ui-kit` `Input`.
  - `size`: `"regular"` (`25em`), `"small"` (`65px`), `"full"` (`100%`), `"login"` (`24px` `wp-login.php` input)
  - `mono`, `value`, `onUpdate` / `onInput`, `type`, `id`, `required`, `readOnly`, `disabled`
- **`WpTextarea(h, options)`**, **`WpSelect(h, options)`**, **`WpCheckbox(h, options)`**, **`WpFieldLabel(h, options)`**, **`WpDescription(h)`**

### 4. Classic Settings Form Tables (`#ui/form`)
- **`WpFormTable(h, { rows })`** — Classic `.form-table` directly on the `#f0f0f1` canvas (never inside a white card wrapper).
- **`WpFormRow(h, { label, htmlFor, control, description })`** — `200px` `<th scope="row">` + `<td>` + optional `.description`.
- **`WpSubmitRow(h)`** — `p.submit` row aligned beneath the form table.

```ts
import { WpFormTable, WpFormRow, WpSubmitRow } from "#ui/form"
import { WpInput } from "#ui/input"
import { WpButton } from "#ui/button"

WpFormTable(h, {
  rows: [
    WpFormRow(h, {
      label: "Site Title",
      htmlFor: "blogname",
      description: "Shown in the browser title bar and site header.",
      control: WpInput(h, {
        id: "blogname",
        size: "regular",
        value: model.title,
        onUpdate: ({ value }) => Msg.UpdatedTitle({ value })
      })
    })
  ]
})
```

### 5. Page Header, Notices & Badges (`#ui/page`)
- **`WpPageHeader(h, { title, count, action, trailing })`** — `23px` weight-400 `h1.wp-heading-inline`, optional count pill, optional `.page-title-action` button/link, and `<hr class="wp-header-end">` clearance.
- **`WpNotice(h, { tone, onDismiss, children })`** — `.notice` banner (`"info" | "success" | "warning" | "error"`) with 4px left border and optional dismiss button.
- **`WpBadge(h, { tone, pill, mono })`** — Status & shard badges (`"default" | "info" | "success" | "warning" | "error" | "shard"`).

### 6. Postboxes & Welcome Panel (`#ui/postbox`)
- **`WpPostbox(h, { title, icon, headerAction, padded, body, footer })`** — Classic `.postbox` with `36px` `.postbox-header` and `12px` `.inside` body.
- **`WpWelcomePanel(h, { title, subtitle, onDismiss, columns })`** — Dark `#1d2327` hero with white `RocketGhostMark` and 3-column action row.

### 7. List Tables (`#ui/list-table`)
- **`WpSubsubsub(h, { items })`** — Pipe-separated status/role filter links with optional `(count)`.
- **`WpSearchBox(h, { value, onInput, onSubmit, placeholder, buttonLabel })`** — Inline or form-submitting search box.
- **`WpTablenav(h, { bulkActions, bulkValue, onBulkChange, onBulkApply, filters, itemCount, pagination })`** — Bulk actions + Apply + filter dropdowns + italic item count + pagination controls.
- **`WpListTable(h, { columns, selectable, loading, empty, emptyMessage, rows })`** — `.widefat.striped` table that auto-renders matching `<thead>` and `<tfoot>` headers plus select-all checkboxes.
- **`WpRowActions(h, { items, alwaysVisible })`** — Hover-revealed pipe-separated row actions with semantic tones (`"default" | "success" | "warning" | "danger"`).

### 8. Navigation Tabs (`#ui/tabs`)
- **`WpNavTabs(h, { variant: "classic" | "inspector", items })`** — Upstream `.nav-tab-wrapper` + `.nav-tab-active` or Gutenberg/modal underline tabs.
- **`WpTabsRoot` / `WpTabsList` / `WpTabsTab` / `WpTabsPanel`** — Styled parts for `@effect/ui-kit` headless `Tabs`.

### 9. Modal Dialogs (`#ui/dialog`)
- **`WpDialog(h, { key, open, title, size, subheader, body, footer, onClose })`** — Wraps `@effect/ui-kit` `Dialog` with dimmed backdrop, sharp `#c3c4c7` `wp-admin` frame, accessible close button, and sizes `"sm" | "md" | "lg" | "xl"`.

### 10. Auth & Install Cards (`#ui/auth-card`)
- **`WpAuthCard(h, { variant: "login" | "install", notices, children, backToSite })`** — Centered `320px` (`login`) / `540px` (`install`) shell on `#f0f0f1` with the Rocket Ghost ink mark.

### 11. Notifications (`#ui/toaster`)
- **`WpToaster(h, { children })`** + **`toastSuccess` / `toastError` / `toastInfo`** — Wraps `@effect/ui-kit` `ToastProvider` + `ToasterRelay`.
