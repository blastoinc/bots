/** Warm Light. Ivory surfaces, dark ink and a coral accent. */
export const light = {
  "color-scheme": "light",
  "--blasto-bg": "#faf9f5",
  "--blasto-bg-sunken": "#f5f4ee",
  "--blasto-topbar-bg": "rgba(250,249,245,.8)",
  "--blasto-surface": "#ffffff",
  "--blasto-surface-raised": "#ffffff",
  "--blasto-surface-alt": "#f5f4ee",
  "--blasto-surface-hover": "rgba(20,20,19,.05)",
  "--blasto-surface-on": "rgba(20,20,19,.075)",
  "--blasto-ink": "#141413",
  "--blasto-muted": "#69665f",
  "--blasto-line": "rgba(20,20,19,.1)",
  "--blasto-line-strong": "rgba(20,20,19,.16)",
  "--blasto-accent": "#c6613f",
  "--blasto-accent-hover": "#b45534",
  "--blasto-accent-text": "#9a4424",
  "--blasto-accent-soft": "#f6e9e2",
  "--blasto-on-accent": "#ffffff",
  "--blasto-primary-fill": "#b45534",
  "--blasto-primary-fill-hover": "#9a4424",
  "--blasto-shadow-raised": "0 4px 20px rgba(20,20,19,.05)",
  "--blasto-shadow-overlay": "0 8px 32px rgba(20,20,19,.12)",
  "--bubble": "#efece2",
  "--soft": "#141413",
  "--reply": '400 17.5px/1.6 var(--serif)',
  "--reply-line": "transparent",
  "--reply-gap": "0",
  "--scrim": "rgba(20,20,19,.32)",
}
/** Focused Dark. Charcoal surfaces, warm light ink and hairlines between replies. */
export const dark: typeof light = {
  "color-scheme": "dark",
  "--blasto-bg": "#1a1a19",
  "--blasto-bg-sunken": "#141413",
  "--blasto-topbar-bg": "rgba(26,26,25,.85)",
  "--blasto-surface": "#262624",
  "--blasto-surface-raised": "#262624",
  "--blasto-surface-alt": "#141413",
  "--blasto-surface-hover": "rgba(239,236,230,.06)",
  "--blasto-surface-on": "rgba(239,236,230,.09)",
  "--blasto-ink": "#efece6",
  "--blasto-muted": "#a5a298",
  "--blasto-line": "rgba(239,236,230,.09)",
  "--blasto-line-strong": "rgba(239,236,230,.15)",
  "--blasto-accent": "#d97757",
  "--blasto-accent-hover": "#e38a6c",
  "--blasto-accent-text": "#e39474",
  "--blasto-accent-soft": "#3a2a23",
  "--blasto-on-accent": "#141413",
  "--blasto-primary-fill": "#d97757",
  "--blasto-primary-fill-hover": "#e38a6c",
  "--blasto-shadow-raised": "none",
  "--blasto-shadow-overlay": "0 12px 40px rgba(0,0,0,.35)",
  "--bubble": "#30302d",
  "--soft": "#d2cfc5",
  "--reply": "400 16px/1.6 var(--blasto-font-body)",
  "--reply-line": "var(--blasto-line)",
  "--reply-gap": "32px",
  "--scrim": "rgba(0,0,0,.5)",
}

const rules = (tokens: object) => Object.entries(tokens).map(([name, value]) => name + ":" + value).join(";")

/** Loads after /blasto-ui.css. System follows prefers-color-scheme until someone picks Light or Dark. */
export const themeStyle = `
:root{
 --sans:"Inter",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
 --serif:"Source Serif 4","Source Serif Pro",ui-serif,"Noto Serif",Georgia,serif;
 --blasto-font-body:var(--sans);--blasto-font-heading:var(--sans);--blasto-font-display:var(--serif)
}
:root,:root[data-theme=light]{${rules(light)}}
:root[data-theme=dark]{${rules(dark)}}
@media(prefers-color-scheme:dark){:root:not([data-theme=light]):not([data-theme=dark]){${rules(dark)}}}
:root,:root[data-theme],:root:not([data-theme=light]):not([data-theme=dark]){
 --blasto-surface-glass:var(--blasto-surface);--blasto-topbar-line:var(--blasto-line);
 --blasto-card-line:var(--blasto-line);--blasto-card-gradient:var(--blasto-surface);--blasto-canvas-gradient:var(--blasto-bg);
 --blasto-header-wash:var(--blasto-bg);--blasto-accent-strong:var(--blasto-accent);--blasto-focus:var(--blasto-accent);
 --blasto-blur-card:none;
 --blasto-shadow-card:none;--blasto-shadow-topbar:none;--blasto-shadow-primary:none;
 --blasto-info:var(--blasto-muted);--blasto-info-bg:var(--blasto-surface-hover);--blasto-info-border:var(--blasto-line);--blasto-info-text:var(--blasto-muted);
 --blasto-neutral:var(--blasto-muted);--blasto-neutral-bg:var(--blasto-surface-hover);--blasto-neutral-border:var(--blasto-line);--blasto-neutral-text:var(--blasto-muted)
}
:root[data-theme] body[data-module=bots][data-blasto-module]{
 --blasto-module-accent:var(--blasto-accent);--blasto-module-accent-text:var(--blasto-accent-text);
 --blasto-module-soft:var(--blasto-surface-on);--blasto-module-border:var(--blasto-line)
}
`
