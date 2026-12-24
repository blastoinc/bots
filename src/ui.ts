import { switcherHeader, switcherScript, switcherStyle } from "./app-switcher-ui.ts"
import { schedulesScript } from "./schedules_ui.ts"
import { aiKeysScript } from "./ai_keys_ui.ts"
import { trustDialog, trustScript } from "./trust_ui.ts"
import { helpDialog, helpScript } from "./help_ui.ts"
import { remoteDialogs, remoteScript } from "./remote_ui.ts"
import { fields } from "./storage_config.ts"
import { ATTACHMENT_POLICY } from "./attachments.ts"
import { labels } from "./database.ts"
import { actionScript, baseStyle, kitScript, navScript, navSheet, pageBody, pageHead, themeScript } from "./shell_ui.ts"
import { catalogs, translator } from "./i18n/messages.ts"
import type { Language } from "./i18n/languages.ts"
import { INTL_LOCALES } from "./i18n/locale-format.ts"
import { dateTimeOptions } from "./i18n/datetime.ts"

function switcher(lang: Language = "en") {
  const t = translator(lang)
  return `<select id="language" aria-label="${t("language")}">
<option lang="en" value="en" ${lang === "en" ? "selected" : ""}>English</option>
<option lang="es" value="es" ${lang === "es" ? "selected" : ""}>Español</option></select>`
}

// Browsers match only the last suffix, so .gz already covers .tar.gz.
const accept = Object.values(ATTACHMENT_POLICY.categories).flatMap(c => c.types.flatMap(x => x.extensions))
  .filter((x, i, all) => x.lastIndexOf(".") === 0 && all.indexOf(x) === i).join(",")

