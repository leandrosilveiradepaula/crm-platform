/**
 * Colors that the installed app needs outside CSS (web manifest, generated
 * icons, browser bar), where the semantic tokens cannot reach. They mirror
 * the light and dark page backgrounds of tokens.css.
 */
export const APP_INSTALL_COLORS = {
    background: '#ffffff',
    backgroundDark: '#0b1220',
    iconBackground: '#ffffff',
    iconLetter: '#0f172a',
} as const;
