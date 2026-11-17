// Le quattro illustrazioni decorative della Home, una per file in public/SVG (`<nome>.svg`, del proprietario).
export const ILLUSTRATION_NAMES = ['scadenze', 'fatture', 'crm', 'approvazioni'] as const;

export type IllustrationName = (typeof ILLUSTRATION_NAMES)[number];