export function html(lang: Language = "en", urls: Record<string, string> = {}, hostname = "") {
  const t = translator(lang)
  return String.raw`<!doctype html>
<html lang="${lang}" dir="ltr">
${pageHead}
<style>
${baseStyle}
/* The canvas stays put. Only the conversation, the navigation and dialogs scroll. */
:root,:root[data-theme=light]{
 --main-h:calc(100dvh - var(--blasto-topbar-h) - env(safe-area-inset-top,0px));
 --blue:#2563eb;--rail:348px;
 --blasto-bg:#f7f8fa;--blasto-bg-sunken:#f4f5f7;--blasto-surface:#fff;--blasto-surface-raised:#fff;
 --blasto-surface-alt:#fbfbfc;--blasto-surface-hover:#f4f5f7;--blasto-surface-glass:#fbfbfc;
 --blasto-topbar-bg:#fff;--blasto-ink:#111827;--blasto-muted:#6b7280;--blasto-line:#e7e9ee;
 --blasto-line-strong:#dfe2e8;--blasto-card-line:#e7e9ee;--blasto-topbar-line:#e7e9ee;
 --blasto-accent:#6d28d9;--blasto-accent-strong:#6d28d9;--blasto-accent-hover:#5b21b6;
 --blasto-accent-soft:#f3effe;--blasto-accent-text:#6d28d9;--blasto-on-accent:#fff;
 --blasto-module-accent:#6d28d9;--blasto-module-soft:#f3effe;--blasto-module-accent-text:#6d28d9;
 --blasto-canvas-gradient:#f7f8fa;--blasto-header-wash:#fff;--blasto-primary-fill:#6d28d9;
 --blasto-primary-fill-hover:#5b21b6;--blasto-shadow-card:0 1px 2px rgba(17,24,39,.04);
 --blasto-shadow-raised:0 6px 24px rgba(17,24,39,.07),0 1px 2px rgba(17,24,39,.04);
 --good:#059669;--warn:#b45309;--bad:#b42318
}
:root[data-theme=dark]{
 --blue:#60a5fa;--blasto-bg:#0b0c10;--blasto-bg-sunken:#15161e;--blasto-surface:#15161e;
 --blasto-surface-raised:#1b1c26;--blasto-surface-alt:#101117;--blasto-surface-hover:#1b1c26;
 --blasto-surface-glass:#101117;--blasto-topbar-bg:#101117;--blasto-ink:#e7e8ee;--blasto-muted:#8b8fa3;
 --blasto-line:#23242f;--blasto-line-strong:#2c2e3b;--blasto-card-line:#23242f;--blasto-topbar-line:#23242f;
 --blasto-accent:#8b7cf6;--blasto-accent-strong:#8b7cf6;--blasto-accent-hover:#a99bff;
 --blasto-accent-soft:#1c1a2e;--blasto-accent-text:#a99bff;--blasto-on-accent:#0b0c10;
 --blasto-module-accent:#8b7cf6;--blasto-module-soft:#1c1a2e;--blasto-module-accent-text:#a99bff;
 --blasto-canvas-gradient:#0b0c10;--blasto-header-wash:#101117;--blasto-primary-fill:#8b7cf6;
 --blasto-primary-fill-hover:#a99bff;--blasto-shadow-card:none;
 --blasto-shadow-raised:0 0 0 3px rgba(139,124,246,.06);
 --good:#34d399;--warn:#fbbf24;--bad:#fb7185
}
@media(prefers-color-scheme:dark){
 :root:not([data-theme=light]){
  --blue:#60a5fa;--blasto-bg:#0b0c10;--blasto-bg-sunken:#15161e;--blasto-surface:#15161e;
  --blasto-surface-raised:#1b1c26;--blasto-surface-alt:#101117;--blasto-surface-hover:#1b1c26;
  --blasto-surface-glass:#101117;--blasto-topbar-bg:#101117;--blasto-ink:#e7e8ee;--blasto-muted:#8b8fa3;
  --blasto-line:#23242f;--blasto-line-strong:#2c2e3b;--blasto-card-line:#23242f;--blasto-topbar-line:#23242f;
  --blasto-accent:#8b7cf6;--blasto-accent-strong:#8b7cf6;--blasto-accent-hover:#a99bff;
  --blasto-accent-soft:#1c1a2e;--blasto-accent-text:#a99bff;--blasto-on-accent:#0b0c10;
  --blasto-module-accent:#8b7cf6;--blasto-module-soft:#1c1a2e;--blasto-module-accent-text:#a99bff;
  --blasto-canvas-gradient:#0b0c10;--blasto-header-wash:#101117;--blasto-primary-fill:#8b7cf6;
  --blasto-primary-fill-hover:#a99bff;--blasto-shadow-card:none;
  --blasto-shadow-raised:0 0 0 3px rgba(139,124,246,.06);
  --good:#34d399;--warn:#fbbf24;--bad:#fb7185
 }
}
html,body{background:var(--blasto-bg);color:var(--blasto-ink)}
header,.row,main,form,.stack{display:flex;gap:10px}
header,.row{align-items:center}
strong,h2{font-family:var(--blasto-font-heading);font-size:18px;margin:0 auto 0 0}
h3{font-family:var(--blasto-font-heading);font-size:16px;margin:0}
hr{width:100%;border:0;border-top:1px solid var(--line)}
main{height:var(--main-h);gap:0;background:var(--blasto-bg)}
#nav,aside{padding:16px 14px 12px;width:var(--rail);overflow:auto;background:var(--blasto-surface-alt);border-right:1px solid var(--line);display:flex;flex-direction:column}
#nav[hidden],#settingsNav[hidden]{display:none}
aside{width:min(360px,36%);border-right:0;border-left:1px solid var(--line);background:var(--blasto-surface)}
.stack,form{flex-direction:column}
form>*,.stack>*{min-width:0}
.row>button,.row>.button{flex-shrink:0;max-width:100%}
.row>h2,.row>strong{flex:1 1 0;min-width:0}
input:not([type=checkbox]),textarea,select{width:100%}
textarea{resize:vertical}
small,label,.note,p{color:var(--muted);font-size:13px}
label input:not([type=checkbox]),label textarea,label select{display:block;margin-top:6px}
label:has(>input[type=checkbox]){display:flex;align-items:center;gap:10px;min-height:44px;color:var(--ink);cursor:pointer}
label:has(>input[type=checkbox])>input{flex:none}
small{display:block}
section{flex:1;min-width:0;padding:0;background:var(--blasto-surface);display:flex;flex-direction:column}
#chatPane{min-height:0}
#titleRow,#vibe,#live{padding:14px 28px 0}
#titleRow{min-height:68px;border-bottom:1px solid var(--line);padding-bottom:12px}
#log{flex:1;overflow:auto;padding:24px 28px 10px}
.thinking{color:var(--blasto-accent-text);padding:0 28px}
.thinking .step{display:flex;align-items:center;gap:9px;font-size:13.5px}
.thinking .spin{width:14px;height:14px;border-radius:50%;border:2px solid var(--blasto-accent-soft);border-top-color:var(--blue);flex:none}
nav .nav-item{font-size:13.5px;min-height:44px;margin:2px 0;justify-content:flex-start;text-align:left;border-color:transparent;background:transparent;box-shadow:none}
nav .nav-item small{font-weight:400}
nav label,nav select{margin-bottom:8px}
nav p,.nav-group{margin:14px 8px 6px;font-size:11.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.nav-tools{display:flex;gap:8px;margin:10px 0}
.nav-tools input{flex:1;min-height:38px;border-radius:10px}
#newChat{width:38px;min-width:38px;padding:0;border-radius:10px;background:var(--blasto-ink);color:var(--blasto-bg);border-color:transparent}
.filters{display:flex;flex-wrap:wrap;gap:4px;margin:8px 0}
.filters button{min-height:28px;padding:0 10px;border-radius:999px;border-color:transparent;background:transparent;color:var(--muted);font-size:12.5px;font-weight:500}
.filters button[aria-pressed=true]{background:var(--blasto-bg-sunken);color:var(--ink)}
#navList{flex:1;overflow:auto;min-height:0}
.railfoot{display:flex;align-items:center;gap:9px;margin-top:8px;padding-top:10px;border-top:1px solid var(--line)}
.railfoot #settings{flex:1;justify-content:flex-start}
.bubble{max-width:min(780px,92%);width:fit-content;margin:0 0 18px;padding:12px 16px;white-space:pre-wrap;background:var(--blasto-bg-sunken);border:1px solid transparent;border-radius:14px;box-shadow:none}
.bubble.bot,.bubble.handoff{background:transparent;border-color:transparent;padding-left:0;max-width:min(780px,100%)}
.bubble form{margin-top:10px;white-space:normal}
.user{margin-left:auto;background:var(--blasto-bg-sunken);border-color:transparent}
.badge{display:inline-block;max-width:100%;padding:2px 10px;background:var(--blasto-info-bg);color:var(--blue);border:1px solid var(--blasto-info-border);border-radius:var(--blasto-radius-pill);font-size:12px}
.badge.warn{background:var(--blasto-danger-bg);color:var(--bad);border-color:var(--blasto-danger-border)}
.waitlist-row{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-start;padding:10px 0;border-bottom:1px solid var(--line)}
.waitlist-row>div{flex:1 1 12em;min-width:0}
.waitlist-row input{margin-top:4px}
.license{border:1px solid var(--line);border-radius:14px;padding:14px;margin-top:14px}
.license .row{flex-wrap:wrap}
.tint{--tint:var(--light);--edge:var(--light-edge);--name:var(--light-name);background:var(--tint);border-color:var(--edge)}
:root[data-theme=dark] .tint{--tint:var(--dark);--edge:var(--dark-edge);--name:var(--dark-name)}
@media(prefers-color-scheme:dark){:root:not([data-theme=light]) .tint{--tint:var(--dark);--edge:var(--dark-edge);--name:var(--dark-name)}}
.tint>b{color:var(--name)}
.handoff{border-left:3px solid var(--blue);padding-left:12px}
.icon{width:26px;height:26px;border-radius:7px;object-fit:cover;vertical-align:middle;flex-shrink:0}
.icon.big{width:56px;height:56px;border-radius:14px}
.bubble .icon{margin-right:8px}
.icons{display:flex;flex-shrink:0}
.icons .icon+.icon{margin-left:-12px}
.item{display:flex;align-items:center;border-radius:10px}
.item [data-open]{flex:1 1 0;gap:9px;border-radius:10px}
.item [data-open].selected,.item [data-open][aria-current=page]{background:var(--blasto-surface);box-shadow:0 0 0 1px var(--line),var(--blasto-shadow-card);position:relative}
.item [data-open].selected:before,.item [data-open][aria-current=page]:before{content:"";position:absolute;left:0;top:10px;bottom:10px;width:3px;border-radius:3px;background:var(--blasto-accent)}
.item [data-pin]{flex:none;min-width:44px;padding:6px;background:none;border-color:transparent;opacity:.55}
.item [data-pin]:hover,.item [data-pin]:focus-visible,.item [data-pin][aria-pressed=true]{opacity:1}
.bubble small{margin-top:6px}
.reply{min-height:44px;margin-bottom:-10px;border:0;background:none;padding:4px 0 0;font-size:13px;color:var(--blue)}
.unread{margin-left:auto;padding:1px 7px;border-radius:20px;background:var(--blasto-accent-strong);color:var(--blasto-on-accent);font-size:11px;font-weight:600;flex-shrink:0}
.unread:empty{display:none}
.reply .unread{margin-left:6px}
.wrap,.bar{flex-wrap:wrap}
.bar select{width:auto;max-width:100%}
.bar button,.bar select{padding:5px 12px;font-size:13px}
#replies button{max-width:100%}
.selected:not(.nav-item),[aria-pressed=true]:not([data-pin],.theme-segmented>*,.segmented>*,.filters>*){background:var(--blasto-accent-soft);color:var(--blasto-accent-text);border-color:var(--blasto-accent)}
#panel .bubble{max-width:100%}
.note{margin:14px 0;text-align:center}
dialog{width:min(480px,calc(100vw - 24px));max-width:none;max-height:calc(100dvh - 24px);overflow:auto;padding:22px;background:var(--blasto-surface-raised);color:var(--ink);border:1px solid var(--line);border-radius:var(--blasto-radius-lg);box-shadow:var(--blasto-shadow-overlay)}
dialog.wide{width:min(700px,calc(100vw - 24px))}
.wide form,.wide fieldset{padding:12px;border:1px solid var(--line);border-radius:var(--blasto-radius-md);min-width:0}
.wide .row{flex-wrap:wrap}
.wide .row select,.wide .row input:not([type=checkbox]){flex:1;min-width:120px}
.wide progress{width:100%;accent-color:var(--accent)}
summary{min-height:44px;padding:10px 0;cursor:pointer;color:var(--blasto-accent-text)}
.wide legend{font-weight:600}
dialog section{padding:0}
dialog::backdrop{background:#14131a8c}
.actions{flex-wrap:wrap}
dialog>form>.actions,aside>form>.actions{position:sticky;bottom:0;margin:0 -22px -22px;padding:12px 22px;background:var(--blasto-surface-raised);border-top:1px solid var(--line);z-index:1}
aside>form>.actions{margin:0 -18px;padding:12px 18px}
.appearance{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px}
.appearance .theme-segmented{flex:1 1 230px}
.checklist{display:grid;grid-template-columns:1fr auto;align-items:center;gap:12px}
.checklist small{text-transform:capitalize}
.checklist .complete{color:var(--good)}
.checklist .pending{color:var(--warn)}
#source .row{flex-wrap:wrap}#results{white-space:pre-wrap;max-height:32vh;overflow:auto;font-size:14px}
#browser{width:min(680px,50%)}
#browser .row,#browser form{margin-bottom:10px}
#frame{display:block;width:100%;border:1px solid var(--line);border-radius:10px}
#frame.human{border-color:var(--accent);cursor:crosshair}
#snapshot{max-height:160px;overflow:auto;white-space:pre-wrap}
#snapshot:empty{display:none}
.chip button{min-width:44px;min-height:36px;border:0;background:none;padding:0}
.dropping #composer{outline:2px dashed var(--accent);outline-offset:6px;border-radius:18px}
.files{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.file{display:flex;flex-wrap:wrap;align-items:center;gap:8px;max-width:100%;padding:8px 10px;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:10px;text-decoration:none;font-size:13px}
.file img{max-width:min(220px,100%);max-height:160px;border-radius:7px}
.file small{margin:0}
#composer,#setupChat{margin:8px 28px 22px;padding:14px 14px 10px;border:1px solid var(--blasto-line-strong);border-radius:18px;background:var(--blasto-surface);box-shadow:var(--blasto-shadow-raised)}
#composer textarea,#setupChat input{border:0;background:transparent;box-shadow:none;padding:4px 6px}
#contextMeter{position:relative;font-size:13px;color:var(--muted)}
#contextMeter summary{color:inherit}
.tech>summary{width:fit-content;min-height:28px;padding:5px 0;font-size:12px;font-weight:400;color:var(--muted)}
.note .tech>summary{margin:auto}
#contextDetails{position:absolute;bottom:44px;left:0;width:max-content;max-width:min(80vw,320px);padding:10px 12px;background:var(--blasto-surface-raised);border:1px solid var(--line);border-radius:10px;box-shadow:var(--blasto-shadow-raised);z-index:1}
#log .card{max-width:640px;margin:14px 0;border:1px solid var(--line);border-radius:14px;padding:14px;background:var(--blasto-surface)}
.limited{max-width:560px}
.diskBar{height:8px;margin:6px 0;background:var(--line);border-radius:8px;overflow:hidden}
.diskBar div{height:100%;background:var(--good)}
.low .diskBar div{background:var(--bad)}
#settingsNav{width:260px;flex:none;padding:18px 12px;background:var(--blasto-surface-alt);border-right:1px solid var(--line);overflow:auto}
#settingsNav h2{padding:0 10px 14px;font-size:20px}
#settingsNav .back{justify-content:flex-start;border:0;background:none;color:var(--muted);padding:4px 10px 14px}
#settingsNav .slabel{font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);padding:16px 10px 6px}
#settingsHome{padding:8px 0}
#settingsHome .sect{margin-top:18px;border:1px solid var(--line);border-radius:14px;overflow:hidden;background:var(--blasto-surface)}
#settingsHome .sect h3{padding:14px 18px;border-bottom:1px solid var(--line)}
#settingsHome .sect .pad{padding:14px 18px}
#navSheet nav{width:auto;padding:0;border:0;background:none;overflow:visible}
#navSheet .nav-item{min-height:48px;font-size:15px}
#sheetTools{margin-top:16px;padding-top:16px;border-top:1px solid var(--line)}
#settingsGear{width:36px;min-width:36px;padding:0}
@media(max-width:1023px){#nav,aside{width:min(340px,42vw)}#settingsNav{width:220px}}
@media(max-width:767px){
 main>section{padding:0 max(0px,env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) max(0px,env(safe-area-inset-left))}
 #title{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
 #titleRow{flex-wrap:wrap;padding:12px}
 #log,.thinking{padding-left:12px;padding-right:12px}
 #composer,#setupChat{margin:8px 12px 16px}
 aside,#browser{position:fixed;inset:calc(var(--blasto-topbar-h) + env(safe-area-inset-top,0px)) 0 0;width:auto;background:var(--blasto-surface-raised);z-index:90;padding-bottom:calc(18px + env(safe-area-inset-bottom))}
 #settingsNav{width:100%;border-right:0;border-bottom:1px solid var(--line);max-height:38vh}
 main{flex-direction:column}
 .bubble{max-width:94%}
 dialog{padding:16px}
 dialog>form>.actions{margin:0 -16px -16px;padding:12px 16px}
}
@media(max-width:639px){
 .tech>summary{min-height:44px;padding:13px 0}
 .item [data-pin],.icon-btn{min-width:44px}
 .row{flex-wrap:wrap}
 .row>:is(input:not([type=checkbox]),select,label){flex:1 1 140px}
 .row>textarea{flex:1 1 90px}
 #composer{position:relative}
 #contextMeter{position:static}
 #contextDetails{right:0;bottom:56px;width:auto;max-width:none}
 #composer .bar select{flex:1 1 130px}
 .actions>button{flex:1 1 130px}
 .actions>.form-status{flex-basis:100%}
 .stackable{flex-direction:column;align-items:stretch}
}
${switcherStyle}
</style></head>
${pageBody}
<header class="blasto-topbar">${switcherHeader(lang, urls, hostname)}<span id="topTitle" class="topbar-title" aria-hidden="true"></span>
<button type="button" class="icon-btn" id="account" aria-controls="navSheet" aria-label="${t("account")}"><svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="11" cy="8" r="4"/><path d="M3.5 19a7.5 7.5 0 0 1 15 0"/></svg></button>
<button type="button" class="icon-btn" id="menu" aria-controls="navSheet" aria-label="${t("menu")}"><svg width="22" height="22" viewBox="0 0 22 22" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 6h16M3 11h16M3 16h16"/></svg></button>
<nav class="blasto-topbar-nav"><div id="headerActions" class="headerActions"><button id="helpOpen" aria-label="${t("helpOpen")}">? <span>${t("helpOpen")}</span></button>${switcher(lang)}<div data-blasto-theme-control></div><button type="button" class="icon-btn" id="settingsGear" aria-label="${t("settings")}" title="${t("settings")}"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg></button></div></nav>
<button id="logout">${t("logout")}</button></header>
${navSheet(t)}
<main>
<nav id="nav"></nav>
<nav id="settingsNav" hidden aria-label="${t("settings")}"></nav>
<section class="stack" id="chatPane">
<div class="row" id="titleRow"><span id="avatar"></span><h2 id="title"></h2><button id="liveBrowser" hidden>${t("browser")}</button><button id="edit" hidden></button></div>
<div class="row wrap" id="vibe" hidden>
<button id="pick">${t("linkVibe")}</button><button id="createVibe">${t("createVibe")}</button>
<small id="context"></small></div>
<div id="live" hidden></div>
<div id="log"></div>
<div id="thinking" class="thinking" hidden><div class="step"><span class="spin" aria-hidden="true"></span><span id="thinkingLabel">${t("thinking")}</span></div></div>
<form id="setupChat" hidden>
<div id="replies" class="row wrap"></div>
<div class="row"><input id="reply" required autocomplete="off" aria-label="${t("reply")}"><button class="primary">${t("send")}</button></div>
</form>
<form id="composer" hidden>
<div id="voiceBar" class="row bar" hidden><button type="button" id="mic">${t("speak")}</button>
<select id="voiceModel" aria-label="${t("voiceModel")}"></select>
<label id="aloudLabel"><input type="checkbox" id="aloud" checked> ${t("readAloud")}</label></div>
<div id="attachments" class="row wrap" hidden></div><small id="uploadStatus" role="status"></small>
<div class="row"><input type="file" id="fileInput" multiple hidden accept="${accept}">
<button type="button" id="attach" aria-label="${t("attachFiles")}" title="${t("attachFiles")}">📎</button>
<textarea rows="2" id="draft" placeholder="${t("message")}"></textarea><button id="send" class="primary">${t("send")}</button>
</div>
<div class="row bar" id="modelBar"><select id="model" aria-label="${t("modelLabel")}"></select>
<select id="speedMode" aria-label="${t("speedMode")}"></select>
<details id="contextMeter"><summary id="contextLabel">${t("details")}</summary><div id="contextDetails"><small id="modelInfo"></small><small id="voiceInfo" hidden></small><div id="contextUsage"></div></div></details>
<button type="button" id="dryDraft" hidden></button><button type="button" id="voice" aria-pressed="false">${t("voiceMode")}</button></div>
</form>
</section>
<aside hidden id="panel"></aside>
<aside hidden id="browser" aria-label="${t("browser")}">
<div class="row"><h2>${t("browser")}</h2><button id="closeBrowser" class="icon-btn" aria-label="${t("close")}">✕</button></div>
<div class="row wrap"><span id="controlStatus" class="badge" role="status">Connecting…</span><button id="control" class="primary">Take control</button></div>
<form id="addressBar"><div class="row">
<button type="button" data-browser="back" aria-label="Back">←</button><button type="button" data-browser="forward" aria-label="Forward">→</button><button type="button" data-browser="reload" aria-label="Reload">↻</button>
<input id="address" required autocomplete="off" aria-label="Address"><button class="primary">Go</button>
</div></form>
<img id="frame" hidden tabindex="0" draggable="false" alt="Live browser viewport">
<small id="browserNote"></small>
<p>QUICK ACTION</p>
<form id="quickAction"><div class="row">
<select id="quick" aria-label="Browser action"><option>navigate</option><option>click</option><option>type</option><option>key</option><option>scroll</option><option>screenshot</option><option>dom_snapshot</option></select>
<input id="quickValue" autocomplete="off" placeholder="URL, x,y, text, key or distance" aria-label="Action value"><button>Run</button>
</div></form>
<pre id="snapshot"></pre>
<p>ACTION LOG</p><div id="actions"></div>
<hr><button id="endBrowser">End session</button>
</aside>
</main>
${remoteDialogs}
${helpDialog}
${trustDialog}
<dialog id="modal"></dialog>
<dialog id="aiKeysDialog" class="wide" aria-label="${t("aiKeys")}"></dialog>
${kitScript}
<script>
const catalogs=${JSON.stringify(catalogs).replaceAll("<", "\\u003c")}
let strings=catalogs[document.documentElement.lang]
function t(key,vars={}){
  return strings[key].replace(/{{(\w+)}}/g,(_,name)=>vars[name])
}
const locales=${JSON.stringify(INTL_LOCALES)}
let clock
function formatDateTime(value){
  const date=new Date(value??NaN)
  return Number.isFinite(date.getTime())?clock.format(date):''
}
function applyLanguage(lang){
  document.documentElement.lang=lang
  document.documentElement.dir='ltr'
  strings=catalogs[lang]
  clock=new Intl.DateTimeFormat(locales[lang],${JSON.stringify(dateTimeOptions)})
  $('language').value=lang
  $('liveBrowser').textContent=$('browser').ariaLabel=$('browser').querySelector('h2').textContent=t('browser')
  $('pick').textContent=t('linkVibe')
  $('createVibe').textContent=t('createVibe')
  $('voice').textContent=t('voiceMode')
  $('model').ariaLabel=t('modelLabel')
  $('speedMode').ariaLabel=t('speedMode')
  $('aiKeysDialog').ariaLabel=t('aiKeys')
  $('voiceModel').ariaLabel=t('voiceModel')
  $('aloudLabel').lastChild.textContent=' '+t('readAloud')
  $('mic').textContent=!Recognition?t('speechUnavailable'):listening?t('stop'):t('speak')
  $('language').ariaLabel=t('language')
  $('helpOpen').ariaLabel=$('helpOpen').querySelector('span').textContent=t('helpOpen')
  $('menu').ariaLabel=$('sheetTitle').textContent=t('menu')
  $('account').ariaLabel=t('account')
  $('settingsGear').ariaLabel=$('settingsGear').title=t('settings')
  $('settingsNav').ariaLabel=t('settings')
  $('logout').textContent=t('logout')
  $('sheetClose').ariaLabel=$('closeBrowser').ariaLabel=t('close')
  appearance.localize()
  $('reply').ariaLabel=t('reply')
  $('thinkingLabel').textContent=t('thinking')
  $('contextLabel').textContent=t('details')
  $('draft').placeholder=t('message')
  $('attach').ariaLabel=$('attach').title=t('attachFiles')
  drawFiles()
  $('send').textContent=$('setupChat').querySelector('button.primary').textContent=t('send')
}
const $=id=>document.getElementById(id)
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
// Technical detail stays reachable, but closed until someone asks for it.
const tech=text=>text?'<details class="tech"><summary>'+t('details')+'</summary><small>'+esc(text)+'</small></details>':''
let browserId,browserTimer,browserVersion=0,human=false,viewport,queue=Promise.resolve(),typed='',typeTimer,wheel,wheelTimer
let state,current,room,timer,version=0,last='',newest='',voice=false,listening,inSettings=false,navQuery='',navFilter='all',parkedFrom=''
const uploads=${JSON.stringify(ATTACHMENT_POLICY)}
let pending=[],usageSeen=''
const iconSrc=x=>x.src||'/api/storage/objects/'+encodeURIComponent(x.id)
const icon=(bot,cls='')=>bot?.icon?'<img class="icon '+cls+'" alt="" src="'+esc(iconSrc(bot.icon))+'">':''
const icons=x=>x?.members?'<span class="icons">'+x.members.slice(0,3).map(id=>icon(state.bots.find(b=>b.id===id))).join('')+'</span>':icon(x)
const statusLabel=m=>m.status==='offline'?t('aiOffline'):m.status==='online'?t('aiOnline'):''
const modeLabel=mode=>t(({standard:'modeStandard',fast:'modeFast',speed:'modeSpeed',deep:'tierDeep'})[mode]||'modeStandard')
function info(m){
  if(m.model==='auto')return [t('autoRouter'),modeLabel(m.speed)].join(' · ')
  const name=m.name&&m.name!==m.model?m.name+' ('+m.model+')':m.model
  return [m.provider,name,m.family==='Custom'?t('customModel'):m.family,modeLabel(m.speed),statusLabel(m)].filter(Boolean).join(' · ')
}
// Two providers can serve the same model, so a choice is identified by both.
const modelKey=m=>m.provider?m.provider+'|'+m.model:m.model
function modelOptions(){
  const configured=state.core_models.filter(m=>m.allowed)
  return [...state.models.filter(m=>m.allowed&&!configured.some(x=>x.model===m.model)),...configured]
}
const pickedModel=()=>modelOptions().find(m=>modelKey(m)===$('model').value)||state.models[0]
// The composer names each choice. Settings also shows the model ID, family and speed.
const shortInfo=m=>[m.provider,m.name||m.model,statusLabel(m)].filter(Boolean).join(' · ')
const options=(models,value,label=info)=>models.map(m=>'<option value="'+esc(modelKey(m))+'" '+(modelKey(m)===value?'selected':'')+'>'+
  esc(m.model==='auto'?[m.provider,t('auto'),statusLabel(m)].filter(Boolean).join(' · '):label(m))+'</option>').join('')
function speedOptions(value,modes=state.speed_modes,inherit=t('inheritSpeed')){
  return '<option value="">'+esc(inherit)+'</option>'+modes.map(mode=>
    '<option value="'+esc(mode)+'" '+(mode===value?'selected':'')+'>'+esc(modeLabel(mode))+'</option>').join('')
}
const unreadText=id=>{
  const n=state.unread.threads[id]||state.unread.replies[id]
  return n>99?'99+':n||''
}
const pill=id=>'<span class="unread" title="'+t('unread')+'" data-unread="'+id+'">'+unreadText(id)+'</span>'
async function appBadge(n){
  try{
    if(n)await navigator.setAppBadge?.(n)
    else await navigator.clearAppBadge?.()
  }catch{}
}
function badges(unread){
  const changed=JSON.stringify(state.unread)!==JSON.stringify(unread)
  state.unread=unread
  document.querySelectorAll('[data-unread]').forEach(el=>el.textContent=unreadText(el.dataset.unread))
  document.title=(unread.total?'('+unread.total+') ':'')+'Blasto Bots'
  appBadge(unread.total)
  if(changed&&navFilter==='unread'&&$('navList'))drawNavList()
}
// Mark the open conversation or reply thread as read, unless the tab is in the background.
async function viewed(unread,parent){
  const count=parent?unread.replies[parent]:unread.threads[current.id]
  if(count&&!document.hidden)
    unread=(await api('threads/'+current.id+'/read','POST',parent?{parent_id:parent}:{})).unread
  badges(unread)
}
// Views without a conversation still keep badges current.
async function watch(v){
  try{
    const unread=await api('state/unread')
    if(v===version)badges(unread)
    connection()
  }catch(error){
    if(v===version)connection(error)
  }finally{
    if(v===version)timer=setTimeout(()=>watch(v),6000)
  }
}
${actionScript}
${navScript}
onAction($('logout'),'signOut',async()=>{
  if(!leaveForms())return CANCELLED
  const {logout_url}=await api('logout','POST')
  appSwitch.clear()
  helpCenter.identify(null)
  location.replace(logout_url||'/')
},{toast:false,errorBox:document.createElement('div')})
async function api(path,method='GET',data){
  // The browser sets the multipart boundary for uploads.
  const upload=data instanceof FormData
  const headers={...(!upload&&{'Content-Type':'application/json'}),'Accept-Language':navigator.languages?.join(',')||navigator.language}
  const res=await fetch('/api/'+path,{method,headers,body:upload?data:JSON.stringify(data)})
  if(res.status===402){appSwitch.clear();location.replace('/')}
  if(path==='state/unread'&&res.ok)appSwitch.revision(res.headers.get('X-Blasto-Switcher-Revision'))
  const result=await res.json()
  if(res.status===401&&!result.code){appSwitch.clear();location.replace('/')}
  if(res.status===409&&result.code==='approval_required'&&result.approval?.status==='pending'&&
     method==='POST'&&!data?.dry_run&&!data?.approval_id&&!path.startsWith('trust/')){
    if(await guardrails.confirmAction(result.approval))return api(path,method,{...data,approval_id:result.approval.id})
    throw Error(t('trust_cancelled'))
  }
  if(!res.ok)throw Object.assign(Error(result.error?.message||result.error||res.status),{status:res.status})
  return result
}
function displayRole(bot){
  if(bot.id==='chief'&&bot.role===catalogs.en.chiefRole)return t('chiefRole')
  if(bot.id==='engineer'&&bot.role===catalogs.en.engineerRole)return t('engineerRole')
  return bot.role
}
function switcher(shared){
  return '<select id="workspace" aria-label="Workspace"><option>Personal Workspace</option><option '+(shared?'selected':'')+'>Shared Spaces</option></select>'
}
function bindSwitcher(){
  $('workspace').onchange=e=>{
    if(!leaveForms()){e.target.selectedIndex=1-e.target.selectedIndex;return}
    return e.target.selectedIndex?spaces():load(null)
  }
  $('vibeActivity').onclick=vibe
  navItems()
}
function badge(bot){
  return '<small class="badge">'+(bot.visibility_scope==='system_wide'?'System-Wide':'Workspace')+'</small>'
}
function botQuery(id=$('viewAs')?.value){
  return id?'?bot_id='+encodeURIComponent(id):''
}
async function spaces(id,botId=$('viewAs')?.value){
  clearTimeout(timer)
  const v=++version
  const nav=$('nav')
  nav.setAttribute('aria-busy','true')
  let items
  try{({spaces:items}=await api('spaces'+botQuery(botId)))}
  finally{nav.removeAttribute('aria-busy')}
  if(version!==v)return
  current=items.find(x=>x.id===id)||items[0]
  room=null
  last=newest=''
  hush()
  closeBrowser()
  $('avatar').textContent=''
  $('liveBrowser').hidden=$('vibe').hidden=$('modelBar').hidden=$('voiceBar').hidden=true
  $('nav').innerHTML=switcher(true)+'<label>View as<select id="viewAs"><option value="">Human · '+esc(state.user_id)+'</option>'+
    state.bots.map(b=>'<option value="'+b.id+'" '+(botId===b.id?'selected':'')+'>Bot · '+esc(b.name)+'</option>').join('')+
    '</select></label><p>SHARED SPACES</p>'+items.map(x=>
    '<button data-space="'+x.id+'"><span>'+esc(x.name)+'<small>'+esc(x.scope.replace('_',' '))+'</small></span></button>'
  ).join('')+'<button id="createSpace">+ New space</button><hr><button type="button" id="settings">'+t('settings')+'</button>'
  if(!$('vibeActivity'))drawSettingsNav()
  bindSwitcher()
  $('settings').onclick=()=>openSettings()
  markNav($('nav').querySelector('[data-space="'+CSS.escape(current?.id||'')+'"]'))
  $('viewAs').onchange=()=>spaces()
  $('createSpace').hidden=!!botId
  $('nav').querySelectorAll('[data-space]').forEach(b=>b.onclick=()=>spaces(b.dataset.space))
  $('createSpace').onclick=()=>editor('New space',input(t('name'),'name','','text','required')+
    area(t('description'),'description','',2)+'<label>Visibility<select name="scope"><option value="shared">Shared</option><option value="workspace">Workspace</option><option value="system_wide">System-Wide</option></select></label>'+
    input('Linked project ID (optional)','project_id'),async d=>{
      const {space}=await api('spaces','POST',d)
      await spaces(space.id)
    },null,false,'create')
  $('setupChat').hidden=$('thinking').hidden=$('panel').hidden=true
  pageTitle(current?.name||'Shared Spaces')
  connection()
  clearErrors()
  $('edit').hidden=$('composer').hidden=!current
  $('draft').value=''
  clearFiles()
  $('log').textContent=current?.description||''
  if(!current){
    if(botId){$('log').textContent='No spaces visible to this bot.';return}
    $('log').innerHTML='<p>Create a space to chat with people and bots.</p><button id="firstSpace" class="primary">New space</button>'
    $('firstSpace').onclick=$('createSpace').onclick
    return
  }
  $('edit').textContent='Participants ('+current.participants.length+')'
  $('edit').onclick=()=>participants(current)
  $('composer').hidden=!current.can_post
  $('draft').placeholder='Message '+current.name
  showLoading($('log'))
  $('send').disabled=true
  poll(v)
}
function clearErrors(){
  document.querySelectorAll('#composer .action-error,#setupChat .action-error').forEach(x=>x.remove())
}
function participants(space){
  const path='spaces/'+space.id+'/participants'
  const admin=!botQuery()&&space.participants.some(p=>p.kind==='human'&&p.id===state.user_id&&p.role==='admin')
  const eligible=state.bots.filter(b=>space.owner_user_id===state.user_id&&space.workspace_id===state.workspace_id&&
    !space.participants.some(p=>p.bot_id===b.id)&&(space.scope!=='system_wide'||b.visibility_scope==='system_wide'))
  const choices=eligible.map(b=>'<option value="'+b.id+'">Bot · '+esc(b.name)+'</option>').join('')
  const list=space.participants.map(p=>'<div class="row wrap"><span class="badge">'+(p.kind==='bot'?'Bot':'Human')+
    '</span><div style="flex:1 1 9em;min-width:0">'+esc(p.display_name)+'<small>'+esc(p.role)+'</small></div>'+
    (admin&&p.id!==space.owner_user_id?'<button type="button" class="btn-danger" data-remove="'+esc(p.id)+'">Remove</button>':'')+'</div>').join('')
  editor('Participants',list+(admin?'<hr><label>Add participant<select name="bot_id"><option value="">Human</option>'+choices+'</select></label>'+
    input('User ID','user_id')+'<label>'+t('role')+'<select name="role"><option>collaborator</option><option>viewer</option><option>editor</option><option>admin</option></select></label>':''),async d=>{
    if(!admin)return CANCELLED
    await api(path,'POST',d.bot_id?{kind:'bot',bot_id:d.bot_id,role:d.role}:{kind:'human',user_id:d.user_id,role:d.role})
    await spaces(space.id)
  },null,false,'update')
  const done=$('modal').querySelector('.primary')
  done.textContent=admin?'Add participant':'Done'
  if(!admin)done.onclick=e=>{e.preventDefault();$('modal').close()}
  $('modal').querySelectorAll('[data-remove]').forEach(b=>onAction(b,'delete',async()=>{
    if(!confirm(t('confirmDelete')))return CANCELLED
    await api(path+'/'+b.dataset.remove,'DELETE')
    $('modal').close()
    await spaces(space.id)
  }))
}
const vibe=()=>openPanel('Blasto Vibe',()=>api('vibe/activity'),({entries})=>{
  editor('Blasto Vibe',input('Project ID','project',state.settings.core_project,'text','required pattern="[A-Za-z0-9_\-]+"')+
    '<label>Post as<select name="bot_id" required>'+state.bots.map(b=>'<option value="'+b.id+'" '+(current?.id===b.id?'selected':'')+'>'+esc(b.name)+'</option>').join('')+'</select></label>'+
    area('Activity','message','',3)+input('Item reference','target_ref')+
    '<label><input type="checkbox" name="marked"> Mark item</label>'+input('Mark label','mark_label')+
    input('Blasto Vibe server (optional)','vibe_url','','url')+
    '<p>RECENT ACTIVITY</p>'+entries.slice(0,5).map(x=>'<div><small>'+esc(x.project_id)+' · '+esc(x.author.name)+'</small>'+
      (x.marked?'<span class="badge">'+esc(x.mark_label||'Marked')+'</span> ':'')+esc(x.message)+'</div>').join(''),async d=>{
      const {project,marked,vibe_url,...data}=d
      const path='vibe/projects/'+project+'/activity'
      const body={...data,task_id:crypto.randomUUID(),marked:!!marked,vibe_url:vibe_url||undefined}
      if(!await guardrails.preview(path,body))return CANCELLED
      return api(path,'POST',body)
    },null,false,'send',{once:true,toast:result=>t(result.forwarded?'vibePosted':'vibeLocal')})
  $('modal').querySelector('.primary').textContent=t('vibePost')
})
${themeScript}
async function load(id=current?.id){
  try { state=await api('state') }
  catch(error){
    applyLanguage(document.documentElement.lang)
    $('nav').innerHTML='<button id="recover">'+t('systemRecovery')+'</button><div id="recoveryPanel" class="stack"></div>'
    onAction($('recover'),'check',()=>recoveryPanel($('recoveryPanel')),{toast:false})
    if(!wide.matches)BlastoUI.openNavSheet($('navSheet'),$('menu'))
    await recoveryPanel($('recoveryPanel'))
    throw error
  }
  helpCenter.identify(state)
  applyLanguage(state.settings.locale)
  appSwitch.identify(state)
  appearance.identify(state)
  sidebar()
  badges(state.unread)
  $('model').innerHTML=options(modelOptions(),$('model').value||'auto',shortInfo)
  $('voiceModel').innerHTML=options(state.voice_models,$('voiceModel').value||'auto',shortInfo)
  select(id||(!state.onboarding.complete?'setup':state.bots[0]?.id))
}
function chatItem(x){
  return '<div class="item"><button data-open="'+x.id+'">'+icons(x)+'<span>'+esc(x.name)+(x.members?'':' '+badge(x))+'<small>'+esc(x.members?x.description:displayRole(x))+'</small></span>'+pill(x.id)+'</button>'+
    '<button data-pin="'+x.id+'" aria-pressed="'+!!x.pinned+'" aria-label="'+(x.pinned?t('unpin')+' ':t('pin')+' ')+esc(x.name)+'" title="'+(x.pinned?t('unpin'):t('pin'))+'">📌</button></div>'
}
function matchesNav(x){
  const q=navQuery.trim().toLowerCase()
  if(q&&!(x.name+' '+(x.description||'')+' '+(x.role||'')).toLowerCase().includes(q))return false
  if(navFilter==='bots')return !x.members
  if(navFilter==='rooms')return !!x.members
  if(navFilter==='pinned')return !!x.pinned
  if(navFilter==='unread')return !!(state.unread.threads[x.id]||state.unread.replies[x.id])
  return true
}
function drawNavList(){
  const all=[...state.bots,...state.rooms]
  const shown=all.filter(matchesNav)
  const pinned=shown.filter(x=>x.pinned)
  const rest=shown.filter(x=>!x.pinned)
  $('navList').innerHTML=(pinned.length?'<p class="nav-group">'+t('pinned')+'</p>'+pinned.map(chatItem).join(''):'')+
    ['bots','rooms'].map(k=>{
      const rows=rest.filter(x=>k==='rooms'?x.members:!x.members)
      return rows.length?'<p class="nav-group">'+t(k)+'</p>'+rows.map(chatItem).join(''):''
    }).join('')+(shown.length?'':'<p>'+t('noMatches')+'</p>')
  navItems()
  markNav(navButton(current?.id))
  $('nav').querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>select(b.dataset.open))
  $('nav').querySelectorAll('[data-pin]').forEach(b=>onAction(b,'save',async()=>{
    if(!leaveForms())return CANCELLED
    const x=all.find(x=>x.id===b.dataset.pin)
    await api((x.members?'rooms/':'bots/')+x.id,'PUT',{pinned:!x.pinned})
    await load()
    Array.from($('nav').querySelectorAll('[data-pin]')).find(y=>y.dataset.pin===x.id)?.focus()
  },{pendingLabel:'…',successLabel:'✓',toast:()=>t('saved')}))
}
function drawSettingsNav(){
  $('settingsNav').innerHTML='<button type="button" class="back" id="backToChat">'+t('backToChat')+'</button><h2>'+t('settings')+'</h2>'+
    '<button type="button" id="appearanceNav">'+t('appearance')+'</button>'+
    '<button type="button" id="workspaceSettings">'+t('workspaceSettings')+'</button>'+
    '<p class="slabel">'+t('bots')+'</p>'+
    '<button type="button" id="newbots">+ '+t('newBot')+'</button><button type="button" id="newrooms">+ '+t('newRoom')+'</button>'+
    '<button type="button" id="schedules">'+t('schedules')+'</button>'+
    '<button type="button" id="aiKeys">'+t('aiKeys')+'</button>'+
    '<p class="slabel">'+t('settingsTools')+'</p>'+
    '<button id="trustOpen" hidden>'+t('trust_title')+'</button><button id="systemContext">'+t('context')+'</button><button id="plans">'+t('plans')+'</button>'+
    '<button id="vibeActivity">Blasto Vibe</button><button id="openRemote">'+t('remoteComputer')+'</button><button id="workers">'+t('workers')+'</button>'+
    '<button id="health">'+t('health')+'</button><button id="vcs">'+t('source')+'</button>'+
    '<p class="slabel">'+t('members')+'</p>'+
    '<button id="security">'+t('security')+'</button><button id="waitlist">'+t('waitlistTitle')+'</button>'+
    '<button id="walk">'+(state.walkthrough_dismissed?t('reopen'):'')+t('walkthrough')+'</button>'+
    '<button type="button" id="licenseNav">'+t('licenseTitle')+'</button>'
  navItems()
  $('backToChat').onclick=()=>select(current?.id||state.bots[0]?.id||'setup')
  $('appearanceNav').onclick=()=>openSettings('appearance')
  $('workspaceSettings').onclick=settings
  $('licenseNav').onclick=()=>openSettings('license')
  $('schedules').onclick=()=>schedulesPanel()
  $('newbots').onclick=()=>inspect()
  $('newrooms').onclick=()=>editRoom()
  $('openRemote').onclick=()=>openRemote()
  $('workers').onclick=workers
  $('vcs').onclick=sourceControl
  $('walk').onclick=()=>walkthrough(state.walkthrough_dismissed?{dismissed:false}:undefined)
  $('systemContext').onclick=()=>contextPanel()
  $('plans').onclick=worksheets
  $('waitlist').onclick=()=>waitlistPanel()
  $('aiKeys').onclick=openAiKeys
  $('security').onclick=security
  $('health').onclick=health
  $('vibeActivity').onclick=vibe
  guardrails.discover()
}
function showSettingsChrome(on){
  inSettings=on
  $('settingsNav').hidden=!on
  $('nav').hidden=on&&wide.matches
}
wide.addEventListener('change',()=>showSettingsChrome(inSettings))
function openSettings(section='appearance'){
  if(!leaveForms())return
  clearTimeout(timer)
  version++
  last=newest=''
  showSettingsChrome(true)
  pageTitle(t('settings'))
  $('panel').hidden=true
  closeBrowser()
  $('composer').hidden=$('setupChat').hidden=$('edit').hidden=$('liveBrowser').hidden=true
  $('thinking').hidden=true
  $('vibe').hidden=true
  watch(version)
  if(section==='license'){
    $('log').innerHTML='<div id="settingsHome"><div class="sect"><h3>'+t('licenseTitle')+'</h3><div class="pad" id="licenseHost"></div></div></div>'
    licensePanel($('licenseHost'))
    markNav($('licenseNav'))
    return
  }
  $('log').innerHTML='<div id="settingsHome"><div class="shead"><h2>'+t('appearance')+'</h2><p>'+t('themeHelp')+'</p></div>'+
    '<div class="sect"><h3 id="appearanceTitle">'+t('appearance')+'</h3><div class="pad appearance"><span id="themeLabel">'+t('theme')+'</span>'+
    '<div data-blasto-theme-control aria-labelledby="appearanceTitle themeLabel"></div></div><small class="pad">'+t('themeHelp')+'</small></div>'+
    '<div class="sect"><h3>'+t('workspaceSettings')+'</h3><div class="pad"><button type="button" id="openWorkspace">'+t('workspaceSettings')+'</button></div></div>'+
    '<div class="sect"><h3>'+t('licenseTitle')+'</h3><div class="pad"><button type="button" id="openLicense">'+t('licenseTitle')+'</button></div></div></div>'
  BlastoUI.syncThemeControls()
  $('openWorkspace').onclick=settings
  $('openLicense').onclick=()=>openSettings('license')
  markNav($('appearanceNav'))
}
function sidebar(){
  const keep=navQuery
  $('nav').innerHTML=switcher(false)+'<button data-open="setup">#'+t('setup')+'</button>'+
    '<div class="nav-tools"><input id="navSearch" type="search" value="'+esc(keep)+'" placeholder="'+esc(t('searchChats'))+'" aria-label="'+esc(t('searchChats'))+'">'+
    '<button type="button" id="newChat" aria-label="'+esc(t('newChat'))+'" title="'+esc(t('newChat'))+'">+</button></div>'+
    '<div class="filters" role="group" aria-label="'+esc(t('chatFilters'))+'">'+
    [['all','filterAll'],['bots','bots'],['rooms','rooms'],['unread','filterUnread'],['pinned','filterPinned']].map(([id,key])=>
      '<button type="button" data-filter="'+id+'" aria-pressed="'+(navFilter===id)+'">'+t(key)+'</button>').join('')+'</div>'+
    '<div id="navList"></div>'+
    '<div class="railfoot"><button type="button" id="settings">'+t('settings')+'</button></div>'
  drawSettingsNav()
  bindSwitcher()
  drawNavList()
  $('navSearch').oninput=e=>{navQuery=e.target.value;drawNavList()}
  $('nav').querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{navFilter=b.dataset.filter;sidebar()})
  $('newChat').onclick=()=>inspect()
  $('settings').onclick=()=>openSettings()
  $('settingsGear').onclick=()=>openSettings()
  if(inSettings)showSettingsChrome(true)
}
const navButton=id=>Array.from($('nav').querySelectorAll('[data-open]')).find(b=>b.dataset.open===id)
function select(id){
  clearTimeout(timer)
  version++
  last=newest=''
  if(id)showSettingsChrome(false)
  const previous=current?.id
  const changed=previous!==id
  current=[{id:"setup",name:t('setup')},...state.bots,...state.rooms].find(x=>x.id===id)
  room=current?.members
  markNav(navButton(id))
  connection()
  clearErrors()
  $('panel').hidden=true
  closeBrowser()
  $('edit').hidden=$('composer').hidden=!current
  $('liveBrowser').hidden=!current||!!room||id==='setup'
  if(changed){
    hush()
    if(!id)parkedFrom=previous||''
    else if(previous||id!==parkedFrom){
      $('draft').value=''
      $('model').value='auto'
      $('speedMode').value=''
      clearFiles()
    }
    if(id)parkedFrom=''
  }
  usageSeen=''
  $('contextMeter').open=false
  drawUsage()
  $('modelBar').hidden=false
  $('voiceBar').hidden=$('voiceInfo').hidden=!voice
  $('avatar').innerHTML=icons(current)
  $('log').textContent=''
  $('thinking').hidden=true
  pageTitle(current?.name||t('build'))
  $('vibe').hidden=true
  $('setupChat').hidden=true
  $('reply').value=''
  if(id==='setup'){
    $('edit').hidden=$('composer').hidden=true
    watch(version)
    return setupChat()
  }
  if(!current){
    $('log').innerHTML='<p>'+t('intro')+'</p><button id="start" class="primary">'+t('open')+'</button>'
    $('start').onclick=settings
    watch(version)
    return
  }
  $('send').disabled=true
  modelStatus()
  $('edit').textContent=room?t('editRoom'):t('inspect')
  $('edit').onclick=()=>{
    if(room)editRoom(current)
    else if($('panel').hidden)inspect(current)
    else if(leaveForms($('panel')))$('panel').hidden=true
  }
  $('draft').placeholder=room?t('mention',{name:state.bots.find(b=>room.includes(b.id))?.name||'bot'}):t('direct',{name:current.name})
  showLoading($('log'))
  poll(++version)
}
function setupChat(){
  const {step,messages,replies,replyLabels,revision,complete}=state.onboarding
  const form=$('setupChat'),input=$('reply'),log=$('log')
  log.innerHTML=messages.map(m=>'<div class="bubble '+(m.sender==='You'?'user':'bot')+'"><b>'+esc(m.sender==='You'?t('you'):t('setup'))+'</b><div>'+esc(m.text)+'</div></div>').join('')
  form.hidden=complete
  input.type=step==='token'?'password':'text'
  input.placeholder=step==='token'?t('token'):t('respond')
  $('replies').replaceChildren()
  if(step==='model')$('replies').innerHTML='<label>'+t('speedMode')+'<select id="setupSpeed">'+
    speedOptions('',state.onboarding.speed_modes)+'</select></label>'
  for(const [i,reply] of replies.entries()){
    const button=document.createElement('button')
    button.type='button'
    button.textContent=replyLabels[i]
    onAction(button,'send',()=>respond(reply),{toast:false})
    $('replies').append(button)
  }
  log.scrollTop=log.scrollHeight
  // The answer stays in place until setup accepts it, so a retry sends the same one.
  async function respond(value){
    const v=version
    const data=step==='token'?{token:value}:{text:value}
    if(step==='model'&&$('setupSpeed').value)data.speed_mode=$('setupSpeed').value
    $('thinkingLabel').textContent=t(step==='verify'?'checkingConnection':'thinking')
    $('thinking').hidden=false
    try{
      await api('onboarding','POST',{revision,...data})
      input.value=''
      await load()
    }finally{
      if(v===version)$('thinking').hidden=true
    }
  }
  onSubmit(form,'send',()=>respond(input.value),{toast:false})
}
function thread(){
  return current.kind==='shared_space'?'spaces/'+current.id+'/messages'+botQuery():'threads/'+current.id+'/messages'
}
function modelStatus(){
  const picked=pickedModel(),spoken=$('voiceModel').value
  const active=picked.model==='auto'&&!room?current.active_model:picked
  const provider=current.active_model?.provider
  const entry=active===picked?picked:state.core_models.find(m=>m.model===active.model&&m.provider===provider)||
    state.models.find(m=>m.model===active.model)||active
  const pinned=active.model==='auto'?state.providers.find(p=>p.provider===provider):undefined
  const inherited=current.active_model?.speed_mode||state.settings.speed_mode||pinned?.speed_mode||entry.speed_mode
  const speed=$('speedMode')
  speed.innerHTML=speedOptions(speed.value,pinned?.speed_modes||entry.speed_modes,room?t('inheritSpeed'):t('speedDefault',{mode:modeLabel(inherited)}))
  $('modelInfo').textContent=pinned?[provider,info(active),statusLabel(pinned)].join(' · '):info(active.model==='auto'?active:entry)
  $('voiceInfo').textContent=t('voice')+info(state.voice_models.find(m=>m.model===(spoken==='auto'?state.settings.voice_model:spoken)))
}
$('voiceModel').onchange=modelStatus
$('model').onchange=()=>{
  modelStatus()
  return refreshUsage()
}
// The server measures the context. This only shows its numbers.
function drawUsage(u){
  $('contextUsage').textContent=''
  if(!u)return
  const n=x=>new Intl.NumberFormat(locales[document.documentElement.lang]).format(x)
  const lines=[t('contextUsed',{percent:u.utilization_pct}),t('contextTokens',{used:n(u.used_tokens),limit:n(u.input_budget)}),
    t('contextMemories',{included:n(u.memories_included),total:n(u.memories_total)}),
    t('contextFiles',{included:n(u.files_included),total:n(u.files_total)}),
    t('contextRecent',{count:n(u.recent_messages)}),t('contextSummarized',{count:n(u.summarized_messages)}),
    t('contextModel',{count:n(u.context_window)}),t('contextReply',{count:n(u.reply_budget)})]
  $('contextUsage').innerHTML=lines.map(x=>'<small>'+esc(x)+'</small>').join('')
}
async function refreshUsage(){
  const id=current.id
  const {context_usage}=await api('threads/'+id+'/context?model='+encodeURIComponent(pickedModel().model)).catch(()=>({}))
  if(id===current?.id)drawUsage(context_usage)
}
function fileSize(bytes){
  const large=bytes>=1048576
  return new Intl.NumberFormat(locales[document.documentElement.lang],{style:'unit',unit:large?'megabyte':'kilobyte',maximumFractionDigits:1})
    .format(large?bytes/1048576:Math.max(0.1,bytes/1024))
}
// Quick checks before the upload. The server repeats them and also reads the content.
function checkFiles(files){
  const {max_attachments_per_message:count,max_total_bytes:total}=uploads
  if(files.length>count)throw Error(t('attachmentCount',{limit:count}))
  for(const {name,size} of files){
    const ext=name.toLowerCase().match(/\.tar\.(?:gz|bz2|xz)$|\.[^.]*$/)?.[0]||''
    const limit=Math.max(0,...Object.values(uploads.categories).filter(c=>c.types.some(x=>x.extensions.includes(ext))).map(c=>c.max_bytes))
    const problem=uploads.blocked_extensions.includes(ext)?t('attachmentBlocked'):!limit?t('attachmentType'):
      !size?t('attachmentEmpty'):size>limit?t('attachmentTooLarge',{limit:limit/1048576}):''
    if(problem)throw Error(name+' · '+problem)
  }
  if(files.reduce((sum,f)=>sum+f.size,0)>total)throw Error(t('attachmentTotal',{limit:total/1048576}))
}
function drawFiles(){
  $('attachments').hidden=!pending.length
  $('attachments').innerHTML=pending.map(({file},i)=>'<span class="badge chip">'+esc(file.name)+' · '+esc(fileSize(file.size))+
    '<button type="button" data-file="'+i+'" aria-label="'+esc(t('removeFile',{name:file.name}))+'">×</button></span>').join('')
}
function clearFiles(){
  pending=[]
  drawFiles()
}
function addFiles(files){
  const next=[...pending,...Array.from(files,file=>({file}))]
  checkFiles(next.map(x=>x.file))
  pending=next
  drawFiles()
}
// Finished uploads are kept, so a retry sends only what is missing.
async function uploadFiles(items,target){
  if(!items.length)return {}
  $('uploadStatus').textContent=t('uploadingFiles')
  try{
    for(const item of items)if(!item.attachment){
      const data=new FormData()
      data.append('file',item.file)
      for(const key in target)data.append(key,target[key])
      item.attachment=(await api('attachments','POST',data)).attachment
    }
  }finally{$('uploadStatus').textContent=''}
  return {attachment_ids:items.map(x=>x.attachment.id)}
}
$('attach').onclick=()=>$('fileInput').click()
// Async handlers send validation errors to the shared error message.
$('fileInput').onchange=async e=>{
  const files=[...e.target.files]
  e.target.value=''
  addFiles(files)
}
$('attachments').onclick=e=>{
  const button=e.target.closest('[data-file]')
  if(!button||$('uploadStatus').textContent)return
  pending=pending.filter((_,i)=>i!==Number(button.dataset.file))
  drawFiles()
}
const dropZone=$('composer').parentNode
function dropping(on){
  dropZone.classList.toggle('dropping',on)
  $('uploadStatus').textContent=on?t('dropFiles'):''
}
dropZone.ondragover=e=>{
  if($('composer').hidden||!e.dataTransfer?.types.includes('Files'))return
  e.preventDefault()
  if(!$('uploadStatus').textContent)dropping(true)
}
dropZone.ondragleave=e=>{
  if(dropZone.classList.contains('dropping')&&!dropZone.contains(e.relatedTarget))dropping(false)
}
dropZone.ondrop=async e=>{
  if($('composer').hidden||!e.dataTransfer?.files.length)return
  e.preventDefault()
  if(dropZone.classList.contains('dropping'))dropping(false)
  addFiles(e.dataTransfer.files)
}
function attached(m){
  if(!m.attachments?.length)return ''
  return '<div class="files">'+m.attachments.map(a=>{
    const url=esc(a.download_url),name=esc(a.name)
    return '<a class="file" href="'+url+'" download="'+name+'" title="'+esc(t('downloadFile',{name:a.name}))+'">'+
      (uploads.inline_content_types.includes(a.content_type)?'<img loading="lazy" alt="" src="'+url+'?inline=1">':'')+
      '<span>'+name+'</span><small>'+esc(fileSize(a.size_bytes))+'</small>'+
      (a.entry_count===undefined?'':'<span class="badge">'+esc(t('archiveFiles',{count:a.entry_count}))+'</span>')+'</a>'
  }).join('')+'</div>'
}
function turn(){
  const {model,provider}=pickedModel()
  // Auto leaves the choice to each bot's own routing settings.
  const speed_mode=$('speedMode').value
  return {timezone:deviceZone(),model,...(speed_mode&&{speed_mode}),...(model!=='auto'&&{smart_routing:false,...(provider&&{provider})}),...(voice&&{mode:'voice',voice_model:$('voiceModel').value})}
}
const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition
if(!Recognition){
  $('mic').disabled=true
}
$('aloudLabel').hidden=!window.speechSynthesis
function hush(){
  if(listening){
    listening.onend=listening.onerror=null
    listening.abort()
    listening=null
    $('mic').textContent=t('speak')
  }
  window.speechSynthesis?.cancel()
}
$('voice').onclick=()=>{
  voice=!voice
  hush()
  $('voiceBar').hidden=$('voiceInfo').hidden=!voice
  $('voice').setAttribute('aria-pressed',voice)
  $('voice').classList.toggle('selected',voice)
}
$('mic').onclick=()=>{
  if(listening)return listening.stop()
  hush()
  let heard=false
  listening=new Recognition()
  listening.lang=locales[document.documentElement.lang]
  listening.interimResults=true
  listening.onresult=e=>{
    heard=true
    $('draft').value=[...e.results].map(r=>r[0].transcript).join(' ')
  }
  listening.onerror=e=>{
    heard=false
    if(e.error!=='no-speech')Promise.reject(Error(t('speechInput')+e.error))
  }
  listening.onend=()=>{
    listening=null
    $('mic').textContent=t('speak')
    if(heard&&!$('send').disabled)$('composer').requestSubmit()
  }
  $('mic').textContent=t('stop')
  listening.start()
}
function speak(messages){
  if(!voice||!$('aloud').checked||!window.speechSynthesis)return
  for(const m of messages)if(m.sender_type==='bot'&&!m.to){
    const utterance=new SpeechSynthesisUtterance(m.text)
    utterance.lang=locales[document.documentElement.lang]
    speechSynthesis.speak(utterance)
  }
}
// Shows only what the page knows: files on the message, a handoff or a long wait.
function working(el,thinking,messages){
  if(!thinking){el.hidden=true;return}
  const tail=messages.findLast(m=>m.sender_type!=='system'),id=String(tail?.id)
  if(el.hidden||el.dataset.tail!==id){
    el.dataset.tail=id
    el.dataset.since=Date.now()
  }
  const text=Date.now()-el.dataset.since>20000?t('stillWorking'):tail?.to?t('askingBot',{name:tail.to}):
    tail?.sender_type==='user'&&tail.attachments?.length?t('readingFiles'):t('thinking')
  const label=el.querySelector('.step').lastChild
  if(label.textContent!==text)label.textContent=text
  el.hidden=false
}
const plainNotes={offline:'noteOffline',badToken:'noteAccess',timedOut:'noteSlow',noReport:'noteNoReply',maxHops:'noteHandoffs',noTask:'noteFailed',http:'noteFailed'}
const rawError=/^(Blasto Core (failed|error|cancelled|canceled|expired|timeout|timed_out|needs_human|Invalid job)\b|Blasto runtime failed|[{[<]|\w*Error:)|is not valid JSON|^(fetch failed|Failed to fetch|Load failed|NetworkError|Network connection lost)/
// Rewords known technical notes. Any other text stays as sent, including safety and crisis messages.
function plainNote(text){
  for(const [key,plain] of Object.entries(plainNotes))for(const catalog of Object.values(catalogs)){
    const [start,end]=catalog[key].split(/{{\w+}}/)
    if(end===undefined?text===start:text.startsWith(start)&&text.endsWith(end))return t(plain)
  }
  if(text.startsWith('Vibe sync failed.'))return t('noteVibe')
  if(/aborted due to timeout/.test(text))return t('noteSlow')
  return rawError.test(text)?t('noteFailed'):text
}
function bubble(m,replies=true){
  const stamp=m.created_at?'<small>'+esc(formatDateTime(m.created_at))+'</small>':''
  if(m.author)return '<div class="bubble"><span class="badge">'+(m.author.kind==='bot'?t('bot'):t('human'))+'</span> <b>'+esc(m.author.display_name)+'</b><div>'+esc(m.content)+'</div>'+attached(m)+stamp+'</div>'
  if(m.sender_type==='system'){
    const text=plainNote(m.text)
    return '<div class="note">'+esc(text)+stamp+(text===m.text?'':tech(m.text))+'</div>'
  }
  const bot=m.sender_type==='bot'&&state.bots.find(b=>m.bot_id?b.id===m.bot_id:b.name===m.sender)
  const c=bot&&bot.icon.bubble
  const colors=c?' style="'+['light','dark'].map(k=>'--'+k+':'+c[k].background+';--'+k+'-edge:'+c[k].border+';--'+k+'-name:'+c[k].accent).join(';')+'"':''
  const label=m.sender_type==='user'?t('you'):m.to?'<span class="badge">'+esc(m.sender)+'</span> → <span class="badge">'+esc(m.to)+'</span>':esc(m.sender)
  const details=[m.sender_type==='bot'&&m.meta&&info(m.meta),m.voice&&'🎤 '+info(m.voice)].filter(Boolean).join(' · ')
  const n=m.reply_count
  return '<div class="bubble '+(c?'tint ':'')+(m.to?'handoff':m.sender_type)+'"'+colors+'>'+icon(bot)+'<b>'+label+'</b><div>'+esc(m.text)+'</div>'+
    attached(m)+stamp+(m.schedule_name?'<small>'+esc(m.schedule_name)+'</small>':'')+tech(details)+
    (replies?'<button class="reply" data-reply="'+m.id+'">'+(n?n+(n===1?t('oneReply'):t('manyReplies')):t('replyThread'))+pill(m.id)+'</button>':'')+'</div>'
}
$('log').onclick=e=>{
  const button=e.target.closest('[data-reply]')
  if(button)openThread(button.dataset.reply)
}
function openThread(id){
  if(!leaveForms($('panel')))return
  closeBrowser()
  const panel=$('panel'),path=thread()
  panel.innerHTML='<div class="stack"><div class="row"><h2>'+t('thread')+'</h2><button class="icon-btn" aria-label="'+t('close')+'">✕</button></div><div></div>'+
    '<div class="thinking" hidden><div class="step"><span class="spin" aria-hidden="true"></span><span></span></div></div><form><textarea rows="2" required placeholder="'+t('replyThread')+'" aria-label="'+t('replyThread')+'"></textarea>'+
    '<button class="primary">'+t('respondThread')+'</button></form></div>'
  panel.hidden=false
  const root=panel.firstChild
  const [,log,busy,form]=root.children
  showLoading(log)
  const [text,send]=form.children
  const open=()=>panel.firstChild===root&&!panel.hidden
  let wait,seen
  root.querySelector('button').onclick=()=>panel.hidden=true
  async function refresh(){
    if(!open())return
    try{
      const [{parent,messages,thinking},unread]=await Promise.all([api(path+'?parent_id='+id),api('state/unread')])
      if(!open())return
      connection()
      viewed(unread,id)
      working(busy,thinking,[parent,...messages])
      send.disabled=thinking
      const key=messages.at(-1)?.id||'empty'
      if(key===seen)return
      seen=key
      log.innerHTML=[parent,...messages].map(m=>bubble(m,false)).join('')
      questionForms(log,messages,async answer=>{
        if(send.disabled)throw Error(t('threadBusy'))
        await api(path,'POST',{answer,parent_id:id,...turn()})
        await refresh()
      },1)
      form.scrollIntoView({block:'nearest'})
    }catch(error){
      if(open())connection(error)
    }finally{
      clearTimeout(wait)
      if(open())wait=setTimeout(refresh,busy.hidden?6000:1500)
    }
  }
  text.onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
      e.preventDefault()
      if(!send.disabled)form.requestSubmit()
    }
  }
  form.onsubmit=e=>{
    e.preventDefault()
    if(!text.value.trim()||send.disabled)return
    run(send,'send',async()=>{
      const value=text.value.trim()
      if(!value)return CANCELLED
      try{
        await api(path,'POST',{text:value,parent_id:id,...turn()})
        if(text.value.trim()===value)text.value=''
      }finally{refresh()}
    },{toast:false,once:true})
  }
  refresh()
}
async function poll(v){
  try{
    const [{messages,thinking,vibe,context_usage},unread]=await Promise.all([api(thread()),api('state/unread')])
    if(v!==version)return
    connection()
    if(current.kind==='shared_space'){
      badges(unread)
    }else{
      viewed(unread)
      // Conversations from before this feature have no stored usage yet.
      const usage=context_usage?JSON.stringify(context_usage):messages.length?'none':''
      if(usage!==usageSeen){
        usageSeen=usage
        if(context_usage)drawUsage(context_usage)
        else refreshUsage()
      }
      $('vibe').hidden=false
      $('pick').textContent=vibe?'Vibe · '+vibe.project.name:'Link Vibe project'
      $('pick').disabled=$('createVibe').disabled=thinking
      $('context').textContent=vibe?vibe.subprojects.length+' subprojects · '+vibe.entries.length+' recent events':''
      $('pick').onclick=()=>pickProject(current.id,vibe?.project.id)
      $('createVibe').onclick=()=>createInVibe(current.id,vibe?.project)
    }
    working($('thinking'),thinking,messages)
    $('send').disabled=current.kind==='shared_space'?!current.can_post:thinking
    const tail=messages.at(-1)?.id||'empty'
    const key=tail+':'+messages.reduce((n,m)=>n+(m.reply_count||0),0)
    if(last===key)return
    if(last)speak(messages.slice(messages.findIndex(m=>m.id===newest)+1))
    last=key
    $('log').innerHTML=messages.map(m=>bubble(m)).join('')||
      '<p>'+(room?(current.description?esc(current.description)+'<br>':'')+t('members')+' · '+state.bots.filter(b=>room.includes(b.id)).map(b=>esc(b.name)).join(', '):esc(current.description||displayRole(current)||''))+'</p>'
    questionForms($('log'),messages,async answer=>{
      if($('send').disabled)throw Error(t('threadBusy'))
      await api(thread(),'POST',{answer,...turn()})
      if(v===version){clearTimeout(timer);poll(v)}
    })
    // A new reply count alone should not move the reader.
    if(tail!==newest)$('log').scrollTop=$('log').scrollHeight
    newest=tail
  }catch(error){
    if(v===version)connection(error)
  }finally{
    if(v===version)timer=setTimeout(()=>poll(v),$('thinking').hidden?6000:1500)
  }
}
$('draft').onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
    e.preventDefault()
    if(!$('send').disabled)$('composer').requestSubmit()
  }
}
$('composer').onsubmit=e=>{
  e.preventDefault()
  if((!$('draft').value.trim()&&!pending.length)||$('send').disabled)return
  run($('send'),'send',async()=>{
    const draft=$('draft').value,text=draft.trim(),files=pending
    if(!text&&!files.length)return CANCELLED
    const v=++version
    clearTimeout(timer)
    try{
      const path=thread(),shared=current.kind==='shared_space',asBot=shared&&botQuery()
      const body=shared?{content:text}:{text,...turn()}
      Object.assign(body,await uploadFiles(files,shared?{space_id:current.id}:{thread_id:current.id}))
      if(asBot){
        body.task_id=crypto.randomUUID()
        if(!await guardrails.preview(path,body))return CANCELLED
      }
      await api(path,'POST',body)
      if(v===version){
        if($('draft').value===draft)$('draft').value=''
        pending=pending.filter(x=>!files.includes(x))
        drawFiles()
      }
    }finally{if(v===version)poll(v)}
  },{toast:false,once:true})
}
function input(label,key,value='',type='text',extra=''){
  return '<label>'+label+'<input name="'+key+'" type="'+type+'" value="'+esc(value)+'" '+extra+'></label>'
}
function area(label,key,value,rows=5){
  return '<label>'+label+'<textarea name="'+key+'" rows="'+rows+'">'+esc(value)+'</textarea></label>'
}
function editor(title,fields,submit,remove,panel=false,verb='save',opts){
  const el=$(panel?'panel':'modal')
  if(!panel)el.classList.remove('wide')
  el.innerHTML='<form><div class="row"><h2>'+title+'</h2><button type="button" class="icon-btn" aria-label="'+t('close')+'">✕</button></div>'+fields+
    '<div class="row actions"><button class="primary">'+t('save')+'</button>'+(remove?'<button type="button" class="btn-danger">'+t('delete')+'</button>':'')+'</div></form>'
  const form=el.firstChild
  const close=()=>{
    if(form.dataset.formState)BlastoUI.setFormDirty(form,false)
    if(panel)el.hidden=true
    else el.close()
  }
  form.querySelector('button').onclick=()=>{if(leaveForms(el))close()}
  if(remove)onAction(form.querySelector('.actions .btn-danger'),'delete',async()=>{
    if(!confirm(t('confirmDelete')))return CANCELLED
    await remove()
    close()
  })
  track(form)
  onSubmit(form,verb,async()=>{
    const data=new FormData(form)
    const result=await submit(Object.fromEntries(data),data)
    if(result!==CANCELLED)close()
    return result
  },opts)
  if(panel){closeBrowser();el.hidden=false}
  else if(!el.open)el.showModal()
}
function closeBrowser(){
  browserVersion++
  clearTimeout(browserTimer)
  clearTimeout(typeTimer)
  clearTimeout(wheelTimer)
  browserId=wheel=null
  typed=''
  human=false
  $('browser').hidden=true
}
$('closeBrowser').onclick=closeBrowser
onAction($('liveBrowser'),'connect',async()=>{
  if(!$('browser').hidden){closeBrowser();return CANCELLED}
  if(!leaveForms($('panel')))return CANCELLED
  const v=++browserVersion
  const path='bots/'+current.id+'/browser/sessions'
  $('panel').hidden=true
  $('frame').hidden=true
  $('controlStatus').textContent='Connecting…'
  $('browserNote').textContent=$('actions').textContent=$('snapshot').textContent=$('address').value=''
  $('browser').hidden=false
  try{
    const {sessions}=await api(path)
    if(v!==browserVersion)return
    const session=sessions.find(s=>s.status!=='closed')||(await api(path,'POST',{})).session
    if(v!==browserVersion)return
    browserId=session.id
  }catch(e){
    if(v===browserVersion)closeBrowser()
    throw e
  }
  watchBrowser(v)
},{toast:false})
async function watchBrowser(v){
  clearTimeout(browserTimer)
  try{
    const s=await api('browser/sessions/'+browserId+'/stream')
    if(v===browserVersion){connection();drawBrowser(s)}
  }catch(e){
    if(v===browserVersion){
      if(e.status===404)closeBrowser()
      connection(e)
    }
  }finally{
    if(v===browserVersion)browserTimer=setTimeout(()=>watchBrowser(v),1500)
  }
}
function drawBrowser(s){
  human=s.controller==='human'
  viewport=s.viewport
  $('controlStatus').textContent=human?'You have control - AI paused':'AI controlling'
  if(!$('control').dataset.state)$('control').textContent=human?'Hand back to AI':'Take control'
  if(document.activeElement!==$('address'))$('address').value=s.url
  $('frame').hidden=!s.frame
  if(s.frame&&$('frame').src!==s.frame)$('frame').src=s.frame
  $('frame').classList.toggle('human',human)
  $('browserNote').textContent=(s.title?s.title+' · ':'')+(s.backend==='local'?'Simulated session, no live browser connected':human?'Click, type or scroll in the viewport':'Take control to use the viewport')
  $('actions').innerHTML=s.actions.slice(-20).reverse().map(a=>'<small><span class="badge">'+(a.actor==='human'?'You':'AI')+'</span> '+esc(a.action)+' '+esc(a.detail)+'</small>').join('')||'<small>No actions yet</small>'
}
// Requests run in order so typing, clicks and handback cannot overtake each other.
function send(sub,data){
  const id=browserId
  const job=queue.then(async()=>{
    if(!id)return
    const result=await api('browser/sessions/'+id+'/'+sub,'POST',data)
    if(id===browserId)watchBrowser(++browserVersion)
    return result
  })
  queue=job.catch(()=>{})
  return job.then(x=>x)
}
const act=data=>send('action',{actor:'human',...data})
function flushTyped(){
  clearTimeout(typeTimer)
  if(typed)act({action:'type',text:typed})
  typed=''
}
// Browser input is never repeated automatically, so these offer no Retry once the server may have it.
const browserAction={once:true,toast:false}
onAction($('control'),'update',()=>{
  flushTyped()
  return send('control',{controller:human?'ai':'human'})
},{...browserAction,resetMs:0})
$('browser').querySelectorAll('[data-browser]').forEach(b=>
  onAction(b,'work',()=>act({action:b.dataset.browser}),{...browserAction,pendingLabel:'…',successLabel:'✓'}))
onSubmit($('addressBar'),'load',()=>{
  const url=$('address').value
  $('address').blur()
  return act({action:'navigate',url})
},browserAction)
onSubmit($('quickAction'),'work',async()=>{
  const id=browserId,value=$('quickValue').value
  const [x,y]=value.split(',').map(n=>n.trim()?Number(n):NaN)
  // The server reads only the fields its action needs.
  const done=await act({action:$('quick').value,url:value,text:value,key:value,x,y,dy:Number(value)||400})
  if(id===browserId)$('snapshot').textContent=done?.result?.dom||''
},browserAction)
onAction($('endBrowser'),'work',async()=>{
  const id=browserId
  if(!id)return CANCELLED
  await api('browser/sessions/'+id,'DELETE')
  if(id===browserId)closeBrowser()
})
$('frame').onclick=e=>{
  if(!human)return
  const box=$('frame').getBoundingClientRect()
  flushTyped()
  act({action:'click',x:Math.round(e.offsetX/box.width*viewport.width),y:Math.round(e.offsetY/box.height*viewport.height)})
}
$('frame').onwheel=e=>{
  if(!human)return
  e.preventDefault()
  wheel={dx:(wheel?.dx||0)+e.deltaX,dy:(wheel?.dy||0)+e.deltaY}
  clearTimeout(wheelTimer)
  wheelTimer=setTimeout(()=>{act({action:'scroll',...wheel});wheel=null},150)
}
$('frame').onkeydown=e=>{
  // Tab keeps moving focus so keyboard users can leave the viewport.
  if(!human||e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return
  if(e.key.length===1){
    typed+=e.key
    clearTimeout(typeTimer)
    typeTimer=setTimeout(flushTyped,250)
  }else if(/^(Enter|Backspace|Delete|Escape|Home|End|Page(Up|Down)|Arrow(Up|Down|Left|Right))$/.test(e.key)){
    flushTyped()
    act({action:'key',key:e.key})
  }else return
  e.preventDefault()
}
const workers=()=>openView('workers',t('workers'),()=>api('workers'),({workers,summary,message})=>{
  const badge=(text,warn)=>'<span class="badge'+(warn?' warn':'')+'">'+esc(text)+'</span>'
  const gb=(free,total)=>(free??'?')+' GB free of '+(total??'?')+' GB'
  const uptime=s=>s===null?'unknown':s<3600?Math.floor(s/60)+'m':s<86400?Math.floor(s/3600)+'h':Math.floor(s/86400)+'d '+Math.floor(s%86400/3600)+'h'
  $('log').innerHTML='<div id="fleet" class="row wrap">'+badge(summary.total_workers+' workers')+badge(summary.online+' online')+
    badge(summary.browser_capable+' browser-capable')+badge(summary.low_disk_warnings+' low disk',summary.low_disk_warnings)+'</div>'+
    (workers.map(w=>'<div class="card'+(w.low_disk?' low':'')+'"><div class="row wrap"><h2>'+esc(w.name)+'</h2>'+badge(w.status,w.status==='offline')+(w.low_disk?badge('Low disk',true):'')+'</div>'+
      '<small>Disk · '+gb(w.disk_free_gb,w.disk_total_gb)+(w.disk_free_pct===null?'':' ('+w.disk_free_pct+'% free)')+'</small>'+
      (w.disk_free_pct===null?'':'<div class="diskBar"><div style="width:'+Math.min(100,Math.max(0,100-w.disk_free_pct))+'%"></div></div>')+
      '<small>RAM · '+gb(w.ram_free_gb,w.ram_total_gb)+'</small>'+
      '<small>CPU · '+(w.cpu_count??'?')+' cores · load '+(w.load_avg.join(' ')||'unknown')+' · up '+uptime(w.uptime_s)+'</small>'+
      '<small>'+esc([w.os,w.arch].filter(Boolean).join(' / ')||'Unknown OS')+' · '+w.active_workspaces+' workspaces · '+w.active_browser_sessions+' browser sessions</small>'+
      '<div class="row wrap">'+[...w.toolchains,...w.capabilities].map(x=>badge(x)).join('')+'</div></div>').join('')||'<p>'+esc(message)+'</p>')
})
const readFile=file=>new Promise((resolve,reject)=>{
  const reader=new FileReader()
  reader.onload=()=>resolve(reader.result)
  reader.onerror=()=>reject(reader.error)
  reader.readAsDataURL(file)
})
const hasEdits=root=>!!root.querySelector('form[data-form-state=dirty],form[data-form-state=error]')
// File inputs have no button, so a status strip below the field shows the upload.
async function uploading(field,task){
  const host=field.uploadStatus||=document.createElement('div')
  field.parentNode.after(host)
  field.disabled=true
  report(host,{kind:'info',label:t('uploading'),progress:true})
  try{
    await task()
    report(host,{kind:'success',label:t('uploaded')})
    notify(t('uploaded'))
  }catch(error){
    report(host,{kind:'danger',label:t('uploadFailed'),summary:error.message})
  }finally{field.disabled=false}
}
async function readIcon(file){
  if(file.size>262144)throw Error('Choose an image up to 256 KB')
  const src=await readFile(file)
  // The server reads colors from SVG source.
  if(file.type==='image/svg+xml')return {src}
  const img=new Image()
  img.src=src
  await img.decode()
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=32
  const context=canvas.getContext('2d')
  context.drawImage(img,0,0,32,32)
  const data=context.getImageData(0,0,32,32).data,buckets={}
  for(let i=0;i<data.length;i+=4){
    if(data[i+3]<128)continue
    const rgb=[data[i],data[i+1],data[i+2]]
    // Favor vivid pixels over white, black and gray backgrounds.
    const weight=1+(Math.max(...rgb)-Math.min(...rgb))/16
    const bucket=buckets[rgb.map(c=>c>>5)]??=[0,0,0,0]
    bucket[0]+=weight
    rgb.forEach((c,j)=>bucket[j+1]+=c*weight)
  }
  const best=Object.values(buckets).sort((a,b)=>b[0]-a[0])[0]
  return {src,color:best&&'#'+best.slice(1).map(c=>Math.round(c/best[0]).toString(16).padStart(2,'0')).join('')}
}
function inspect(bot={}){
  if(!leaveForms($('panel')))return
  const r=bot.routing||{}
  const path='bots/'+bot.id
  let newIcon
  editor(bot.id?t('inspect'):t('newBot'),'<div class="row wrap"><img id="iconView" class="icon big" alt="Bot icon" '+(bot.icon?'src="'+esc(iconSrc(bot.icon))+'"':'hidden')+'>'+
    '<label>Upload icon · up to 256 KB<input id="iconFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"></label></div>'+
    '<div class="row" data-separate><input id="iconPrompt" aria-label="Icon prompt" maxlength="500" placeholder="Describe an icon"><button type="button" id="iconMake">Generate</button></div>'+
    (bot.id?'<button type="button" id="iconAuto">Regenerate from role</button>':'<small>Leave blank for an automatic icon.</small>')+input(t('name'),'name',bot.name,'text','required')+input(t('role'),'role',bot.role)+
    area(t('instructions'),'system_instructions',bot.system_instructions)+
    '<label>'+t('difficulty')+'<select name="difficulty">'+['auto','low','medium','high'].map(x=>'<option value="'+x+'" '+(x===r.difficulty?'selected':'')+'>'+t(x)+'</option>').join('')+'</select></label>'+
    '<label><input type="checkbox" name="smart_routing" '+(r.smart_routing===false?'':'checked')+'> '+t('smartRouting')+'</label>'+
    input(t('provider'),'provider',r.provider,'text','list="botProviders" placeholder="'+t('auto')+'"')+
    input(t('model'),'model',r.model,'text','list="botModels" placeholder="'+t('auto')+'"')+
    '<datalist id="botProviders">'+state.providers.map(p=>'<option value="'+esc(p.provider)+'" label="'+esc(statusLabel(p))+'">').join('')+'</datalist><datalist id="botModels"></datalist>'+
    '<label>'+t('speedMode')+'<select name="speed_mode">'+speedOptions(r.speed_mode)+'</select></label>'+
    '<small id="botAvailability"></small>',async d=>{
      const {name,role,system_instructions,difficulty,model}=d
      const provider=d.provider||state.core_models.find(m=>m.model===model&&m.online&&m.allowed)?.provider||''
      const routing={difficulty,provider,model,smart_routing:!!d.smart_routing,speed_mode:d.speed_mode||null}
      const saved=await api(bot.id?path:'bots',bot.id?'PUT':'POST',{name,role,system_instructions,routing,icon:newIcon})
      await load(saved.id)
    },bot.id?async()=>{await api(path,'DELETE');await load(null)}:null,true,bot.id?'save':'create')
  const {provider,model,speed_mode}=$('panel').querySelector('form').elements
  provider.oninput=model.oninput=()=>{
    const entries=modelOptions().filter(m=>m.model!=='auto'&&(!provider.value||!m.provider||m.provider===provider.value))
    $('botModels').innerHTML=entries.map(m=>'<option value="'+esc(m.model)+'" label="'+esc(info(m))+'">').join('')
    const selected=entries.find(m=>m.model===model.value&&m.online)||entries.find(m=>m.model===model.value)||
      state.providers.find(p=>p.provider===provider.value)
    $('botAvailability').textContent=selected?statusLabel(selected):''
    speed_mode.innerHTML=speedOptions(speed_mode.value,selected?.speed_modes)
  }
  provider.oninput()
  async function setIcon(data){
    let icon
    if(bot.id){
      const saved=await api(path+'/icon','POST',data)
      icon=saved.icon
      Object.assign(state.bots.find(b=>b.id===bot.id),{icon})
      sidebar()
      $('avatar').innerHTML=icons(current)
      last=''
    }else{
      icon=await api('icons/generate','POST',data)
      newIcon=data
    }
    $('iconView').src=icon.src
    $('iconView').hidden=false
  }
  $('iconFile').onchange=async e=>{
    const file=e.target.files[0]
    e.target.value=''
    if(file)await uploading(e.target,async()=>setIcon(await readIcon(file)))
  }
  onAction($('iconMake'),'generate',async()=>{
    const prompt=$('iconPrompt').value.trim()
    if(!prompt){$('iconPrompt').focus();return CANCELLED}
    await setIcon({prompt})
  })
  $('iconPrompt').onkeydown=e=>{
    if(e.key==='Enter'){
      e.preventDefault()
      $('iconMake').click()
    }
  }
  if(bot.id)onAction($('iconAuto'),'generate',()=>setIcon({}))
  if(!bot.id)return
  const system=bot.visibility_scope==='system_wide'
  $('panel').insertAdjacentHTML('afterbegin','<div class="row">'+badge(bot)+'<button id="scope">'+(system?'Limit to workspace':'Make system-wide')+'</button></div>')
  onAction($('scope'),'update',async()=>{
    if(!leaveForms($('panel')))return CANCELLED
    await api(path+'/scope','PATCH',{visibility_scope:system?'workspace':'system_wide'})
    await load(bot.id)
  })
  $('panel').insertAdjacentHTML('beforeend','<label>Upload icon to object storage<input id="icon" type="file" accept="image/png,image/jpeg,image/webp"></label>')
  $('icon').onchange=async e=>{
    const file=e.target.files[0]
    e.target.value=''
    if(file)await uploading(e.target,async()=>{
      const url=await readFile(file)
      await api('storage/objects','POST',{kind:'icon',bot_id:bot.id,content_type:file.type,content_base64:url.split(',')[1]})
      if(!hasEdits($('panel')))await load(bot.id)
    })
  }
  $('panel').insertAdjacentHTML('beforeend','<p>'+t('files')+'</p><div class="stack" id="files"></div>')
  for(const f of [...bot.files,{}]){
    const button=document.createElement('button')
    button.textContent=f.name||t('addFile')
    $('files').append(button)
    button.onclick=()=>{
      const url=path+'/files'+(f.id?'/'+f.id:'')
      async function refresh(){
        state=await api('state')
        current=state.bots.find(b=>b.id===bot.id)
        const form=$('panel').querySelector('form')
        const edited=form.dataset.formState
        if(edited)BlastoUI.setFormDirty(form,false)
        inspect(current)
        $('panel').querySelector('form').replaceWith(form)
        if(edited)BlastoUI.setFormDirty(form,edited)
      }
      editor(t('botFile'),input(t('filename'),'name',f.name,'text','required')+area(t('content'),'content',f.content,12),
        async d=>{await api(url,f.id?'PUT':'POST',d);await refresh()},
        f.id?async()=>{await api(url,'DELETE');await refresh()}:null)
    }
  }
}
function editRoom(x={}){
  const path='rooms/'+x.id
  editor(x.id?t('editRoom'):t('newRoom'),input(t('name'),'name',x.name,'text','required')+input(t('description'),'description',x.description)+'<small>'+t('groupBots')+'</small>'+
    state.bots.map(b=>'<label><input name="members" type="checkbox" value="'+b.id+'" '+(x.members?.includes(b.id)?'checked':'')+'> '+icon(b)+' '+esc(b.name)+'</label>').join('')+
    (!state.bots.length?'<small>'+t('first')+'</small>':''),async(d,data)=>{
      const saved=await api(x.id?path:'rooms',x.id?'PUT':'POST',{name:d.name,description:d.description,members:data.getAll('members')})
      await load(saved.id)
    },x.id?async()=>{await api(path,'DELETE');await load(null)}:null,false,x.id?'save':'create')
}
const health=()=>openView('health',t('health').replace('&amp;','&'),()=>Promise.all([api('health/status'),api('snapshots')]),([h,{snapshots}])=>{
  const v=version
  const kind=status=>({healthy:'success',recovering:'info'})[status]||'danger'
  const badge=status=>'<span class="pill pill-'+kind(status)+'">'+esc(status)+'</span>'
  const time=value=>value?esc(formatDateTime(value)):'Unknown'
  $('log').innerHTML='<div class="stack limited"><div class="row"><h2>Fleet</h2><button id="refresh">Refresh</button></div><div id="fleetStatus"></div>'+
    h.workers.map(w=>'<div class="row wrap"><div style="flex:1 1 12em;min-width:0">'+esc(w.id)+' '+badge(w.status)+'<small>'+esc(w.storage_backend||'Unknown')+' · '+time(w.last_context_sync_at)+'</small></div>'+
      '<button data-recover="'+esc(w.id)+'" '+(w.status==='recovering'?'disabled':'')+'>Recover</button></div>').join('')+
    '<hr><h2>Bot storage · '+esc(h.storage_backend)+'</h2><label>Backend for new objects<select id="backend">'+
    h.capabilities.storage_backends.runtime.map(b=>'<option '+(b===h.storage_backend?'selected':'')+'>'+esc(b)+'</option>').join('')+
    '</select></label><small>Configure bindings and secrets on the Worker first. Keep earlier backends available for reads.</small>'+
    '<button id="apply" class="primary">Save backend</button><hr><div class="row wrap"><h2>Snapshots</h2><button id="backup">Back up now</button></div>'+
    snapshots.map(s=>'<div class="row wrap"><div style="flex:1 1 12em;min-width:0">'+time(s.created_at)+'<small>'+esc(s.storage_backend)+' · '+s.size_bytes+' bytes</small></div>'+
      '<button data-restore="'+esc(s.id)+'">Restore</button></div>').join('')+'</div>'
  report($('fleetStatus'),{kind:kind(h.status),label:h.status,summary:'Core storage · '+(h.fleet.storage_backend||'Unknown')+
    ' · Last context sync · '+(formatDateTime(h.last_context_sync_at)||'Unknown')})
  const refresh=()=>{if(v===version)return health()}
  onAction($('refresh'),'check',refresh,{toast:false})
  onAction($('apply'),'save',async()=>{
    await api('storage/config','PUT',{backend:$('backend').value})
    await refresh()
  })
  onAction($('backup'),'create',async()=>{
    await api('snapshots','POST',{})
    await refresh()
  },{toast:()=>t('snapshotCreated')})
  $('log').querySelectorAll('[data-recover]').forEach(b=>onAction(b,'start',async()=>{
    const body={worker_id:b.dataset.recover}
    if(!await guardrails.preview('health/recover',body))return CANCELLED
    await api('health/recover','POST',body)
  },{once:true,toast:()=>t('recoveryRequested'),onSuccess(){b.disabled=true}}))
  $('log').querySelectorAll('[data-restore]').forEach(b=>onAction(b,'restore',async()=>{
    if(!confirm('Replace bots, groups and messages with this snapshot?'))return CANCELLED
    await api('snapshots/'+b.dataset.restore+'/restore','POST',{})
    await load(null)
  }))
})
const sourceControl=()=>openPanel(t('source'),()=>api('vcs/bindings'),bindings=>{
  const modal=$('modal')
  modal.classList.remove('wide')
  const options=state.capabilities.vcs_providers.map(p=>
    '<option value="'+esc(p)+'">'+esc(({github:'GitHub',bitbucket:'Bitbucket',origin:'Origin (Cursor/Grok)'})[p]||p)+'</option>').join('')
  modal.innerHTML='<form id="source"><div class="row"><h2>'+t('source')+'</h2><button type="button" class="icon-btn" id="dismiss" aria-label="'+t('close')+'">✕</button></div>'+
    '<div class="row"><label>Product<select name="product"><option>bots</option><option>core</option><option>vibe</option><option>blasto</option></select></label>'+
    '<label>Provider<select name="provider"><option value="">Auto from URL</option>'+options+'</select></label></div>'+
    input('Repository URL or owner/repo','repo')+
    '<button hidden disabled></button><div class="row"><button value="save">Save binding</button><button value="clear" class="btn-danger">Clear binding</button></div>'+
    '<div class="row"><button value="prs">Pull requests</button><button value="actions">Actions / pipelines</button></div>'+
    '<details><summary>New pull request</summary>'+input('Title','title')+input('Head branch','head')+input('Base branch','base','main')+
    area(t('description'),'description','',2)+'<button value="create">Create PR</button></details>'+
    '<details><summary>Inspect, review or merge</summary>'+input('PR number','number')+
    '<div class="row"><button value="view">View</button><button value="reviews">Reviews</button><button value="comments">Comments</button></div>'+
    area('Comment','body','',2)+'<div class="row"><button value="comment">Comment</button><button value="approve">Approve</button></div>'+
    '<button value="request_changes">Request changes</button>'+
    '<label>Merge strategy<select name="strategy"><option>merge</option><option>squash</option><option>rebase</option></select></label>'+
    '<div class="row"><button value="merge-status">Check mergeability</button><button value="merge">Merge…</button></div></details>'+
    '<details><summary>Manage runs</summary>'+input('Workflow or custom pipeline (optional for Bitbucket)','workflow')+
    input('Branch or ref','ref','main')+'<button value="trigger">Trigger run</button>'+input('Run ID or pipeline UUID','run')+
    '<button value="cancel">Cancel run…</button></details><div id="results" aria-live="polite"></div></form>'
  $('dismiss').onclick=()=>modal.close()
  const form=$('source'), fields=form.elements, out=$('results')
  function restore(){
    const product=fields.product.value, saved=bindings[product]
    fields.provider.value=saved?.provider||''
    fields.repo.value=saved?.repo||'blastoinc/'+product
    fields.number.value=fields.run.value=out.textContent=''
  }
  fields.product.onchange=restore
  restore()
  const buttons=form.querySelectorAll('button[value]')
  const actionVerbs={save:'save',clear:'delete',create:'create',comment:'send',approve:'approve',request_changes:'send',
    'merge-status':'check',merge:'work',trigger:'start',cancel:'cancel'}
  let working=false
  form.onsubmit=async e=>{
    e.preventDefault()
    const button=e.submitter,action=button?.value
    if(!action||working)return
    const {product,provider,repo,number,title,head,base,description,body,strategy,workflow,ref,run:runId}=Object.fromEntries(new FormData(form))
    const target={provider,repo}
    const get=path=>api('vcs/'+path+'?'+new URLSearchParams(target))
    const post=async(path,data)=>{
      const body={...target,...data}
      if(path!=='bindings'&&!await guardrails.preview('vcs/'+path,body))return
      return api('vcs/'+path,'POST',body)
    }
    const label=(provider||'auto')+' · '+repo
    async function submit(){
      if(action==='save'||action==='clear'){
        bindings=action==='save'?await post('bindings',{product}):await api('vcs/bindings?product='+product,'DELETE')
        restore()
        return action==='save'?'Binding saved':'Binding cleared'
      }
      if(action==='prs'||action==='actions')return get(action)
      if(action==='create')return post('prs',{title,head,base,body:description})
      if(action==='trigger')return post('actions/trigger',{workflow,ref})
      if(action==='cancel'){
        if(!runId)throw Error('Enter a run ID')
        if(confirm('Cancel run '+runId+' on '+label+'?'))return await post('actions/'+encodeURIComponent(runId)+'/cancel')
        return
      }
      if(!/^[1-9]\d*$/.test(number))throw Error('Enter a PR number')
      const pr='prs/'+number
      if(action==='view')return get(pr)
      if(action==='comment')return post(pr+'/comments',{body})
      if(action==='approve'||action==='request_changes')return post(pr+'/reviews',{event:action})
      if(action==='merge'){
        if(confirm('Merge PR #'+number+' on '+label+' using '+strategy+'? Origin may also merge parent PRs.'))return post(pr+'/merge',{method:strategy})
        return
      }
      return get(pr+'/'+action)
    }
    const verb=actionVerbs[action]
    const others=Array.from(buttons).filter(b=>b!==button)
    await run(button,verb||'load',async()=>{
      working=true
      others.forEach(b=>b.disabled=true)
      out.textContent=''
      try{
        const result=await submit()
        if(result===undefined)return CANCELLED
        out.textContent=action==='merge-status'?
          (result.mergeable===null?'Unknown':result.mergeable?'Mergeable':'Blocked')+'\n'+JSON.stringify(result.details,null,2):
          Array.isArray(result)?result.map(x=>x.title?'#'+(x.number??x.id)+' · '+x.title:
          x.uuid||x.status?[x.uuid??x.id,x.name??x.target?.ref_name,x.conclusion??x.status??x.state?.name].join(' · '):
          x.content?.raw||x.body||JSON.stringify(x)).join('\n')||'No results':
          typeof result==='string'?result:JSON.stringify(result,null,2)
      }finally{
        working=false
        others.forEach(b=>b.disabled=false)
      }
    },{once:true,toast:!!verb&&verb!=='check'})
  }
  if(!modal.open)modal.showModal()
})
const security=()=>openView('security',t('security'),()=>api('security'),s=>{
  $('log').innerHTML='<div class="stack limited"></div>'
  const root=$('log').firstChild
  if(s.sso_enabled){
    root.innerHTML='<p>'+t('ssoManaged')+'</p>'
    if(!s.installation_owner)return
  }
  function section(name,title,fields,enabled){
    if(s.sso_enabled)return
    const form=document.createElement('form')
    form.innerHTML='<h2>'+title+'</h2>'+fields+'<div class="row wrap"><button class="primary">'+t('save')+'</button>'+
      (enabled?'<button type="button" class="btn-danger">'+t('disable')+'</button>':'')+'</div><hr>'
    const path='security/'+name
    onSubmit(track(form),'save',async()=>{
      await api(path,'PUT',Object.fromEntries(new FormData(form)))
      BlastoUI.setFormDirty(form,false)
      if(!hasEdits(root))await security()
    })
    if(enabled)onAction(form.querySelector('button[type=button]'),'update',async()=>{
      if(!confirm(t('confirmDisable',{name:title})))return CANCELLED
      await api(path,'DELETE')
      await security()
    })
    root.append(form)
  }
  section('owner',t('owner'),input(t('username'),'username',s.username,'text','required')+
    input(t('recovery'),'email',s.email,'email')+
    input(t('current'),'current','','password','autocomplete="current-password" required')+
    input(t('newPassword'),'password','','password','autocomplete="new-password" minlength="8"'))
  section('github','GitHub'+(s.github?t('enabled'):''),
    '<small>'+t('callback')+'<br>'+esc(location.origin)+'/auth/github/callback</small>'+
    input(t('client'),'clientId',s.github?.clientId)+
    input(t('secret')+(s.github?t('stored'):''),'secret','','password','autocomplete="off"')+
    input(t('allowed'),'login',s.github?.login),s.github)
  section('access','Cloudflare Access'+(s.access?t('enabled'):''),
    input(t('domain'),'domain',s.access?.domain,'text','placeholder="myteam.cloudflareaccess.com"')+
    input(t('aud'),'aud',s.access?.aud)+input(t('email'),'email',s.access?.email,'email'),s.access)
  root.insertAdjacentHTML('beforeend','<h2>'+t('apiKey')+'</h2><div class="row"><button id="generate">'+
    (s.apiKey?t('rotate'):t('generate'))+'</button><button id="revoke" class="btn-danger" '+(s.apiKey?'':'hidden')+'>'+t('revoke')+'</button></div><div id="once"></div>')
  onAction($('generate'),'generate',async()=>{
    if(s.apiKey&&!confirm(t('replace')))return CANCELLED
    if(!leaveForms(root))return CANCELLED
    const {key}=await api('security/apiKey','POST')
    await security()
    $('once').innerHTML=input(t('copy'),'key',key,'text','readonly')
  })
  onAction($('revoke'),'update',async()=>{
    if(!confirm(t('confirmRevoke')))return CANCELLED
    await api('security/apiKey','DELETE')
    await security()
  })
})
function workspace(title,body){
  const modal=$('modal')
  modal.classList.add('wide')
  modal.onclose=()=>modal.classList.remove('wide')
  modal.innerHTML='<div class="stack"><div class="row"><h2>'+esc(title)+'</h2><button id="dismiss" class="icon-btn" aria-label="'+t('close')+'">✕</button></div>'+body+'</div>'
  $('dismiss').onclick=()=>closeDialog(modal)
  if(!modal.open)modal.showModal()
}
const contextCategories=['background','interest','preference','convention','project_learning','goal']
function categorySelect(value,all=false){
  return '<select name="category" aria-label="Category">'+(all?'<option value="">All categories</option>':'')+
    contextCategories.map(c=>'<option value="'+c+'" '+(value===c?'selected':'')+'>'+c.replace('_',' ')+'</option>').join('')+'</select>'
}
const contextPanel=()=>openPanel(t('context'),()=>api('context/system?q=&category='),data=>drawContext(data))
function drawContext(data,q='',category=''){
  const path='context/system'
  // Other entries on this panel may have unsaved edits, so ask before redrawing them.
  async function show(q,category){
    const next=await api(path+'?'+new URLSearchParams({q,category}))
    if($('modal').open&&$('filters')&&leaveForms($('modal')))drawContext(next,q,category)
  }
  const entry=e=>'<form class="entry"><div class="row">'+categorySelect(e.category||'preference')+
    '<label><input name="pinned" type="checkbox" '+(e.pinned?'checked':'')+'> Pin</label></div>'+
    '<textarea name="content" aria-label="Context" required placeholder="What should Blasto Bots remember?">'+esc(e.content)+'</textarea>'+
    '<div class="row"><button class="primary">'+(e.id?t('save'):'Add entry')+'</button>'+
    (e.id?'<button type="button" class="btn-danger">Forget</button><small>'+esc(e.source_service)+' · v'+e.version+'</small>':'')+'</div></form>'
  workspace(t('context'),'<details><summary>Learning and peer settings</summary><form id="peers">'+
    '<label><input type="checkbox" name="auto_learn" '+(data.auto_learn?'checked':'')+'> Automatically learn from chat and worksheets</label>'+
    input(t('url'),'core_url',data.peers.core_url,'url')+input('Blasto Vibe URL','vibe_url',data.peers.vibe_url,'url')+
    input('Blasto Bots URL','bots_url',data.peers.bots_url,'url')+
    '<small>Sync shares all entries, including forgotten records, with the configured Blasto Core and Blasto Vibe servers.</small>'+
    '<div class="row"><button>Save settings</button><button value="sync">Save and sync</button></div></form></details>'+
    entry({})+'<form id="filters"><div class="row"><input name="q" aria-label="Search" placeholder="Search" value="'+esc(q)+'">'+categorySelect(category,true)+
    '<button>Filter</button></div></form>'+data.entries.map(entry).join('')+(data.entries.length?'':'<small>No matching entries</small>'))
  onSubmit($('filters'),'load',()=>{
    const f=new FormData($('filters'))
    return show(f.get('q'),f.get('category'))
  },{toast:false})
  const peers=track($('peers'))
  peers.onsubmit=e=>{
    e.preventDefault()
    const sync=e.submitter?.value==='sync'
    return run(e.submitter||peers.querySelector('button'),sync?'sync':'save',async()=>{
      const f=new FormData(peers)
      await api(path+'/settings','PUT',{...Object.fromEntries(f),auto_learn:f.has('auto_learn')})
      const result=sync&&await api(path+'/sync','POST',{})
      BlastoUI.setFormDirty(peers,'saved')
      await show(q,category)
      return result
    },{form:peers,toast(result){
      if(result?.failed_peers.length)notify('Failed to reach '+result.failed_peers.join(', '),'warning')
      return result?'Merged '+result.merged_count+' entries':t('saved')
    }})
  }
  document.querySelectorAll('#modal .entry').forEach((form,i)=>{
    const item=data.entries[i-1],url=item?path+'/'+encodeURIComponent(item.id):path+'/learn'
    onSubmit(track(form),item?'save':'create',async()=>{
      const f=new FormData(form)
      const entry={...Object.fromEntries(f),pinned:f.has('pinned')}
      await api(url,item?'PATCH':'POST',item?entry:{entry,explicit:true})
      BlastoUI.setFormDirty(form,'saved')
      if(!item)form.reset()
      await show(q,category)
    })
    if(item)onAction(form.querySelector('button[type=button]'),'delete',async()=>{
      if(!confirm('Forget this entry across synced services?'))return CANCELLED
      await api(url,'DELETE')
      BlastoUI.setFormDirty(form,false)
      form.hidden=true
      await show(q,category)
    })
  })
}

function questionForms(log,messages,submit,offset=0){
  for(let i=messages.findLastIndex(m=>m.sender_type==='user')+1;i<messages.length;i++){
    const q=messages[i].human_question
    if(!q)continue
    const form=document.createElement('form')
    form.innerHTML=choices(q)+'<button class="primary">'+t('respondThread')+'</button>'
    onSubmit(form,'send',()=>submit(readChoice(form,q)),{toast:false,once:true})
    log.children[i+offset].append(form)
  }
}
function choices(q,a={}){
  const value=a.value??q.default_value
  const options=q.options||[]
  const selected=v=>value===undefined?options.some(o=>o.value===v&&o.recommended):[].concat(value).includes(v)
  const label=o=>esc(o.label)+(o.recommended?' ★ Recommended':'')+(o.description?' - '+esc(o.description):'')
  let body=input('Answer','value',value)
  if(q.input_type==='select')body='<select name="value" aria-label="Answer"><option value="">Choose…</option>'+
    options.map(o=>'<option value="'+esc(o.value)+'" '+(selected(o.value)?'selected':'')+'>'+label(o)+'</option>').join('')+'</select>'
  if(q.input_type==='multiselect')body=options.map(o=>'<label><input type="checkbox" name="value" value="'+esc(o.value)+'" '+
    (selected(o.value)?'checked':'')+'> '+label(o)+'</label>').join('')
  return body+(q.allow_custom?input('Custom answer','custom',a.custom):'')+input('Note (optional)','note',a.note)
}
function readChoice(el,q){
  const values=Array.from(el.querySelectorAll('[name=value]')).filter(x=>x.type!=='checkbox'||x.checked).map(x=>x.value)
  return {selected:q.input_type==='multiselect'?values:values[0],custom:el.querySelector('[name=custom]')?.value,note:el.querySelector('[name=note]').value}
}
const worksheets=()=>openPanel(t('plans'),()=>api('worksheets'),({worksheets:list})=>{
  workspace(t('plans'),'<form id="createSheet">'+input('Goal','goal','','text','required')+
    '<button class="primary">Create worksheet</button></form>'+list.map(w=>'<button class="sheet">'+esc(w.title)+' · '+esc(w.status)+'</button>').join(''))
  onSubmit($('createSheet'),'create',async()=>
    showSheet((await api('worksheets','POST',{goal:new FormData($('createSheet')).get('goal')})).worksheet))
  document.querySelectorAll('.sheet').forEach((b,i)=>
    onAction(b,'load',async()=>showSheet((await api('worksheets/'+list[i].id)).worksheet),{toast:false}))
})
function showSheet(w){
  if(!$('modal').open)return
  const path='worksheets/'+w.id
  const questions=w.sections.flatMap(s=>s.questions)
  workspace(w.title,'<small>'+esc(w.summary)+' · '+esc(w.status)+'</small><div class="row jumps"><button id="back">All worksheets</button>'+
    w.sections.map(s=>'<button class="jump">'+esc(s.title)+'</button>').join('')+'</div>'+
    '<label id="count" for="progress"></label><progress id="progress" max="'+questions.length+'"></progress><form id="decisions">'+
    w.sections.map(s=>'<h3>'+esc(s.title)+'</h3>'+esc(s.summary)+s.questions.map(q=>
      '<fieldset class="stack"><legend>'+esc(q.prompt)+'</legend>'+esc(q.note)+choices(q,w.answers[q.id])+'</fieldset>').join('')).join('')+
    '<div class="row jumps"><button value="save">Save draft</button><button value="export">Export Markdown</button>'+
    '<button class="primary" value="submit">Submit &amp; Apply Decisions</button></div></form>')
  $('back').onclick=()=>{if(leaveForms($('modal')))worksheets()}
  const form=track($('decisions'))
  document.querySelectorAll('.jump').forEach((b,i)=>b.onclick=()=>form.querySelectorAll('h3')[i].scrollIntoView())
  const answers=()=>Object.fromEntries(Array.from(form.querySelectorAll('fieldset'),(el,i)=>[questions[i].id,readChoice(el,questions[i])]))
  form.oninput=()=>{
    const n=Object.values(answers()).filter(a=>a.selected?.length||a.custom?.trim()).length
    $('count').textContent=n+' of '+questions.length+' answered'
    $('progress').value=n
  }
  form.oninput()
  let initial=JSON.stringify(answers())
  const save=async action=>{
    const data={answers:answers()}
    if(action==='export'){
      if(initial!==JSON.stringify(data.answers)){
        await api(path,'PATCH',data)
        initial=JSON.stringify(data.answers)
      }
      const {markdown}=await api(path+'?format=markdown')
      const link=document.createElement('a')
      link.href=URL.createObjectURL(new Blob([markdown],{type:'text/markdown'}))
      link.download='blasto-plan.md'
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),1000)
      return
    }
    const apply=action==='submit'
    showSheet((await api(path+(apply?'/submit':''),apply?'POST':'PATCH',data)).worksheet)
    $('modal').scrollTop=0
  }
  form.onsubmit=e=>{
    e.preventDefault()
    const button=e.submitter||form.querySelector('.primary'),action=button.value
    return run(button,action==='submit'?'send':action==='export'?'load':'save',()=>save(action),{form,toast:action!=='export'})
  }
}
function licensePanel(root=$('modal')){
  const panel=document.createElement('div')
  panel.className='license stack'
  panel.innerHTML='<div class="row"><strong>'+t('licenseTitle')+'</strong></div><div class="licenseStatus"></div>'+
    '<form><label>'+t('licenseKey')+'<input name="license_key" type="password" autocomplete="off" placeholder="BLASTO-…" required></label>'+
    '<button>'+t('licenseActivate')+'</button></form>'+
    '<form><label>'+t('licenseEmail')+'<input name="email" type="email" autocomplete="email" required></label>'+
    '<label>'+t('licenseCode')+'<input name="code" autocomplete="off" required></label><button>'+t('licenseRedeem')+'</button></form>'
  root.append(panel)
  const host=panel.querySelector('.licenseStatus')
  function show(s){
    report(host,{kind:s.valid?'success':'danger',
      label:s.mode==='self_hosted'?'Self-hosted':[(s.plan||'').replaceAll('_',' '),s.status].filter(Boolean).join(' · '),
      summary:[
        s.trial_days_remaining!=null?s.trial_days_remaining+' trial days left':'',
        s.expires_at?'Expires '+formatDateTime(s.expires_at):'',
        s.mode==='grace'?'Offline grace until '+formatDateTime(s.grace_until):''
      ].filter(Boolean).join(' · ')})
  }
  async function check(){
    showLoading(host)
    try{show(await api('license/status'))}
    catch(error){showFailed(host,error,check)}
  }
  panel.querySelectorAll('form').forEach((form,i)=>onSubmit(form,'update',async()=>{
    show(await api('license/'+(i?'redeem':'activate'),'POST',Object.fromEntries(new FormData(form))))
    form.reset()
  },{toast:()=>t('licenseActivated')}))
  check()
}
const pickProject=(id,linked)=>openPanel(t('linkVibe'),()=>api('vibe/projects'),({projects})=>{
  editor('Vibe project','<label>Share future messages and bot replies with<select name="project_id"><option value="">No project</option>'+
    projects.map(p=>'<option value="'+esc(p.id)+'" '+(linked===p.id?'selected':'')+'>'+
      esc((p.parent_id?(projects.find(x=>x.id===p.parent_id)?.name||'Subproject')+' / ':'')+p.name)+'</option>').join('')+
    '</select></label><small>Save to refresh project context.</small>',async d=>{
      await api('threads/'+id+'/link-vibe','POST',{project_id:d.project_id||null})
      if(current?.id===id)select(id)
    })
})
function createInVibe(id,project){
  // A retry after a failed sync must not create the item twice.
  let created=false
  editor('Create in Vibe','<label>Type<select name="type">'+
    (project?'<option value="create_task">Task</option><option value="create_artifact">Artifact</option><option value="create_subproject">Subproject</option>':'')+
    '<option value="project">New project</option></select></label>'+
    (project?'<small>Linked to '+esc(project.name)+'</small>':'')+
    input(t('name'),'name','','text','required')+area('Details','description',$('draft').value),async d=>{
      if(d.type==='project')await api('vibe/projects','POST',{name:d.name,description:d.description})
      else{
        if(!created)await api('vibe/projects/'+encodeURIComponent(project.id)+'/actions','POST',{...d,content:d.description})
        created=true
        await api('vibe/context/sync','POST',{thread_id:id,project_id:project.id})
      }
      if(current?.id===id)select(id)
    },null,false,'create',{once:true})
}
const storage=()=>openPanel(t('storageSetup'),()=>api('storage/config'),({config,database_status:status})=>{
  const schema=${JSON.stringify(fields)}
  const sections=Object.keys(schema)
  const names={hyperdrive:t('databaseRecommended',{name:t('databaseHyperdrive')}),d1:t('databaseD1'),durable_object:t('databaseBuiltIn'),mysql:t('databaseDirect')}
  const providers={database:status?.pinned?[status.active]:['hyperdrive','d1','durable_object'],object_storage:Object.keys(schema.object_storage)}
  const bindings={hyperdrive:'HYPERDRIVE',d1:'DB'}
  const editable=sections.filter(k=>k!=='database'||!status?.pinned)
  function read(){
    return Object.fromEntries(editable.map(k=>[k,{provider:$(k).value,...Object.fromEntries(
      [...$(k+'Fields').querySelectorAll('input')].filter(el=>el.value).map(el=>[el.name,el.value]))}]))
  }
  editor(t('storageSetup'),'<small>'+t('storageNote')+'</small>'+
    '<small>'+(!status?t('databaseOwner'):t('databaseActive',{name:t(${JSON.stringify(labels)}[status.active])})+' · '+
      (status.error?esc(status.error):status.active==='durable_object'?t('databaseAdvice'):t('databasePending',{count:status.pending_writes}))+
      (status.pinned?' '+t('databasePinned'):''))+'</small>'+
    sections.map(k=>'<label>'+(k==='database'?t('databaseLabel'):t('objectStorageLabel'))+'<select id="'+k+'"'+(editable.includes(k)?'':' disabled')+'>'+
      providers[k].map(p=>'<option value="'+p+'">'+(k==='database'?names[p]:p)+'</option>').join('')+'</select></label><div class="stack" id="'+k+'Fields"></div>').join('')+
    '<button type="button" id="validate">Test configuration</button><div id="checks"></div>',async()=>{
      const {database_status:saved}=await api('storage/config','PUT',read())
      if(saved&&!saved.pinned&&saved.active!==$('database').value)throw Error(t('databaseWaiting'))
    })
  for(const k of editable){
    $(k).value=config[k].provider
    $(k).onchange=()=>{
      $('checks').replaceChildren()
      $(k+'Fields').innerHTML=schema[k][$(k).value].map(name=>input(name.replaceAll('_',' '),name,config[k].provider===$(k).value?config[k][name]:name==='binding'?bindings[$(k).value]:'')).join('')
    }
    $(k).onchange()
  }
  onAction($('validate'),'check',async()=>{
    const {ok,checks}=await api('storage/test','POST',read())
    report($('checks'),{kind:ok?'success':'danger',label:t(ok?'configValid':'configInvalid'),
      summary:ok?'No network calls made.':checks.filter(c=>!c.ok).map(c=>c.field+' · '+c.message).join(' · ')})
  },{toast:false})
})
function delivery(result){
  if(result.delivery==='failed')throw Error(t('deliveryFailed'))
  return {sent:'Accepted by Cloudflare',outbox:'Saved to dev outbox only'}[result.delivery]
}
function emailTest(refresh){
  onAction($('mailTest'),'send',async()=>{
    const result=await api('email/test','POST',{})
    const message=delivery(result)
    await refresh(message)
    return message
  },{once:true,toast:message=>message})
}
const testButton='<button type="button" id="mailTest">Send test email</button>'
const walkthrough=update=>openPanel(t('walkthrough'),()=>walkthroughStatus(update),drawWalkthrough)
const walkthroughStatus=update=>update?api('setup/walkthrough/progress','POST',update):api('setup/walkthrough')
function drawWalkthrough(w){
  state.walkthrough_dismissed=w.dismissed
  $('walk').textContent=t('walkthrough')
  const refresh=async update=>{
    const next=await walkthroughStatus(update)
    if($('modal').open&&$('paired'))drawWalkthrough(next)
  }
  workspace(t('walkthrough'),
    '<div class="checklist">'+w.steps.map((step,i)=>'<span>'+ (i+1)+'. '+esc(step.label)+'</span><small class="'+esc(step.status)+'">'+esc(step.status)+'</small>').join('')+'</div>'+
    '<small>Save your email in Security. Configure companion URLs in Worker settings. Pair with the workspace URL and an API key from Security.</small>'+
    '<label><input type="checkbox" id="paired" '+(w.mobile?'checked':'')+'> I connected my mobile app</label>'+
    '<div class="row actions">'+testButton+'<button id="refresh">Refresh checks</button><button id="hideWalk">'+t('dismiss')+'</button></div>')
  $('paired').onchange=async e=>{
    const box=e.target
    box.disabled=true
    try{
      await refresh({mobile:box.checked})
      notify(t('saved'))
    }catch(error){
      box.checked=!box.checked
      box.disabled=false
      throw error
    }
  }
  onAction($('refresh'),'check',()=>refresh(),{toast:false})
  onAction($('hideWalk'),'save',async()=>{
    await api('setup/walkthrough/progress','POST',{dismissed:true})
    $('modal').close()
    state.walkthrough_dismissed=true
    $('walk').textContent=t('reopen')+t('walkthrough')
  })
  emailTest(()=>refresh())
}
const categories={human_needed:'Human input and Planning Worksheets',bot_activity:'Bot milestones',worker_health:'Worker health and rollout alerts'}
async function recoveryPanel(root){
  if(!root.childElementCount)showLoading(root)
  try{
    const [h,{snapshots}]=await Promise.all([api('migrations/status'),api('recovery/snapshots')])
    const w=h.watchdog
    const status={current:t('migrationCurrent'),pending:t('migrationPending'),blocked:t('migrationBlocked')}
    const labels={'Before migration':t('beforeMigration'),'Before rollback':t('beforeRollback'),'Manual snapshot':t('manualSnapshot')}
    root.innerHTML='<strong>'+t('systemRecovery')+'</strong>'+
      '<div data-status></div>'+
      '<label>'+t('snapshotCount',{count:snapshots.length})+'<select>'+
      snapshots.map(x=>'<option value="'+esc(x.id)+'" '+(x.is_last_known_good?'selected':'')+'>'+
        (x.is_last_known_good?t('lastGood')+' · ':'')+esc(Object.hasOwn(labels,x.label)?labels[x.label]:x.label)+' · v'+x.schema_version+' · '+
        esc(formatDateTime(x.created_at))+'</option>').join('')+'</select></label>'+
      '<div class="row wrap"><button type="button" data-action="recovery/snapshots">'+t('createSnapshot')+'</button>'+
      '<button type="button" data-action="migrations/run">'+t('runMigrations')+'</button>'+
      '<button type="button" class="btn-danger" data-action="recovery/rollback" '+(snapshots.length?'':'disabled')+'>'+t('rollback')+'</button></div>'
    report(root.querySelector('[data-status]'),{kind:h.safe_mode?'danger':{pending:'warning',blocked:'danger'}[h.migration_status]||'success',
      label:t('schemaStatus',{version:h.schema_version,status:status[h.migration_status]}),
      summary:(h.safe_mode?t('safeOn'):t('safeOff'))+' · '+t('watchdog',{count:w.crashes,limit:w.threshold,minutes:w.window_ms/60000})})
    const buttons=root.querySelectorAll('[data-action]')
    buttons.forEach(button=>{
      const path=button.dataset.action
      const rollback=path==='recovery/rollback'
      const migrate=path==='migrations/run'
      onAction(button,rollback?'restore':migrate?'work':'create',async()=>{
        if(rollback&&!confirm(t('confirmRollback')))return CANCELLED
        const others=Array.from(buttons).filter(b=>b!==button&&!b.disabled)
        others.forEach(b=>b.disabled=true)
        try{
          await api(path,'POST',rollback?{snapshot_id:root.querySelector('select').value}:{})
          if(rollback||h.safe_mode&&migrate)return location.reload()
          await recoveryPanel(root)
        }finally{others.forEach(b=>b.disabled=false)}
      },{toast:rollback?true:()=>t(migrate?'migrationsDone':'snapshotCreated')})
    })
  }catch(error){
    root.replaceChildren()
    showFailed(root,error,()=>recoveryPanel(root))
  }
}
const waitlistPage=page=>api('waitlist?page='+page+'&limit=20')
const waitlistPanel=()=>openPanel(t('waitlistTitle'),()=>waitlistPage(1),drawWaitlist)
function drawWaitlist(data){
  const {page}=data
  const selected=new Set()
  const pending=data.requests.filter(row=>row.status==='pending')
  const rows=data.requests.map(row=>{
    const open=row.status==='pending'
    return '<div class="waitlist-row">'+(open?'<input type="checkbox" data-wait="'+esc(row.id)+'" aria-label="'+esc(t('waitlistSelectRow',{name:row.name}))+'">':'<span></span>')+
      '<div><strong>'+esc(row.name)+'</strong><small>'+esc(row.email)+(row.company?' · '+esc(row.company):'')+'</small>'+
      '<small>'+esc(row.status==='approved'?t('waitlistApproved'):t('waitlistPendingStatus'))+' · '+esc(formatDateTime(row.created_at))+'</small></div>'+
      (open?'<button type="button" data-approve="'+esc(row.id)+'">'+t('waitlistApprove')+'</button>':'')+'</div>'
  }).join('')||'<p>'+t('waitlistEmpty')+'</p>'
  workspace(t('waitlistTitle'),
    '<div class="row wrap"><label><input type="checkbox" id="waitlistAll"'+(pending.length?'':' disabled')+'> '+t('waitlistSelectAll')+'</label>'+
    '<span class="badge" id="waitlistCount">'+t('waitlistSelected',{count:0})+'</span>'+
    '<button type="button" id="waitlistBulk" class="primary" disabled>'+t('waitlistApproveSelected')+'</button></div>'+
    '<div id="waitlistRows">'+rows+'</div>'+
    '<div class="row"><button type="button" id="waitlistPrev"'+(data.has_prev?'':' disabled')+'>'+t('waitlistPrev')+'</button>'+
    '<small>'+t('waitlistPage',{page:data.page,pages:data.total_pages})+' · '+t('waitlistTotal',{count:data.total})+'</small>'+
    '<button type="button" id="waitlistNext"'+(data.has_next?'':' disabled')+'>'+t('waitlistNext')+'</button></div>')
  const show=async page=>{
    const next=await waitlistPage(page)
    if($('modal').open&&$('waitlistRows'))drawWaitlist(next)
  }
  const refresh=()=>{
    $('waitlistCount').textContent=t('waitlistSelected',{count:selected.size})
    $('waitlistBulk').disabled=!selected.size
    $('waitlistAll').checked=pending.length>0&&pending.every(row=>selected.has(row.id))
  }
  const emailNote=status=>status==='sent'?t('waitlistEmailSent'):status==='error'?t('waitlistEmailError'):t('waitlistEmailSkipped')
  $('modal').querySelectorAll('[data-wait]').forEach(box=>{
    box.onchange=()=>{box.checked?selected.add(box.dataset.wait):selected.delete(box.dataset.wait);refresh()}
  })
  $('waitlistAll').onchange=()=>{
    selected.clear()
    $('modal').querySelectorAll('[data-wait]').forEach(box=>{box.checked=$('waitlistAll').checked;if(box.checked)selected.add(box.dataset.wait)})
    refresh()
  }
  $('modal').querySelectorAll('[data-approve]').forEach(button=>onAction(button,'approve',async()=>{
    const result=await api('waitlist/'+button.dataset.approve+'/approve','POST',{})
    await show(page)
    return result
  },{toast:result=>emailNote(result.email)}))
  onAction($('waitlistBulk'),'approve',async()=>{
    const result=await api('waitlist/approve','POST',{ids:[...selected]})
    await show(page)
    return result
  },{toast:result=>t('waitlistBulkDone',{approved:result.approved.length,skipped:result.skipped.length,failed:result.failed.length,emails:result.emails_sent})})
  onAction($('waitlistPrev'),'load',()=>show(page-1),{toast:false})
  onAction($('waitlistNext'),'load',()=>show(page+1),{toast:false})
}
const settings=()=>openPanel(t('settings'),()=>Promise.all([api('email/status'),api('notifications/email/preferences')]),([mail,prefs])=>{
  const controls='<div class="stack" data-separate><hr><h3>Cloudflare Email Sending</h3><small id="mailState">'+
    (mail.configured?(mail.tested?'Test accepted':'Configured · test pending'):'Dev outbox only')+' · '+esc(mail.from.email)+'</small>'+
    testButton+'<small>'+esc(mail.email||'Add your email in Security')+(mail.verified?' · verified':'')+'</small>'+
    (mail.email&&!mail.verified?'<button type="button" id="resend">Request verification code</button>'+input('Verification code','code')+'<button type="button" id="verify">Verify Email</button>':'')+
    '<h3>Email Notification Preferences</h3><small>Verify your address to receive notifications. Security and recovery emails are always enabled.</small>'+
    Object.entries(categories).map(([key,label])=>'<label><input type="checkbox" name="'+key+'" '+(prefs[key]?'checked':'')+'> '+label+'</label>').join('')+
    '<button type="button" id="savePrefs">Save email preferences</button>'+
    input('Invite by email · grants no access','recipient')+'<button type="button" id="invite">Send invitation</button></div>'
  const s=state.settings
  const choices=modelOptions()
  choices.splice(1,0,...state.providers.map(p=>({...p,model:'auto'})))
  const savedModel={model:s.default_model,provider:s.default_provider}
  if(!choices.some(m=>modelKey(m)===modelKey(savedModel)))
    choices.push({...state.models.find(m=>m.model===savedModel.model),...savedModel})
  editor(t('settings'),'<h3 id="appearanceTitle">'+t('appearance')+'</h3><div class="appearance"><span id="themeLabel">'+t('theme')+'</span>'+
    '<div data-blasto-theme-control aria-labelledby="appearanceTitle themeLabel"></div></div><small>'+t('themeHelp')+'</small><hr>'+
    '<div id="recoveryPanel" class="stack"></div>'+
    '<button type="button" id="openVault">'+t('vault')+'</button>'+input(t('url'),'core_url',s.core_url,'url',s.url_locked?'disabled':'')+
    input(t('token')+(s.has_token?t('stored'):'') ,'core_token','','password',s.token_locked?'disabled':'autocomplete="new-password"')+
    input(t('vibeUrl'),'vibe_url',s.vibe_url,'url',s.vibe_url_locked?'disabled':'')+
    input(t('vibeToken')+(s.has_vibe_token?t('configuredToken'):''),'vibe_token','','text',s.vibe_token_locked?'disabled':'placeholder="VIBE_API_TOKEN"')+
    '<button type="button" id="storage">'+t('storageSetup')+'</button>'+
    input(t('project'),'core_project',s.core_project)+input(t('path'),'core_submit_path',s.core_submit_path)+
    input(t('hops'),'max_hops',s.max_hops,'number','min="0" required')+input(t('timeout'),'poll_timeout_s',s.poll_timeout_s,'number','min="1" required')+
    '<label>'+t('chatDefault')+'<select name="default_model">'+options(choices,modelKey(savedModel))+'</select></label>'+
    '<label>'+t('speedMode')+'<select name="speed_mode">'+speedOptions(s.speed_mode)+'</select></label>'+
    '<small>'+t('routingHelp')+'</small><small>'+t(state.auto_model_selection?'routerOn':'routerOff')+'</small>'+
    '<button type="button" id="settingsAiKeys">'+t('aiKeys')+'</button>'+
    '<label>'+t('voiceDefault')+'<select name="voice_model">'+options(state.voice_models,s.voice_model)+'</select></label>'+
    (s.core_url?'<a href="'+esc(s.core_url)+'" target="_blank" rel="noopener noreferrer">'+t('integrations')+'</a>':'')+
    '<small>'+t('onboarding')+(state.onboarding.complete?t('complete'):t('progress'))+'</small>'+
    '<button type="button" id="restart">'+t('restart')+'</button><button type="button" id="sync">'+t('sync')+'</button>'+
    '<button type="button" id="test">'+t('test')+'</button><small>'+t('tests')+'</small><div id="status"></div>'+controls,async d=>{
      for(const key of [...Object.keys(categories),'code','recipient'])delete d[key]
      if(!d.vibe_token)delete d.vibe_token
      if(!d.core_token)delete d.core_token
      const selection=choices.find(m=>modelKey(m)===d.default_model)
      d.default_model=selection.model
      d.default_provider=selection.provider||''
      await api('settings','PUT',{...d,max_hops:+d.max_hops,poll_timeout_s:+d.poll_timeout_s})
      await load()
    })
  BlastoUI.syncThemeControls()
  $('openVault').onclick=openVault
  $('settingsAiKeys').onclick=openAiKeys
  const profile=$('modal').querySelector('form').elements
  profile.default_model.onchange=()=>{
    const selected=choices.find(m=>modelKey(m)===profile.default_model.value)
    profile.speed_mode.innerHTML=speedOptions(profile.speed_mode.value,selected?.speed_modes)
  }
  profile.default_model.onchange()
  onAction($('savePrefs'),'save',async()=>{
    const updates={}
    for(const key of Object.keys(categories))updates[key]=$('modal').querySelector('[name="'+key+'"]').checked
    await api('notifications/email/preferences','PUT',updates)
  })
  emailTest(message=>{$('mailState').textContent=message})
  onAction($('invite'),'send',async()=>
    delivery(await api('invites','POST',{email:$('modal').querySelector('[name=recipient]').value})),{once:true,toast:message=>message})
  if($('resend')){
    onAction($('resend'),'send',async()=>delivery(await api('auth/verify-email/request','POST',{})),{once:true,toast:message=>message})
    onAction($('verify'),'check',async()=>{
      await api('auth/verify-email/confirm','POST',{token:$('modal').querySelector('[name=code]').value})
    },{toast:()=>t('emailVerified'),onSuccess(){$('verify').disabled=$('resend').disabled=true}})
  }
  recoveryPanel($('recoveryPanel'))
  licensePanel()
  $('storage').onclick=()=>{if(leaveForms($('modal')))storage()}
  onAction($('restart'),'start',async()=>{
    if(!leaveForms($('modal')))return CANCELLED
    await api('onboarding','POST',{action:'restart'})
    $('modal').close()
    await load('setup')
  })
  onAction($('sync'),'sync',()=>api('onboarding','POST',{action:'sync'}),{toast:()=>t('synced')})
  onAction($('test'),'check',async()=>{
    report($('status'),{kind:'info',label:t('testing'),progress:true})
    try{
      const {status}=await api('core/test')
      report($('status'),{kind:status===t('connected')?'success':'warning',label:t('test'),summary:status})
    }catch(error){
      $('status').replaceChildren()
      throw error
    }
  },{toast:false})
})
$('language').onchange=async e=>{
  if(!leaveForms()){e.target.value=document.documentElement.lang;return}
  const preferred_language=e.target.value
  e.target.disabled=true
  try{
    await api('settings','PUT',{preferred_language})
    document.cookie='bots_language='+preferred_language+'; Path=/; SameSite=Lax; Max-Age=31536000; Secure'
    const views={security,health,workers}
    const view=Object.keys(views).find(id=>$(id)?.hasAttribute('aria-current'))
    await load()
    await views[view]?.()
    notify(t('saved'))
  }catch(error){
    e.target.value=document.documentElement.lang
    throw error
  }finally{e.target.disabled=false}
}
const {openRemote,openVault}=(()=>{
${remoteScript}
return {openRemote,openVault}
})()
${switcherScript(lang)}
${helpScript}
${aiKeysScript}
${schedulesScript}
${trustScript}
load().then(helpCenter.shortcut)
</script></html>`
}

