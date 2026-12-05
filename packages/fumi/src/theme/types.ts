export interface ThemeColorPreset {
  readonly slug: string
  readonly name: string
  readonly color: string
}

export interface ThemeGradientPreset {
  readonly slug: string
  readonly name: string
  readonly gradient: string
}

export interface ThemeFontSizePreset {
  readonly slug: string
  readonly name: string
  readonly size: string
  readonly fluid?: boolean | { readonly min?: string; readonly max?: string }
}

export interface ThemeFontFamilyPreset {
  readonly slug: string
  readonly name: string
  readonly fontFamily: string
}

export interface ThemeSpacingPreset {
  readonly slug: string
  readonly name: string
  readonly size: string
}

export interface ThemeJson {
  readonly $schema?: string
  readonly version: 2 | 3
  readonly settings?: Readonly<Record<string, unknown>>
  readonly styles?: Readonly<Record<string, unknown>>
  readonly templateParts?: ReadonlyArray<{
    readonly name: string
    readonly title: string
    readonly area: "header" | "footer" | "uncategorized"
  }>
  readonly customTemplates?: ReadonlyArray<{
    readonly name: string
    readonly title: string
    readonly postTypes?: ReadonlyArray<string>
  }>
}

export interface BlockPatternDefinition {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly categories: ReadonlyArray<string>
  readonly content: string
}

export interface FseThemeBundle {
  readonly slug: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly author: string
  readonly kind: "fumi_fse_block" | "fumi_hybrid"
  readonly screenshotUrl: string | null
  readonly themeJson: ThemeJson
  readonly templates: Readonly<Record<string, string>>
  readonly parts: Readonly<Record<string, string>>
  readonly patterns: ReadonlyArray<BlockPatternDefinition>
  readonly extraCss?: string
}
