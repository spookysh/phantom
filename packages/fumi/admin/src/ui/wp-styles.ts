/**
 * Co-located Tailwind v4 style constants mirroring upstream WordPress 7.1.5 `wp-admin`
 * pixel metrics (buttons, inputs, `.wrap`, `.wp-heading-inline`, `.page-title-action`,
 * `.postbox`, `.widefat` list tables, `.form-table`, `.subsubsub`, `.tablenav`, `.notice`).
 *
 * Prefer composing the typed `@effect/ui` primitives from `#ui/*` (`WpButton`, `WpInput`,
 * `WpFormTable`, `WpPostbox`, `WpListTable`, `WpNotice`, `WpBadge`, `WpDialog`, `WpAuthCard`).
 */

export const wpStyles = {
  // Layout & Page Headers
  wrap: "mt-[10px] mr-[20px] mb-0 ml-[2px] pb-[65px]",
  headerRow: "mb-[12px] flex flex-wrap items-center gap-[8px]",
  headingInline:
    "m-0 pt-[9px] pr-[4px] pb-[4px] pl-0 text-[23px] font-normal leading-[1.3] text-[#1d2327]",
  pageTitleAction:
    "ml-[4px] inline-flex items-center gap-[6px] rounded-[2px] border border-[#2271b1] bg-[#f6f7f7] px-[8px] py-[4px] text-[13px] font-semibold leading-normal text-[#2271b1] no-underline transition-colors hover:border-[#0a4b78] hover:bg-[#f0f0f1] hover:text-[#0a4b78]",

  // Buttons (upstream wp-admin/css/buttons.css)
  button:
    "inline-flex min-h-[30px] items-center justify-center gap-[6px] rounded-[3px] border border-[#2271b1] bg-[#f6f7f7] px-[10px] py-0 text-[13px] font-normal leading-[2.15384615] text-[#2271b1] no-underline whitespace-nowrap transition-colors hover:border-[#0a4b78] hover:bg-[#f0f0f1] hover:text-[#0a4b78] focus:border-[#3582c4] focus:shadow-[0_0_0_1px_#3582c4] disabled:cursor-not-allowed disabled:opacity-55 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-55",
  buttonPrimary:
    "inline-flex min-h-[30px] items-center justify-center gap-[6px] rounded-[3px] border border-[#2271b1] bg-[#2271b1] px-[12px] py-0 text-[13px] font-normal leading-[2.15384615] text-white no-underline whitespace-nowrap transition-colors hover:border-[#135e96] hover:bg-[#135e96] focus:shadow-[0_0_0_1px_#fff,0_0_0_3px_#2271b1] disabled:cursor-not-allowed disabled:opacity-55 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-55",
  buttonDanger:
    "inline-flex min-h-[30px] items-center justify-center gap-[6px] rounded-[3px] border border-[#d63638] bg-[#d63638] px-[12px] py-0 text-[13px] font-normal leading-[2.15384615] text-white no-underline whitespace-nowrap transition-colors hover:border-[#b32d2e] hover:bg-[#b32d2e] disabled:cursor-not-allowed disabled:opacity-55 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-55",
  buttonSmall:
    "inline-flex min-h-[26px] items-center justify-center gap-[4px] rounded-[3px] border border-[#2271b1] bg-[#f6f7f7] px-[8px] py-0 text-[12px] leading-[2] text-[#2271b1] no-underline whitespace-nowrap hover:border-[#0a4b78] hover:bg-[#f0f0f1] hover:text-[#0a4b78] disabled:cursor-not-allowed disabled:opacity-55 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-55",

  // Form Inputs & Controls (upstream wp-admin/css/forms.css)
  input:
    "w-full min-h-[30px] rounded-[4px] border border-[#8c8f94] bg-white px-[8px] py-0 text-[14px] leading-[2] text-[#2c3338] shadow-none transition-[border-color,box-shadow] focus:border-[#2271b1] focus:shadow-[0_0_0_1px_#2271b1] focus:outline-none disabled:bg-[#f0f0f1] disabled:text-[#646970] data-[disabled]:bg-[#f0f0f1] data-[disabled]:text-[#646970]",
  inputRegular:
    "w-[25em] max-w-full min-h-[30px] rounded-[4px] border border-[#8c8f94] bg-white px-[8px] py-0 text-[14px] leading-[2] text-[#2c3338] shadow-none transition-[border-color,box-shadow] focus:border-[#2271b1] focus:shadow-[0_0_0_1px_#2271b1] focus:outline-none disabled:bg-[#f0f0f1] disabled:text-[#646970] data-[disabled]:bg-[#f0f0f1] data-[disabled]:text-[#646970]",
  inputSmall:
    "w-[65px] min-h-[30px] rounded-[4px] border border-[#8c8f94] bg-white px-[8px] py-0 text-[14px] leading-[2] text-[#2c3338] shadow-none transition-[border-color,box-shadow] focus:border-[#2271b1] focus:shadow-[0_0_0_1px_#2271b1] focus:outline-none disabled:bg-[#f0f0f1] disabled:text-[#646970] data-[disabled]:bg-[#f0f0f1] data-[disabled]:text-[#646970]",
  inputLogin:
    "min-h-[40px] w-full rounded-[4px] border border-[#8c8f94] bg-white px-[8px] py-[3px] text-[24px] leading-[1.333] text-[#2c3338] shadow-none transition-[border-color,box-shadow] focus:border-[#2271b1] focus:shadow-[0_0_0_1px_#2271b1] focus:outline-none disabled:bg-[#f0f0f1] disabled:text-[#646970]",
  textarea:
    "w-full rounded-[4px] border border-[#8c8f94] bg-white px-[8px] py-[6px] text-[14px] leading-[1.45] text-[#2c3338] shadow-none transition-[border-color,box-shadow] focus:border-[#2271b1] focus:shadow-[0_0_0_1px_#2271b1] focus:outline-none disabled:bg-[#f0f0f1] disabled:text-[#646970]",
  select:
    "min-h-[30px] rounded-[4px] border border-[#8c8f94] bg-white px-[8px] py-0 text-[13px] leading-[2] text-[#2c3338] focus:border-[#2271b1] focus:shadow-[0_0_0_1px_#2271b1] focus:outline-none disabled:bg-[#f0f0f1] disabled:text-[#646970]",
  description: "mt-[4px] mb-0 text-[13px] leading-[1.5] text-[#646970]",

  // Upstream .form-table (used directly on #f0f0f1 in Settings & Profile)
  formTable: "mt-[8px] w-full border-collapse",
  formTableTh:
    "w-[200px] pt-[20px] pr-[10px] pb-[20px] pl-0 text-left align-top text-[14px] font-semibold leading-[1.3] text-[#1d2327]",
  formTableTd: "px-[10px] py-[15px] align-middle leading-[1.3] text-[#3c434a]",

  // Postbox & Cards (upstream wp-admin/css/dashboard.css & common.css)
  card: "border border-[#c3c4c7] bg-white shadow-[0_1px_1px_rgba(0,0,0,0.04)]",
  postbox: "mb-[20px] border border-[#c3c4c7] bg-white shadow-[0_1px_1px_rgba(0,0,0,0.04)]",
  postboxHeader:
    "flex h-[36px] items-center justify-between border-b border-[#c3c4c7] px-[12px]",
  postboxTitle: "m-0 text-[14px] font-semibold leading-[1.4] text-[#1d2327]",
  postboxInside: "px-[12px] pt-[11px] pb-[12px]",

  // List Tables (upstream wp-admin/css/list-tables.css)
  subsubsub: "mt-[8px] mb-[4px] flex flex-wrap items-center gap-[6px] p-0 list-none text-[13px]",
  tablenav: "mt-[6px] mb-[8px] flex min-h-[30px] flex-wrap items-center justify-between gap-[8px]",
  widefat:
    "w-full border-collapse border border-[#c3c4c7] bg-white shadow-[0_1px_1px_rgba(0,0,0,0.04)]",
  widefatHeadTh:
    "border-b border-[#c3c4c7] bg-white px-[10px] py-[8px] text-left text-[14px] font-normal leading-[1.4] text-[#2c3338]",
  widefatFootTh:
    "border-t border-[#c3c4c7] bg-white px-[10px] py-[8px] text-left text-[14px] font-normal leading-[1.4] text-[#2c3338]",
  widefatTr: "group odd:bg-[#f6f7f7] even:bg-white",
  widefatTd: "px-[10px] py-[8px] align-top text-[13px] leading-[1.5em] text-[#50575e]",
  rowTitle: "text-[14px] font-semibold text-[#2271b1] no-underline hover:text-[#135e96]",
  rowActions:
    "mt-[2px] flex flex-wrap items-center gap-[5px] pt-[2px] text-[13px] leading-[1.4] opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-focus-within:opacity-100",

  // Notices (upstream .notice)
  noticeSuccess:
    "my-[12px] border border-[#c3c4c7] border-l-[4px] border-l-[#00a32a] bg-white px-[12px] py-[10px] text-[13px] leading-[1.5] text-[#1d2327] shadow-[0_1px_1px_rgba(0,0,0,0.04)]",
  noticeWarning:
    "my-[12px] border border-[#c3c4c7] border-l-[4px] border-l-[#dba617] bg-white px-[12px] py-[10px] text-[13px] leading-[1.5] text-[#1d2327] shadow-[0_1px_1px_rgba(0,0,0,0.04)]",
  noticeError:
    "my-[12px] border border-[#c3c4c7] border-l-[4px] border-l-[#d63638] bg-white px-[12px] py-[10px] text-[13px] leading-[1.5] text-[#8a2424] shadow-[0_1px_1px_rgba(0,0,0,0.04)]",
  noticeInfo:
    "my-[12px] border border-[#c3c4c7] border-l-[4px] border-l-[#72aee6] bg-white px-[12px] py-[10px] text-[13px] leading-[1.5] text-[#1d2327] shadow-[0_1px_1px_rgba(0,0,0,0.04)]",

  // Editor Canvas (Manrope + Fira Code)
  editorCanvas:
    "font-[var(--font-editor-sans)] text-[#1e1e1e] [&_code]:font-[var(--font-editor-mono)] [&_pre]:font-[var(--font-editor-mono)]"
} as const