const escapeAttr = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")
const escapeHtml = (value: string) => escapeAttr(value).replaceAll(">", "&gt;")
const turnstileWidget = (siteKey: string, action: string) =>
  siteKey ? `<div class="cf-turnstile" data-sitekey="${escapeAttr(siteKey)}" data-action="${action}" style="max-width:100%;overflow-x:auto"></div>` : ""
const authErrorCss = `.auth-error{display:flex;align-items:flex-start;gap:12px;text-align:left;background:#9b1c1c;color:#fff;border:3px solid #5c1010;border-radius:12px;padding:16px 18px;margin:16px 0;font-size:1.15rem;font-weight:700;line-height:1.35;box-shadow:0 0 0 3px #fecaca}
.auth-error[hidden]{display:none}
.auth-error:focus{outline:3px solid #fff;outline-offset:3px}
.auth-error-icon{flex:0 0 auto;width:1.7rem;height:1.7rem;border-radius:50%;background:#fff;color:#9b1c1c;display:flex;align-items:center;justify-content:center;font-size:1.25rem;font-weight:800;line-height:1}
.auth-error-text{flex:1;font-weight:700}
#notice{margin:12px 0;font-weight:600}`
// Shared look of the pages people see before the app opens.
const authHead = `${pageHead}
<style>
${baseStyle}
body{display:flex;flex-direction:column;min-height:100dvh;margin:0;font-size:16px}
.auth-card{width:min(420px,calc(100% - 32px));margin:auto;padding:24px;background:var(--blasto-surface-glass);border:1px solid var(--blasto-card-line);border-top:3px solid var(--blasto-module-accent);border-radius:var(--blasto-radius-card);box-shadow:var(--blasto-shadow-raised);text-align:center}
h1{margin:16px 0 0;font:700 26px/1.2 var(--blasto-font-display)}
h2{margin:8px 0 16px;font:600 18px/1.3 var(--blasto-font-heading)}
.auth-card label{display:block;margin:12px 0;color:var(--muted);text-align:left}
.auth-card input,.auth-card select{display:block;width:100%;margin-top:6px}
.auth-card form>button,.auth-card .primary{width:100%;margin:12px 0}
summary{display:flex;align-items:center;justify-content:center;min-height:44px;color:var(--blasto-accent-text);cursor:pointer}
a:not(.primary){display:inline-flex;align-items:center;min-height:44px}
${switcherStyle}
${authErrorCss}
</style></head>
${pageBody}`
const authBar = (lang: Language, urls: Record<string, string> = {}, hostname = "") =>
  `<header class="blasto-topbar">${switcherHeader(lang, urls, hostname)}<div class="blasto-topbar-nav">${switcher(lang)}<div data-blasto-theme-control></div></div></header>`
