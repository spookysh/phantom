/**
 * Canonical WordPress 7.1.5 `wp-admin` + Spooky Rocket Ghost design tokens.
 * Mirrors `@theme` in `admin/src/styles/wp-admin.css` so TypeScript components,
 * variant helpers, and tests share a single source of truth.
 */
export const wpTokens = {
  colors: {
    canvas: "#f0f0f1",
    surface: "#ffffff",
    surfaceAlt: "#f6f7f7",
    surfaceSubtle: "#fafafa",
    chrome: "#1d2327",
    chromeHover: "#2c3338",
    chromeActiveBg: "#191e23",
    chromeMuted: "#a7aaad",
    blue: "#2271b1",
    blueHover: "#135e96",
    blueActive: "#0a4b78",
    blueFocus: "#3582c4",
    blueLink: "#72aee6",
    blueTintBg: "#f0f6fc",
    blueTintBorder: "#c5d9ed",
    border: "#c3c4c7",
    borderLight: "#dcdcde",
    inputBorder: "#8c8f94",
    text: "#3c434a",
    textSecondary: "#50575e",
    heading: "#1d2327",
    muted: "#646970",
    danger: "#d63638",
    dangerHover: "#b32d2e",
    dangerText: "#8a2424",
    dangerTintBg: "#fcf0f1",
    dangerTintBorder: "#f0b8bc",
    success: "#00a32a",
    successText: "#005c12",
    successTintBg: "#edfaef",
    successTintBorder: "#b8e6bf",
    warning: "#dba617",
    warningText: "#705300",
    warningTintBg: "#fcf9e8",
    warningTintBorder: "#f0db9b"
  },
  typography: {
    sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen-Sans, Ubuntu, Cantarell, "Helvetica Neue", sans-serif',
    editorSans: '"Manrope", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    editorMono: '"Fira Code", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    baseSize: "13px",
    headingInlineSize: "23px",
    postboxTitleSize: "14px",
    loginInputSize: "24px"
  },
  spacing: {
    adminBarHeight: "32px",
    sidebarWidth: "160px",
    sidebarCollapsedWidth: "36px",
    formTableThWidth: "200px",
    postboxHeaderHeight: "36px",
    postboxPaddingX: "12px",
    inputRegularWidth: "25em",
    inputSmallWidth: "65px",
    loginCardWidth: "320px",
    installCardWidth: "540px"
  },
  radii: {
    none: "0px",
    xs: "2px",
    sm: "3px",
    md: "4px",
    full: "9999px"
  },
  shadows: {
    card: "0 1px 1px rgba(0, 0, 0, 0.04)",
    authCard: "0 1px 3px rgba(0, 0, 0, 0.04)",
    dropdown: "0 3px 5px rgba(0, 0, 0, 0.2)",
    focusBlue: "0 0 0 1px #2271b1",
    focusPrimaryButton: "0 0 0 1px #fff, 0 0 0 3px #2271b1",
    focusSecondaryButton: "0 0 0 1px #3582c4"
  }
} as const

export type WpTokens = typeof wpTokens