const authErrorBanner = (message = "") => {
  const text = message.trim()
  return `<div id="auth-error" class="auth-error" role="alert" aria-live="assertive" aria-atomic="true" tabindex="-1"${text ? "" : " hidden"}>
<span class="auth-error-icon" aria-hidden="true">!</span>
<strong class="auth-error-text">${escapeHtml(text)}</strong>
</div>`
}
const authErrorReveal = `const banner=document.getElementById('auth-error')
if(banner&&!banner.hidden){banner.scrollIntoView({block:'center'});banner.focus()}`

export function loginPage(setup: boolean, github: boolean, lang: Language = "en", siteKey = "", error = "", urls: Record<string, string> = {}, hostname = "") {
  const t = translator(lang)
  const widget = (action: string) => turnstileWidget(siteKey, action)
  return String.raw`<!doctype html><html lang="${lang}" dir="ltr">
${authHead}
${authBar(lang, urls, hostname)}
<main class="auth-card">
<h1>Blasto Bots</h1>
<h2>${setup?t('createOwner'):t('login')}</h2>
${authErrorBanner(error)}
<form id="login" method="post">
${setup?'<label>'+t('inviteCode')+'<input name="invite_code" required></label>':''}
<label>${t("username")}<input name="username" autocomplete="username" required></label>
${setup?'<label>'+t('recovery')+'<input type="email" name="email" autocomplete="email"></label>':''}
<label>${t("password")}${setup?t('minimum'):''}<input name="password" type="password" minlength="8" autocomplete="${setup?'new':'current'}-password" required></label>
${widget(setup ? "setup" : "login")}
<button>${setup?t('create'):t('login')}</button>
</form>
${github?`<a href="/auth/github/login">${t("github")}</a>`:''}
${setup?`
<details><summary>${t("waitlistPrompt")}</summary>
<form method="post" data-action="waitlist">
<label>${t("name")}<input name="name" autocomplete="name" required></label>
<label>${t("waitlistEmail")}<input name="email" type="email" autocomplete="email" required></label>
<input type="hidden" name="language" value="${lang}">
${widget("waitlist")}
<button>${t("joinWaitlist")}</button>
</form><a href="https://blasto.dev/#waitlist">blasto.dev/#waitlist</a></details>`: `
<details><summary>${t("forgot")}</summary>
<form method="post" data-action="forgot-password"><label>${t("verifiedEmail")}<input type="email" name="email" required></label>${widget("forgot-password")}<button>${t("requestCode")}</button></form></details>
<details><summary>${t("reset")}</summary>
<form method="post" data-action="reset-password"><label>${t("resetCode")}<input name="token" required></label>
<label>${t("passwordNew")}<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>${widget("reset-password")}<button>${t("reset")}</button></form></details>
<details><summary>${t("verifyEmail")}</summary>
<form method="post" data-action="verify-email/confirm"><label>${t("signupCode")}<input name="token" required></label>${widget("verify-email")}<button>${t("verifyEmail")}</button></form></details>`}
<p id="notice" role="status"></p></main>
${kitScript}
${siteKey ? '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>' : ""}
<script>
${switcherScript(lang)}
BlastoUI.initTheme()
document.getElementById('language').onchange=e=>{
  document.cookie='bots_language='+e.target.value+'; Path=/; SameSite=Lax; Max-Age=31536000; Secure'
  location.reload()
}
${authErrorReveal}
const fallback=${JSON.stringify(t("failed"))}
const network=${JSON.stringify(t("loginNetwork"))}
const notice=document.getElementById('notice')
const bannerText=banner.querySelector('.auth-error-text')
function showAuthError(message){
  const text=typeof message==='string'&&message.trim()?message.trim():fallback
  bannerText.textContent=text
  banner.hidden=false
  notice.textContent=''
  banner.scrollIntoView({block:'center',behavior:'smooth'})
  banner.focus()
}
function showNotice(message){
  banner.hidden=true
  bannerText.textContent=''
  notice.textContent=message
}
async function readAuthError(res){
  const data=await res.json().catch(()=>null)
  if(data&&typeof data.message==='string'&&data.message.trim())return data.message
  if(data&&typeof data.error==='string'&&data.error.trim())return data.error
  return fallback
}
${siteKey ? `const resetTurnstile=form=>{
  const widget=form.querySelector('.cf-turnstile')
  if(window.turnstile&&widget)turnstile.reset(widget)
}` : "const resetTurnstile=()=>{}"}
// The banner shows the error, so the button only needs its own state.
function submit(form,path,pendingLabel,successLabel,done){
  form.onsubmit=e=>{
    e.preventDefault()
    return BlastoUI.runAction(form.querySelector('button'),async()=>{
      const res=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(Object.fromEntries(new FormData(form)))}).catch(()=>{throw Error(network)})
      if(!res.ok)throw Error(await readAuthError(res))
    },{pendingLabel,successLabel,errorBox:document.createElement('div'),onSuccess:done,onError(error){
      showAuthError(error.message)
      resetTurnstile(form)
    }})
  }
}
const messages=${JSON.stringify({
    waitlist: t("waitlistPending"), "forgot-password": t("checkEmail"),
    "reset-password": t("passwordChanged"), "verify-email/confirm": t("emailVerified"),
  })}
for(const form of document.querySelectorAll('[data-action]')){
  const action=form.dataset.action
  submit(form,action==='waitlist'?'/api/v1/waitlist':'/api/auth/'+action,${JSON.stringify(t("sending"))},${JSON.stringify(t("sent"))},()=>{
    showNotice(messages[action])
    BlastoUI.toast(messages[action],{kind:'success'})
    form.reset()
  })
}
submit(document.getElementById('login'),'/api/${setup ? "setup" : "login"}',${JSON.stringify(t(setup ? "creating" : "signingIn"))},${JSON.stringify(t(setup ? "created" : "signedIn"))},()=>location.reload())
</script></html>`
}

/** Sign-in through Blasto Core. message explains a refusal and leave is where to switch accounts. */
export function ssoPage(lang: Language, message = "", leave = "", urls: Record<string, string> = {}, hostname = "") {
  const t = translator(lang)
  return `<!doctype html><html lang="${lang}" dir="ltr">
${authHead}
${authBar(lang, urls, hostname)}
<main class="auth-card">
<h1>Blasto Bots</h1>
<h2>${t("login")}</h2>
${authErrorBanner(message)}
<a class="button primary" id="signIn" href="/api/auth/sso/login">${t("ssoSignIn")}</a>
${leave && `<a href="${leave}">${t("ssoSwitch")}</a>`}</main>
${kitScript}
<script>
${switcherScript(lang)}
BlastoUI.initTheme()
const signIn=document.getElementById('signIn')
signIn.classList.add('btn','btn-primary')
// The browser leaves for Blasto Core, so the pending state lasts until the page closes.
signIn.onclick=e=>{
  if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey)BlastoUI.runAction(signIn,()=>new Promise(()=>{}),{pendingLabel:${JSON.stringify(t("signingIn"))}})
}
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
document.getElementById('language').onchange=e=>{
  document.cookie='bots_language='+e.target.value+'; Path=/; SameSite=Lax; Max-Age=31536000; Secure'
  location.replace('/')
}
${authErrorReveal}
</script></html>`
}

export function billingLocked(lang: Language, renewUrl: string, urls: Record<string, string> = {}, hostname = "") {
  const t = translator(lang)
  return `<!doctype html><html lang="${lang}" dir="ltr">
${authHead}
${authBar(lang, urls, hostname)}
<main class="auth-card">Blasto Bots<h1>${t("billingLocked")}</h1><p>${t("billingHelp")}</p>
<a class="button primary" href="${escapeAttr(renewUrl)}">${t("billingRenew")}</a></main>
${kitScript}
<script>
${switcherScript(lang)}
BlastoUI.initTheme()
</script></body></html>`
}
