import { switcherScript, topBar, topBarStyle } from "./app-switcher-ui.ts"
import { schedulesScript } from "./schedules_ui.ts"
import { aiKeysScript } from "./ai_keys_ui.ts"
import { trustDialog, trustScript } from "./trust_ui.ts"
import { helpDialog, helpScript } from "./help_ui.ts"
import { markdownScript, markdownStyle } from "./markdown.ts"
import { remoteDialogs, remoteScript } from "./remote_ui.ts"
import { fields } from "./storage_config.ts"
import { ATTACHMENT_POLICY } from "./attachments.ts"
import { labels } from "./database.ts"
import { actionScript, authSheet, baseStyle, glyph, kitScript, LEGACY_UI_ENABLED, legacyAttribute, navScript, navSheet, pageBody, pageHead, themeScript } from "./shell_ui.ts"
import { catalogs, translator, type Key } from "./i18n/messages.ts"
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

export function html(lang: Language = "en", urls: Record<string, string> = {}, hostname = "", legacy = LEGACY_UI_ENABLED) {
  const t = translator(lang)
  return String.raw`<!doctype html>
<html lang="${lang}" dir="ltr"${legacyAttribute(legacy)}>
${pageHead}
<style>
${baseStyle}
/* The canvas stays put. Only the conversation, the sidebar list and dialogs scroll. */
:root{--side:264px;--measure:736px;--gutter:max(20px,calc((100% - var(--measure))/2 + 20px))}
html,body{background:var(--blasto-bg);color:var(--ink)}
body{display:grid;grid-template-columns:var(--side) minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);height:100vh;height:100dvh;margin:0;overflow:hidden;font-size:15px;-webkit-font-smoothing:antialiased}
:root[data-sidebar=collapsed]{--side:65px}
.row,main,form,.stack{display:flex;gap:10px}
.row{align-items:center}
strong,h2{font:600 17px/1.3 var(--blasto-font-heading);margin:0 auto 0 0}
h3{font:600 15px/1.3 var(--blasto-font-heading);margin:0}
hr{width:100%;border:0;border-top:1px solid var(--line)}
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
.repo-picker{display:flex;flex-direction:column;gap:8px;width:100%}
.repo-list{max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:10px;background:var(--blasto-surface)}
.repo-list:empty{display:none}
.repo-list button{display:block;width:100%;min-height:44px;padding:10px 12px;border:0;border-radius:0;background:transparent;text-align:left;color:var(--ink)}
.repo-list button[aria-selected=true],.repo-list button:hover{background:var(--blasto-surface-hover)}
.repo-create{display:flex;flex-direction:column;gap:8px}
.repo-chosen{color:var(--ink);font-size:14px}
#setupRepo{padding:8px 12px 0}
@media(max-width:639px){.repo-picker .row,.repo-create{width:100%}}

/* Sidebar: a column on desktop, a drawer below 1024px */
#navSheet{grid-area:2/1;position:relative;z-index:20;inset:auto;width:auto;max-height:none;min-width:0;display:flex;flex-direction:column;overflow:visible;padding:10px;background:var(--blasto-bg-sunken);border-right:1px solid var(--line);border-radius:0;box-shadow:none;animation:none}
#sheetClose{display:none}
#nav,#settingsNav{flex:1;min-height:0;display:flex;flex-direction:column}
#settingsNav{overflow:auto}
#navSheet .nav-item,#account{display:flex;align-items:center;justify-content:flex-start;gap:12px;width:100%;min-height:44px;padding:0 10px;border:0;border-radius:10px;background:none;box-shadow:none;color:var(--ink);font:400 15px/1.3 var(--blasto-font-body);text-align:left}
#navSheet .nav-item:hover,#account:hover{background:var(--blasto-surface-hover)}
#navSheet .nav-item[aria-current]{background:var(--blasto-surface-on)}
#navSheet .nav-item .i{color:var(--muted)}
.t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.side-search{position:relative;display:block}
.side-search .i{position:absolute;left:10px;top:12px;color:var(--muted);pointer-events:none}
#nav .side-search input{min-height:44px;margin:0;padding:0 10px 0 42px;border-color:transparent;background:none;font-size:15px}
#nav .side-search input::placeholder{color:var(--ink);opacity:1}
#nav .side-search input:hover{background:var(--blasto-surface-hover)}
#navList{flex:1;min-height:0;margin-top:14px;overflow-y:auto;scrollbar-width:none}
.nav-group{margin:0;padding:0 12px 6px;font-size:13px;font-weight:500;color:var(--muted)}
.item+.nav-group{margin-top:22px}
#navList>p:only-child{padding:0 12px}
.item{display:flex;align-items:center}
.item [data-open]{flex:1 1 0}
.item [data-pin]{flex:none;min-width:44px;padding:6px;background:none;border-color:transparent}
.item [data-chat-menu]{flex:none;min-width:44px;padding:6px;background:none;border-color:transparent}
#chatMenuBtn{flex:none}
#chatActions,#archivedToggle{width:auto}
.chat-menu{position:fixed;z-index:220;min-width:160px;padding:6px;border:1px solid var(--line);border-radius:10px;background:var(--blasto-surface);box-shadow:var(--blasto-shadow-primary)}
.chat-menu button{display:flex;width:100%;justify-content:flex-start;min-height:44px;border:0;background:none;box-shadow:none}
.filters{display:flex;flex-wrap:wrap;gap:4px;margin:8px 0}
#navSheet .filters button{width:auto;font-size:13px;color:var(--muted)}
#navSheet .filters button[aria-pressed=true]{background:var(--blasto-surface-on);color:var(--ink)}
.icon{width:26px;height:26px;border-radius:8px;object-fit:cover;vertical-align:middle;flex-shrink:0}
.icon.big{width:56px;height:56px;border-radius:14px}
.icons{display:flex;flex-shrink:0}
.icons .icon+.icon{margin-left:-12px}
.unread{margin-left:auto;padding:1px 7px;border-radius:20px;background:var(--blasto-primary-fill);color:var(--blasto-on-accent);font-size:11px;font-weight:600;flex-shrink:0}
.unread:empty{display:none}
#accountBox{position:relative;margin-top:8px}
#account{padding:0 6px}
.face{width:28px;height:28px;flex:none;display:grid;place-items:center;border-radius:50%;background:var(--ink);color:var(--bg);font-size:13px;font-weight:600}
#accountMenu{position:absolute;left:0;bottom:calc(100% + 8px);z-index:30;min-width:208px;padding:6px;background:var(--blasto-surface-raised);border:1px solid var(--line);border-radius:14px;box-shadow:var(--blasto-shadow-overlay)}

/* Top bar: the page title is the open bot, and opens the drawer on small screens */
.blasto-topbar{grid-area:1/1/2/-1}
#botSwitch{display:inline-flex;gap:4px;max-width:100%;min-height:44px;padding:0;border:0;background:none;font:inherit;color:inherit;opacity:1;cursor:default}
#botSwitch .t{flex:0 1 auto}
#botSwitch .i{width:16px;height:16px;color:var(--muted)}
#newChatTop,#botSwitch .i{display:none}

/* Conversation */
main{grid-area:2/2;gap:0;min-width:0;min-height:0}
section{flex:1;min-width:0;display:flex;flex-direction:column}
#chatPane{gap:0;min-height:0}
#titleRow,#vibe,#live{padding:8px var(--gutter)}
#log{flex:1;min-height:0;display:flex;flex-direction:column;gap:32px;overflow-y:auto;overscroll-behavior:contain;padding:28px var(--gutter) 40px;scrollbar-width:thin;scrollbar-color:var(--blasto-line-strong) transparent}
#log>*{flex-shrink:0;margin-top:0;margin-bottom:0}
#log>button{align-self:flex-start}
.bubble{position:relative;white-space:pre-wrap;font-size:16px;line-height:1.5}
.bubble.user{align-self:flex-end;width:fit-content;max-width:76%;padding:10px 16px;border-radius:18px;background:var(--bubble)}
.bubble:not(.user){font:var(--reply);color:var(--soft)}
#log>.bubble:not(.user,:last-child){padding-bottom:var(--reply-gap);border-bottom:1px solid var(--reply-line)}
.bubble form{margin-top:12px;white-space:normal;font:400 15px/1.5 var(--blasto-font-body)}
.bubble small{margin-top:6px;font-family:var(--blasto-font-body)}
.who{display:flex;align-items:center;gap:8px;margin-bottom:6px;font:500 13px/1.4 var(--blasto-font-body);color:var(--muted)}
.who b{font-weight:500}
.who .icon{width:20px;height:20px;border-radius:6px}
/* Screen readers always hear who is speaking. The page shows it only where the layout does not say it. */
:root:not([data-legacy-ui]) .who:not(.shown){position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.reply{min-height:44px;margin-bottom:-10px;padding:4px 0 0;border:0;background:none;color:var(--blasto-accent-text);font:500 13px/1.3 var(--blasto-font-body)}
.reply .unread{margin-left:6px}
.note{text-align:center}
.empty{margin:auto!important;width:100%;text-align:center}
.empty h2{margin:0;font:500 28px/1.25 var(--serif);letter-spacing:-.01em}
.picks{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:24px}
.picks button{gap:10px;padding:0 16px 0 12px;border-radius:999px;font-weight:500}
.thinking{padding:0 var(--gutter) 14px}
.thinking .step{display:inline-flex;align-items:center;gap:9px;padding:7px 14px 7px 12px;border:1px solid var(--line);border-radius:999px;color:var(--muted);font-size:14px;line-height:20px}
.thinking .spin{width:7px;height:7px;flex:none;border-radius:50%;background:var(--accent)}
@media(prefers-reduced-motion:no-preference){.thinking .spin{animation:pulse 1.6s ease-in-out infinite}}
@keyframes pulse{50%{opacity:.3}}

/* Composer */
#composer,#setupChat{flex:none;gap:0;width:calc(100% - 24px);max-width:712px;margin:0 auto max(20px,env(safe-area-inset-bottom));background:var(--blasto-surface);border:1px solid var(--blasto-line-strong);border-radius:24px;box-shadow:var(--blasto-shadow-raised)}
#composer:focus-within,#setupChat:focus-within{border-color:var(--muted)}
#composer textarea,#setupChat input{border:0;background:none;box-shadow:none;outline:0;font-size:16px;line-height:24px}
#composer textarea{display:block;min-height:46px;max-height:200px;padding:16px 18px 6px;resize:none;field-sizing:content}
@supports not (field-sizing:content){#composer textarea{height:70px}}
#composer textarea::placeholder,#setupChat input::placeholder{color:var(--muted);opacity:1}
.tools{display:flex;align-items:center;gap:4px;padding:4px 8px 8px}
#attach{padding:0;border:0;background:none;color:var(--muted)}
#modelBar{flex:1;min-width:0;display:flex;align-items:center;justify-content:flex-end;gap:4px}
.pick{position:relative;display:block;min-width:0;color:var(--muted)}
.pick select{width:auto;max-width:100%;min-height:44px;margin:0;padding:0 34px 0 10px;border:0;background:none;color:inherit;font-size:14px;text-overflow:ellipsis;appearance:none;field-sizing:content;cursor:pointer}
.pick select:hover,#attach:hover{background:var(--blasto-surface-hover);border-radius:10px}
.pick option{background:var(--blasto-surface-raised);color:var(--ink)}
.pick .i{position:absolute;right:10px;top:14px;width:16px;height:16px;pointer-events:none}
#send{flex:none;width:44px;min-width:44px;height:44px;min-height:44px;margin-left:auto;padding:0;border:0;border-radius:50%;background:var(--accent);color:var(--blasto-on-accent)}
#send:hover:not(:disabled){background:var(--blasto-accent-hover)}
#send .i{stroke-width:2}
/* While a bot replies, both buttons name what they do. */
#send[data-label]{width:auto;gap:6px;padding:0 16px 0 12px;border-radius:999px}
#send[data-label]::after{content:attr(data-label);font:500 14px/1 var(--blasto-font-body)}
#sendOther{flex:none;min-height:44px;padding:0 14px;border-radius:999px;font-size:14px}
/* A long queue scrolls, so the draft and the send buttons stay on screen. */
.queued{max-height:min(208px,30dvh);overflow-y:auto;overscroll-behavior:contain;padding:10px 8px 0 14px}
.queued .row{gap:8px;min-width:0}
.queued .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px}
.queued .badge,.queued button{flex:none}
.queued button{min-height:44px;border:0;background:none;color:var(--blasto-accent-text);font-size:14px}
/* Busy and sent labels are for screen readers. The button shows a spinner or a check mark. */
#send .btn-label:not(:has(svg)){position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
#composer>.action-error,#setupChat>.action-error{width:auto;margin:0 12px 12px}
#attachments{flex-wrap:wrap;padding:12px 14px 0}
#uploadStatus:not(:empty){padding:12px 18px 0}
#voiceBar{padding:8px 14px 0}
.bar select{width:auto;max-width:100%}
.bar button,.bar select{padding:5px 12px;font-size:13px}
#setupChat .row{padding:6px 8px 6px 10px}
#replies:empty{display:none}
#replies button{max-width:100%;border-radius:999px}
.dropping #composer{outline:2px dashed var(--accent);outline-offset:4px}
.badge{display:inline-block;max-width:100%;padding:2px 10px;background:var(--blasto-surface-hover);color:var(--muted);border:1px solid var(--line);border-radius:999px;font-size:12px}
.badge.warn{background:var(--blasto-danger-bg);color:var(--bad);border-color:var(--blasto-danger-border)}
.chip button{min-width:44px;min-height:44px;margin-right:-10px;border:0;background:none;padding:0}
.files{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.file{display:flex;flex-wrap:wrap;align-items:center;gap:8px;max-width:100%;min-height:44px;padding:8px 10px;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:10px;text-decoration:none;font:400 13px/1.4 var(--blasto-font-body)}
.file img{max-width:min(220px,100%);max-height:160px;border-radius:7px}
.file small{margin:0}
.wrap,.bar{flex-wrap:wrap}
summary{min-height:44px;padding:10px 0;cursor:pointer;color:var(--blasto-accent-text)}
.tech>summary{width:fit-content;min-height:44px;padding:13px 0;font:400 12px/1.5 var(--blasto-font-body);color:var(--muted)}
.note .tech>summary{margin:auto}
#contextMeter{position:relative;font-size:13px;color:var(--muted)}
#contextMeter summary{color:inherit}
#contextDetails{position:absolute;bottom:44px;right:0;width:max-content;max-width:min(80vw,320px);padding:10px 12px;background:var(--blasto-surface-raised);border:1px solid var(--line);border-radius:10px;box-shadow:var(--blasto-shadow-overlay);z-index:1}

/* Side panels and dialogs */
#panel,#browser{width:min(360px,36%);padding:18px;overflow:auto;background:var(--bg);border-left:1px solid var(--line)}
#panel .bubble{max-width:100%;margin-bottom:18px}
.actions{flex-wrap:wrap}
dialog{width:min(480px,calc(100vw - 24px));max-width:none;max-height:calc(100dvh - 24px);overflow:auto;padding:22px;background:var(--blasto-surface-raised);color:var(--ink);border:1px solid var(--line);border-radius:20px;box-shadow:var(--blasto-shadow-overlay)}
dialog.wide{width:min(700px,calc(100vw - 24px))}
dialog section{padding:0}
dialog::backdrop,.blasto-nav-backdrop{background:var(--scrim)}
dialog>form>.actions,#panel>form>.actions{position:sticky;bottom:0;margin:0 -22px -22px;padding:12px 22px;background:var(--blasto-surface-raised);border-top:1px solid var(--line);z-index:1}
#panel>form>.actions{bottom:-18px;margin:0 -18px -18px;padding:12px 18px;background:var(--bg)}
.wide form,.wide fieldset{padding:12px;border:1px solid var(--line);border-radius:var(--blasto-radius-md);min-width:0}
.wide .row{flex-wrap:wrap}
.wide .row select,.wide .row input:not([type=checkbox]){flex:1;min-width:120px}
.wide progress{width:100%;accent-color:var(--accent)}
.wide legend{font-weight:600}
.pref{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 16px;min-height:68px;padding:12px 0;border-top:1px solid var(--line);color:var(--ink);font-size:15px}
.pref select{width:auto;min-width:150px;margin:0}
.pref small{overflow-wrap:anywhere}

/* Memory */
#memory,#memoryDialog{overflow-wrap:anywhere}
#memory form{padding:0;border:0}
#memory summary{font-weight:600}
#memoryAdvanced{border-top:1px solid var(--line)}
#memory .memory-toggle{align-self:flex-start;justify-content:flex-start;background:none;border:0;box-shadow:none;padding:0;min-height:44px;color:var(--ink);text-align:left}
.memory-toggle::before{content:"";flex:none;width:36px;height:22px;border-radius:12px;background:radial-gradient(circle at 11px center,var(--bg) 7px,transparent 8px) var(--muted)}
.memory-toggle[aria-checked=true]::before{background:radial-gradient(circle at 25px center,var(--blasto-on-accent) 7px,transparent 8px) var(--accent)}
#memory .memory-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 0;border-bottom:1px solid var(--line)}
.memory-text{white-space:pre-wrap;flex:1 1 16rem;min-width:0}
.memory-row>form{width:100%}
.memory-row button{padding:0 10px}
#memory [role=tab][aria-selected=true]{background:var(--blasto-surface-on);border-color:var(--accent)}
#memory [role=tab]{flex:1}
#memoryFooter{justify-content:space-between}
:is(#memory,#memoryDialog) :is(button,input,select,textarea){max-width:100%}
#memory .row>label{flex:1 1 12rem;min-width:0}
#memoryDialog .memory-drop{padding:12px;border:1px dashed var(--blasto-line-strong);border-radius:10px}
#memoryDialog .memory-drop.dropping{border-color:var(--accent);background:var(--blasto-accent-soft)}
#memoryDialog .memory-candidate{padding:10px 0;border-top:1px solid var(--line)}
#memoryDialog .memory-candidate label{flex:1 1 auto}
#memoryDialog .memory-candidate select{width:auto}
@media(max-width:1023px),(pointer:coarse){
 :is(#memory,#memoryDialog) :is(input,textarea,select){font-size:16px}
 :is(#memory,#memoryDialog) :is(button,select,input:not([type=checkbox])){min-height:44px;white-space:normal}
}

/* Hidden features keep their own layout for when they return */
.selected:not(.nav-item),[aria-pressed=true]:not([data-pin],.theme-segmented>*,.segmented>*,.filters>*){background:var(--blasto-accent-soft);color:var(--blasto-accent-text);border-color:var(--accent)}
.waitlist-row{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-start;padding:10px 0;border-bottom:1px solid var(--line)}
.waitlist-row>div{flex:1 1 12em;min-width:0}
.waitlist-row input{margin-top:4px}
.license{border:1px solid var(--line);border-radius:14px;padding:14px;margin-top:14px}
.license .row{flex-wrap:wrap}
[data-legacy-ui] .tint{--tint:var(--light);--edge:var(--light-edge);--name:var(--light-name);padding:12px 16px;border:1px solid var(--edge);border-radius:14px;background:var(--tint)}
:root[data-legacy-ui][data-theme=dark] .tint{--tint:var(--dark);--edge:var(--dark-edge);--name:var(--dark-name)}
@media(prefers-color-scheme:dark){:root[data-legacy-ui]:not([data-theme=light]) .tint{--tint:var(--dark);--edge:var(--dark-edge);--name:var(--dark-name)}}
.tint b{color:var(--name)}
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
#log .card{max-width:640px;border:1px solid var(--line);border-radius:14px;padding:14px;background:var(--blasto-surface)}
.limited{max-width:560px}
.diskBar{height:8px;margin:6px 0;background:var(--line);border-radius:8px;overflow:hidden}
.diskBar div{height:100%;background:var(--good)}
.low .diskBar div{background:var(--bad)}
#settingsNav .slabel{padding:16px 10px 6px;font-size:13px;color:var(--muted)}
#settingsHome .sect{margin-top:18px;border:1px solid var(--line);border-radius:14px;overflow:hidden;background:var(--blasto-surface)}
#settingsHome .sect h3{padding:14px 18px;border-bottom:1px solid var(--line)}
#settingsHome .sect .pad{padding:14px 18px}

@media(min-width:1024px){
 :root[data-sidebar=collapsed] #navSheet :is(.side-search,.nav-group,.recent,.filters){display:none}
 :root[data-sidebar=collapsed] #navSheet .brand{justify-content:center;padding:0}
 .blasto-topbar #botSwitch{min-height:0}
 :root[data-sidebar=collapsed] #navSheet .t{position:absolute;width:1px;height:1px;clip-path:inset(50%)}
 :root[data-sidebar=collapsed] :is(#nav .nav-item,#account){padding:0;justify-content:center}
}
@media(min-width:1024px) and (pointer:fine){
 #navSheet :is(#nav .nav-item,#account,#accountMenu .nav-item,.brand,.brand .icon-btn),#nav .side-search input{min-height:40px;font-size:14px}
 .side-search .i{top:10px}
 #navSheet .brand .icon-btn{min-width:40px}
}
@media(max-width:1023px){
 body{grid-template-columns:minmax(0,1fr)}
 /* Stay out of the first paint until the script has turned the sidebar into a drawer. */
 #navSheet:not([data-blasto-ready]){display:none}
 #navSheet{position:fixed;inset:0 auto 0 0;z-index:210;width:min(304px,84vw);padding:max(8px,env(safe-area-inset-top)) 8px 0 max(8px,env(safe-area-inset-left));overflow-y:auto;border:0;box-shadow:var(--blasto-shadow-overlay)}
 /* The app list and the chats scroll together. The account stays in reach. */
 #navSheet>*,#nav{flex:none}
 #navList{overflow:visible}
 #accountBox{position:sticky;bottom:0;margin-top:auto;padding:8px 0 max(8px,env(safe-area-inset-bottom));background:var(--blasto-bg-sunken)}
 #sidebarToggle{display:none}
 #sheetClose,#newChatTop{display:inline-grid}
 #botSwitch .i{display:block}
 #botSwitch{cursor:pointer}
 main{grid-column:1}
 #panel,#browser{position:fixed;inset:0;z-index:120;width:auto;border:0;padding:max(18px,env(safe-area-inset-top)) max(18px,env(safe-area-inset-right)) max(18px,env(safe-area-inset-bottom)) max(18px,env(safe-area-inset-left))}
}
@media(max-width:1023px) and (prefers-reduced-motion:no-preference){
 #navSheet{animation:blasto-drawer-in .24s cubic-bezier(.2,.8,.2,1);transition:transform .24s cubic-bezier(.2,.8,.2,1),display .24s allow-discrete}
 #navSheet[hidden]{transform:translateX(-100%)}
 .blasto-nav-backdrop{transition:opacity .2s,display .2s allow-discrete}
 .blasto-nav-backdrop[hidden]{opacity:0}
}
@media(max-width:699px){
 #log{gap:28px;padding-top:16px}
 .bubble.user{max-width:85%}
 #composer,#setupChat{margin-bottom:max(12px,env(safe-area-inset-bottom))}
 dialog{padding:16px}
 dialog>form>.actions{margin:0 -16px -16px;padding:12px 16px}
}
@media(max-width:639px){
 .row{flex-wrap:wrap}
 .row>:is(input:not([type=checkbox]),select,label){flex:1 1 140px}
 .row>textarea{flex:1 1 90px}
 .actions>button{flex:1 1 130px}
 .actions>.form-status{flex-basis:100%}
 .stackable{flex-direction:column;align-items:stretch}
}
/* 16px stops iOS Safari zooming on focus. */
@media(max-width:1023px),(pointer:coarse){.pick select,#nav .side-search input{font-size:16px}}
@media(pointer:coarse){button,.button,select,#nav .side-search input{min-height:44px}}
${markdownStyle}
${topBarStyle}
</style></head>
${pageBody}
${topBar(lang, urls, hostname, {
    title: `<h1 class="blasto-topbar-title"><button type="button" id="botSwitch" aria-controls="navSheet"><span class="t" id="topTitle">${t("chats")}</span>${glyph("down")}</button></h1>`,
    actions: `<button type="button" class="icon-btn" id="newChatTop" aria-label="${t("newChat")}" title="${t("newChat")}">${glyph("compose")}</button>
<button type="button" class="icon-btn" id="chatMenuBtn" hidden aria-haspopup="menu" aria-expanded="false" aria-label="${t("chatActions")}" title="${t("chatActions")}">${glyph("more")}</button>
<nav class="blasto-topbar-nav" data-hidden-feature="header"><div id="headerActions" class="headerActions"><button id="helpOpen" aria-label="${t("helpOpen")}">? <span>${t("helpOpen")}</span></button>${switcher(lang)}<div data-blasto-theme-control></div><button type="button" class="icon-btn" id="settingsGear" aria-label="${t("settings")}" title="${t("settings")}">${glyph("settings")}</button></div></nav>`,
    account: `<button type="button" id="logout" class="btn btn-ghost">${t("logout")}</button>`,
  })}
${navSheet(t)}
<main>
<section class="stack" id="chatPane">
<div class="row" id="titleRow" data-hidden-feature="chat-tools"><span id="avatar"></span><h2 id="title"></h2><button id="liveBrowser" hidden>${t("browser")}</button><button id="edit" hidden></button></div>
<div class="row wrap" id="vibe" data-hidden-feature="vibe" hidden>
<button id="pick">${t("linkVibe")}</button><button id="createVibe">${t("createVibe")}</button>
<small id="context"></small></div>
<div id="live" hidden></div>
<div id="log"></div>
<div id="thinking" class="thinking" hidden><div class="step"><span class="spin" aria-hidden="true"></span><span id="thinkingLabel">${t("thinking")}</span></div></div>
<form id="setupChat" hidden>
<div id="setupRepo" hidden></div>
<div id="replies" class="row wrap"></div>
<div class="row"><input id="reply" required autocomplete="off" aria-label="${t("reply")}"><button class="primary">${t("send")}</button></div>
</form>
<form id="composer" hidden>
<div id="voiceBar" class="row bar" data-hidden-feature="voice" hidden><button type="button" id="mic">${t("speak")}</button>
<select id="voiceModel" aria-label="${t("voiceModel")}"></select>
<label id="aloudLabel"><input type="checkbox" id="aloud" checked> ${t("readAloud")}</label></div>
<div id="queued" class="queued" role="list" aria-label="${t("queued")}" hidden></div>
<div id="attachments" class="row wrap" hidden></div><small id="uploadStatus" role="status"></small>
<textarea rows="1" id="draft" aria-label="${t("message")}" placeholder="${t("message")}"></textarea>
<div class="tools"><input type="file" id="fileInput" multiple hidden accept="${accept}">
<button type="button" class="icon-btn" id="attach" aria-label="${t("attachFiles")}" title="${t("attachFiles")}">${glyph("plus")}</button>
<div id="modelBar">
<select id="speedMode" data-hidden-feature="speed" aria-label="${t("speedMode")}"></select>
<details id="contextMeter" data-hidden-feature="context"><summary id="contextLabel">${t("details")}</summary><div id="contextDetails"><small id="modelInfo"></small><small id="voiceInfo" hidden></small><div id="contextUsage"></div></div></details>
<button type="button" id="dryDraft" data-hidden-feature="trust" hidden></button><button type="button" id="voice" data-hidden-feature="voice" aria-pressed="false">${t("voiceMode")}</button>
<label class="pick"><select id="model" aria-label="${t("modelLabel")}"></select>${glyph("down")}</label></div>
<button type="button" id="sendOther" hidden></button><button id="send" class="primary" aria-label="${t("send")}" title="${t("send")}">${glyph("up")}</button></div>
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
  $('menu').ariaLabel=t('menu')
  $('navSheet').ariaLabel=$('nav').ariaLabel=t('chats')
  $('newChatTop').ariaLabel=$('newChatTop').title=t('newChat')
  $('sidebarToggle').ariaLabel=$('sidebarToggle').title=t('toggleSidebar')
  $('account').ariaLabel=t('account')
  $('settingsGear').ariaLabel=$('settingsGear').title=t('settings')
  $('settingsNav').ariaLabel=$('settingsLabel').textContent=t('settings')
  $('logout').textContent=$('signOutLabel').textContent=t('logout')
  $('sheetClose').ariaLabel=$('closeBrowser').ariaLabel=t('close')
  appearance.localize()
  $('reply').ariaLabel=t('reply')
  $('thinkingLabel').textContent=t('thinking')
  $('contextLabel').textContent=t('details')
  $('draft').ariaLabel=$('draft').placeholder=t('message')
  $('attach').ariaLabel=$('attach').title=t('attachFiles')
  drawFiles()
  $('queued').ariaLabel=t('queued')
  $('send').ariaLabel=$('send').title=$('setupChat').querySelector('button.primary').textContent=t('send')
}
const $=id=>document.getElementById(id)
const legacyUi=document.documentElement.hasAttribute('data-legacy-ui')
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
// Technical detail stays reachable, but closed until someone asks for it.
const tech=(text,feature)=>text?'<details class="tech"'+(feature?' data-hidden-feature="'+feature+'"':'')+'><summary>'+t('details')+'</summary><small>'+esc(text)+'</small></details>':''
let browserId,browserTimer,browserVersion=0,human=false,viewport,queue=Promise.resolve(),typed='',typeTimer,wheel,wheelTimer
let state,current,room,timer,version=0,last='',newest='',voice=false,listening,inSettings=false,navQuery='',navFilter='all',parkedFrom='',recents=[],showArchived=false,chatMenuId=''
${markdownScript}
// Only bots write Markdown. What a person types stays exactly as typed.
const messageBody=(text,fromBot)=>fromBot?renderMarkdown(text):'<div>'+esc(text)+'</div>'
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
for(const button of [$('logout'),$('signOut')])signOutWith(button)
function signOutWith(button){onAction(button,'signOut',async()=>{
  if(!leaveForms())return CANCELLED
  const {logout_url}=await api('logout','POST')
  appSwitch.clear()
  helpCenter.identify(null)
  location.replace(logout_url||'/')
},{toast:false,errorBox:document.createElement('div')})}
async function api(path,method='GET',data,download=false){
  // The browser sets the multipart boundary for uploads.
  const upload=data instanceof FormData
  const headers={...(!upload&&{'Content-Type':'application/json'}),'Accept-Language':navigator.languages?.join(',')||navigator.language}
  const res=await fetch('/api/'+path,{method,headers,body:upload?data:JSON.stringify(data)})
  if(res.status===402){appSwitch.clear();location.replace('/')}
  if(path==='state/unread'&&res.ok)appSwitch.revision(res.headers.get('X-Blasto-Switcher-Revision'))
  if(download&&res.ok)return res.blob()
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
  return '<select id="workspace" data-hidden-feature="workspace" aria-label="Workspace"><option>Personal Workspace</option><option '+(shared?'selected':'')+'>Shared Spaces</option></select>'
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
  return '<small class="badge" data-hidden-feature="badges">'+(bot.visibility_scope==='system_wide'?'System-Wide':'Workspace')+'</small>'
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
  ).join('')+'<button id="createSpace">+ New space</button>'
  if(!$('vibeActivity'))drawSettingsNav()
  bindSwitcher()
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
  drawQueue($('queued'))
  sendButtons($('send'),$('sendOther'),false)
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
    if(!wide.matches)BlastoUI.openNavSheet(sheet,$('menu'))
    await recoveryPanel($('recoveryPanel'))
    throw error
  }
  helpCenter.identify(state)
  applyLanguage(state.settings.locale)
  appSwitch.identify(state)
  appearance.identify(state)
  identifyAccount()
  sidebar()
  badges(state.unread)
  $('model').innerHTML=options(modelOptions(),$('model').value||'auto',shortInfo)
  $('voiceModel').innerHTML=options(state.voice_models,$('voiceModel').value||'auto',shortInfo)
  const first=state.bots.find(b=>!b.archived)?.id||state.rooms.find(r=>!r.archived)?.id
  select(id||(!state.onboarding.complete?'setup':first))
}
// Only an opaque sign-in ID may be known, so show a name only when it reads like one.
function identifyAccount(){
  const id=state.user_id||'',name=/^[^\s@]{1,24}$/.test(id)&&!/\d{4}|^default$/.test(id)?id:t('accountName')
  $('accountName').textContent=name
  $('accountInitial').textContent=name[0].toUpperCase()
  recents=[]
  try{
    const saved=JSON.parse(localStorage.getItem(recentsKey())||'[]')
    if(Array.isArray(saved))recents=saved.filter(x=>typeof x==='string')
  }catch{}
}
// This device keeps the order of recent chats per user and workspace. It stores IDs only, never names or messages.
const recentsKey=()=>'blasto.bots.recents.'+state.user_id+'/'+state.workspace_id
function remember(id){
  const listed=recents.includes(id)
  recents=[id,...recents.filter(x=>x!==id)].slice(0,20)
  try{localStorage.setItem(recentsKey(),JSON.stringify(recents))}catch{}
  // Rows keep their place until the next load, so the list does not jump under the pointer.
  if(!listed&&$('navList'))drawNavList()
}
function recentChats(shown){
  const place=x=>recents.includes(x.id)?recents.indexOf(x.id):recents.length
  return shown.filter(x=>x.members||recents.includes(x.id)).sort((a,b)=>place(a)-place(b))
}
function chatMenuButton(x){
  return '<button type="button" data-chat-menu="'+x.id+'" aria-haspopup="menu" aria-expanded="false" aria-label="'+esc(t('chatActionsFor',{name:x.name}))+'" title="'+esc(t('chatActions'))+'">${glyph("more")}</button>'
}
function recentItem(x){
  return '<div class="item recent"><button data-open="'+x.id+'"><span class="t">'+esc(x.name)+'</span>'+(x.members?pill(x.id):'')+'</button>'+chatMenuButton(x)+'</div>'
}
function chatItem(x){
  return '<div class="item"><button data-open="'+x.id+'" title="'+esc(x.name)+'">'+icons(x)+'<span class="t">'+esc(x.name)+(x.members?'':' '+badge(x))+'<small data-hidden-feature="roles">'+esc(x.members?x.description:displayRole(x))+'</small></span>'+pill(x.id)+'</button>'+
    '<button data-pin="'+x.id+'" data-hidden-feature="pins" aria-pressed="'+!!x.pinned+'" aria-label="'+(x.pinned?t('unpin')+' ':t('pin')+' ')+esc(x.name)+'" title="'+(x.pinned?t('unpin'):t('pin'))+'">📌</button>'+chatMenuButton(x)+'</div>'
}
function closeChatMenu(){
  $('chatMenu')?.remove()
  document.querySelectorAll('[data-chat-menu],[id=chatMenuBtn]').forEach(b=>b.setAttribute('aria-expanded','false'))
  chatMenuId=''
}
function nextActiveChat(skip){
  return [...state.bots,...state.rooms].find(x=>!x.archived&&x.id!==skip)?.id||''
}
function markConversationActive(id){
  const x=[...state.bots,...state.rooms].find(item=>item.id===id)
  if(!x?.archived)return
  x.archived=false
  x.archived_at=null
  if(current?.id===id){current.archived=false;current.archived_at=null}
  drawNavList()
}
async function changeConversation(id,action){
  const path=action==='delete'?'conversations/'+id:'conversations/'+id+'/'+action
  await api(path,action==='delete'?'DELETE':'POST',action==='delete'?undefined:{})
  recents=recents.filter(x=>x!==id||action==='unarchive')
  try{localStorage.setItem(recentsKey(),JSON.stringify(recents))}catch{}
  const stay=current?.id===id&&action==='unarchive'
  const next=stay?id:current?.id===id?nextActiveChat(id):current?.id
  await load(next||undefined)
  if(!next)newChat()
}
function openChatMenu(button,id){
  const x=[...state.bots,...state.rooms].find(item=>item.id===id)
  if(!x)return
  const open=chatMenuId===id
  closeChatMenu()
  if(open)return
  chatMenuId=id
  button.setAttribute('aria-expanded','true')
  const menu=document.createElement('div')
  menu.id='chatMenu'
  menu.className='chat-menu'
  menu.setAttribute('role','menu')
  const archive=x.archived?'unarchive':'archive'
  menu.innerHTML='<button type="button" role="menuitem" data-chat-action="'+archive+'">'+t(archive)+'</button>'+
    '<button type="button" role="menuitem" data-chat-action="delete">'+t('delete')+'</button>'
  document.body.append(menu)
  const box=button.getBoundingClientRect()
  menu.style.top=Math.min(box.bottom+4,innerHeight-menu.offsetHeight-8)+'px'
  menu.style.left=Math.min(box.left,innerWidth-menu.offsetWidth-8)+'px'
  menu.querySelector('[data-chat-action=archive], [data-chat-action=unarchive]')?.focus()
  menu.querySelectorAll('[data-chat-action]').forEach(item=>onAction(item,item.dataset.chatAction==='delete'?'delete':item.dataset.chatAction,async()=>{
    const action=item.dataset.chatAction
    if(action==='delete'&&!confirm(t('confirmDeleteConversation'))){closeChatMenu();return CANCELLED}
    closeChatMenu()
    await changeConversation(id,action)
  },{toast:()=>t(item.dataset.chatAction==='delete'?'deleted':item.dataset.chatAction==='unarchive'?'restored':'archivedDone')}))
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
  const pool=all.filter(x=>showArchived?!!x.archived:!x.archived)
  const shown=pool.filter(matchesNav)
  const group=(title,rows,item=chatItem)=>rows.length?'<p class="nav-group">'+t(title)+'</p>'+rows.map(item).join(''):''
  const bots=x=>!x.members,rest=shown.filter(x=>!x.pinned)
  $('navList').innerHTML=(showArchived?group('archived',shown):
    legacyUi?group('pinned',shown.filter(x=>x.pinned))+group('bots',rest.filter(bots))+group('rooms',rest.filter(x=>x.members)):
    group('bots',shown.filter(bots))+group('recents',recentChats(shown),recentItem))+(shown.length?'':'<p>'+t(showArchived?'noArchived':'noMatches')+'</p>')
  navItems()
  markNav(navButton(current?.id))
  $('nav').querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>select(b.dataset.open))
  $('nav').querySelectorAll('[data-chat-menu]').forEach(b=>b.onclick=e=>{e.stopPropagation();openChatMenu(b,b.dataset.chatMenu)})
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
    '<button id="trustOpen" hidden>'+t('trust_title')+'</button><button id="systemContext">'+t('memory')+'</button><button id="plans">'+t('plans')+'</button>'+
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
  $('nav').hidden=on
}
// Appearance, language and account. The full settings pages are hidden features.
function preferences(){
  workspace(t('settings'),'<div id="settingsHome"><div class="pref"><span id="themeLabel">'+t('appearance')+'</span><div data-blasto-theme-control aria-labelledby="themeLabel"></div></div>'+
    '<div class="pref"><label for="prefLanguage">'+t('language')+'</label><select id="prefLanguage">'+$('language').innerHTML+'</select></div>'+
    '<div class="pref"><label for="prefSendMode">'+t('sendModeLabel')+'<small>'+t('sendModeHelp')+'</small></label>'+sendModeSelect()+'</div>'+
    '<div class="pref"><span>'+t('memory')+'</span><button type="button" id="memoryOpen">'+t('memoryManage')+'</button></div>'+
    '<div class="pref"><span>'+t('accountName')+'<small>'+esc(state.user_id)+'</small></span><button type="button" id="settingsSignOut">'+t('logout')+'</button></div></div>')
  $('modal').classList.remove('wide')
  BlastoUI.syncThemeControls()
  $('prefLanguage').value=document.documentElement.lang
  $('prefLanguage').onchange=async e=>{
    await changeLanguage(e)
    if($('modal').open&&$('prefLanguage')){preferences();$('prefLanguage').focus()}
  }
  bindSendMode()
  $('memoryOpen').onclick=()=>contextPanel()
  signOutWith($('settingsSignOut'))
}
const sendModeSelect=()=>'<select id="prefSendMode">'+['queue','steer'].map(mode=>
  '<option value="'+mode+'"'+(mode===state.settings.chat_send_mode?' selected':'')+'>'+t(mode)+'</option>').join('')+'</select>'
function bindSendMode(){
  $('prefSendMode').onchange=async e=>{
    const select=e.target
    select.disabled=true
    try{
      const {chat_send_mode}=await api('settings','PUT',{chat_send_mode:select.value})
      state.settings.chat_send_mode=chat_send_mode
      notify(t('saved'))
    }catch(error){
      select.value=state.settings.chat_send_mode
      throw error
    }finally{select.disabled=false}
  }
}
function openSettings(section='appearance'){
  if(!legacyUi)return preferences()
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
    '<div class="sect"><h3><label for="prefSendMode">'+t('sendModeLabel')+'</label></h3><div class="pad">'+sendModeSelect()+'</div><small class="pad">'+t('sendModeHelp')+'</small></div>'+
    '<div class="sect"><h3>'+t('workspaceSettings')+'</h3><div class="pad"><button type="button" id="openWorkspace">'+t('workspaceSettings')+'</button></div></div>'+
    '<div class="sect"><h3>'+t('licenseTitle')+'</h3><div class="pad"><button type="button" id="openLicense">'+t('licenseTitle')+'</button></div></div></div>'
  BlastoUI.syncThemeControls()
  bindSendMode()
  $('openWorkspace').onclick=settings
  $('openLicense').onclick=()=>openSettings('license')
  markNav($('appearanceNav'))
}
function sidebar(){
  const keep=navQuery
  $('nav').innerHTML=switcher(false)+'<button data-open="setup" data-hidden-feature="setup">#'+t('setup')+'</button>'+
    '<button type="button" id="newChat" title="'+esc(t('newChat'))+'">${glyph("compose")}<span class="t">'+t('newChat')+'</span></button>'+
    '<div class="side-search">${glyph("search")}<input id="navSearch" type="search" value="'+esc(keep)+'" placeholder="'+esc(t('search'))+'" aria-label="'+esc(t('searchChats'))+'"></div>'+
    '<div class="filters" data-hidden-feature="filters" role="group" aria-label="'+esc(t('chatFilters'))+'">'+
    [['all','filterAll'],['bots','bots'],['rooms','rooms'],['unread','filterUnread'],['pinned','filterPinned']].map(([id,key])=>
      '<button type="button" data-filter="'+id+'" aria-pressed="'+(navFilter===id)+'">'+t(key)+'</button>').join('')+'</div>'+
    '<button type="button" id="archivedToggle" aria-pressed="'+showArchived+'">'+t(showArchived?'activeChats':'archived')+'</button>'+
    '<div id="navList"></div>'
  drawSettingsNav()
  bindSwitcher()
  drawNavList()
  $('navSearch').oninput=e=>{navQuery=e.target.value;drawNavList()}
  $('nav').querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{navFilter=b.dataset.filter;sidebar()})
  $('newChat').onclick=newChat
  $('archivedToggle').onclick=()=>{showArchived=!showArchived;sidebar()}
  if(inSettings)showSettingsChrome(true)
}
$('settings').onclick=$('settingsGear').onclick=()=>openSettings()
$('newChatTop').onclick=newChat
$('chatMenuBtn').onclick=e=>{e.stopPropagation();if(current)openChatMenu($('chatMenuBtn'),current.id)}
document.addEventListener('click',e=>{if(!e.target.closest('#chatMenu,[data-chat-menu],#chatMenuBtn'))closeChatMenu()})
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeChatMenu()})
// A chat belongs to a bot or a group, so a new one starts by choosing who to talk to.
function newChat(){
  if(!leaveForms())return
  select(null)
  showSettingsChrome(false)
  pageTitle(t('newChat'))
  const pick=(id,content)=>'<button type="button" data-pick="'+id+'">'+content+'</button>'
  $('log').innerHTML='<div class="empty"><h2>'+t('chooseBot')+'</h2><div class="picks">'+
    (state.onboarding.complete?'':pick('setup',esc(t('setup'))))+state.bots.map(b=>pick(b.id,icon(b)+esc(b.name))).join('')+
    '<button type="button" id="pickNewBot">${glyph("plus")}'+t('newBot')+'</button><button type="button" id="pickNewGroup">${glyph("plus")}'+t('newRoom')+'</button></div></div>'
  $('log').querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=>{
    if(!leaveForms())return
    select(b.dataset.pick)
    if(wide.matches&&!$('composer').hidden)$('draft').focus()
  })
  $('pickNewBot').onclick=()=>inspect()
  $('pickNewGroup').onclick=()=>editRoom()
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
  if(current&&id!=='setup')remember(id)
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
  drawQueue($('queued'))
  sendButtons($('send'),$('sendOther'),false)
  $('contextMeter').open=false
  drawUsage()
  $('modelBar').hidden=false
  $('voiceBar').hidden=$('voiceInfo').hidden=!voice
  $('avatar').innerHTML=icons(current)
  $('log').textContent=''
  $('thinking').hidden=true
  pageTitle(current?.name||t('build'))
  if($('chatMenuBtn'))$('chatMenuBtn').hidden=!current||id==='setup'
  closeChatMenu()
  $('vibe').hidden=true
  $('setupChat').hidden=true
  $('reply').value=''
  if(id==='setup'){
    $('edit').hidden=$('composer').hidden=true
    watch(version)
    return setupChat()
  }
  if(!current){
    $('log').innerHTML='<div class="empty"><h2>'+t('build')+'</h2><div class="picks"><button type="button" id="start">${glyph("plus")}'+t('newBot')+'</button></div></div>'
    $('start').onclick=()=>inspect()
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
  $('draft').ariaLabel=$('draft').placeholder=t('direct',{name:current.name})
  showLoading($('log'))
  poll(++version)
}
function setupChat(){
  const {step,messages,replies,replyLabels,revision,complete}=state.onboarding
  const form=$('setupChat'),input=$('reply'),log=$('log')
  log.innerHTML=messages.map(m=>'<div class="bubble '+(m.sender==='You'?'user':'bot')+'"><div class="who"><b>'+esc(m.sender==='You'?t('you'):t('setup'))+'</b></div>'+messageBody(m.text,m.sender!=='You')+'</div>').join('')
  form.hidden=complete
  input.type=step==='token'?'password':'text'
  input.placeholder=step==='token'?t('token'):t('respond')
  const repoBox=$('setupRepo')
  repoBox.hidden=step!=='repo'
  repoBox.replaceChildren()
  if(step==='repo'){
    repoBox.innerHTML=repoPickerHtml('setup_repo')
    bindRepoPicker(repoBox.querySelector('[data-repo-picker]'),{onPick:value=>{input.value=value}})
  }
  $('replies').replaceChildren()
  if(step==='model')$('replies').innerHTML='<label data-hidden-feature="speed">'+t('speedMode')+'<select id="setupSpeed">'+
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
    tail?.steered?t('steering'):tail?.sender_type==='user'&&tail.attachments?.length?t('readingFiles'):t('thinking')
  const label=el.querySelector('.step').lastChild
  if(label.textContent!==text)label.textContent=text
  el.hidden=false
}
// While a bot replies, the main button follows the saved default. The other one is a choice for this message only.
function sendButtons(send,other,busy){
  const mode=state.settings.chat_send_mode,label=t(busy?mode:'send')
  // A button that is still showing its result gets its new name on the next poll.
  const name=(button,text)=>{if(!button.dataset.state)(button.querySelector('.btn-label')||button).textContent=text}
  other.hidden=!busy
  other.dataset.mode=mode==='steer'?'queue':'steer'
  name(other,t(other.dataset.mode))
  if(send.id!=='send')return name(send,busy?label:t('respondThread'))
  if(busy)send.dataset.label=label
  else delete send.dataset.label
  send.ariaLabel=send.title=label
}
// Messages waiting for the reply to end, oldest first. refresh runs after a change.
function drawQueue(host,items=[],path,parent,refresh){
  const key=document.documentElement.lang+JSON.stringify(items)
  if(host.dataset.key===key)return
  host.dataset.key=key
  host.hidden=!items.length
  host.innerHTML=items.map((m,i)=>'<div class="row" role="listitem"><span class="badge">'+t(i?'queued':'nextUp')+'</span><span class="t">'+
    esc(m.text||m.attachments.map(a=>a.name).join(', '))+'</span><button type="button" data-steer="'+m.id+'">'+t('steer')+'</button>'+
    '<button type="button" class="icon-btn" data-unqueue="'+m.id+'" aria-label="'+t('removeQueued')+'" title="'+t('removeQueued')+'">✕</button></div>').join('')
  const change=async(id,method,body)=>{
    try{await api(path.replace(/messages$/,'queue/')+id+(parent?'?parent_id='+parent:''),method,body)}
    finally{refresh()}
  }
  host.querySelectorAll('[data-steer]').forEach(b=>onAction(b,'steer',()=>change(b.dataset.steer,'POST',{send_mode:'steer'}),{toast:false,once:true}))
  host.querySelectorAll('[data-unqueue]').forEach(b=>onAction(b,'delete',()=>change(b.dataset.unqueue,'DELETE'),{pendingLabel:'…',successLabel:'✓',toast:false}))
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
  const stamp=m.created_at?'<small data-hidden-feature="timestamps">'+esc(formatDateTime(m.created_at))+'</small>':''
  if(m.author)return '<div class="bubble"><span class="badge">'+(m.author.kind==='bot'?t('bot'):t('human'))+'</span> <b>'+esc(m.author.display_name)+'</b>'+messageBody(m.content,m.author.kind==='bot')+attached(m)+stamp+'</div>'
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
  // In a group or a handoff the layout alone does not say which bot is speaking.
  const named=m.to||room&&m.sender_type==='bot'
  return '<div class="bubble '+(c?'tint ':'')+(m.to?'handoff':m.sender_type)+'"'+colors+'><div class="who'+(named?' shown':'')+'">'+icon(bot)+'<b>'+label+'</b></div>'+messageBody(m.text,m.sender_type==='bot')+
    (m.interrupted?'<span class="badge">'+t('stopped')+'</span>':'')+attached(m)+stamp+(m.schedule_name?'<small>'+esc(m.schedule_name)+'</small>':'')+tech(details,'reply-details')+
    // A message that already has replies keeps its link, so nobody loses a thread.
    (replies?'<button class="reply" data-reply="'+m.id+'"'+(n?'':' data-hidden-feature="threads"')+'>'+(n?n+(n===1?t('oneReply'):t('manyReplies')):t('replyThread'))+pill(m.id)+'</button>':'')+'</div>'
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
    '<div class="thinking" hidden><div class="step"><span class="spin" aria-hidden="true"></span><span></span></div></div><form><div class="queued" role="list" aria-label="'+t('queued')+'" hidden></div><textarea rows="2" required placeholder="'+t('replyThread')+'" aria-label="'+t('replyThread')+'"></textarea>'+
    '<div class="row"><button class="primary">'+t('respondThread')+'</button><button hidden></button></div></form></div>'
  panel.hidden=false
  const root=panel.firstChild
  const [,log,busy,form]=root.children
  showLoading(log)
  const text=form.querySelector('textarea'),waiting=form.firstChild
  const [send,other]=form.lastChild.children
  const open=()=>panel.firstChild===root&&!panel.hidden
  let wait,seen
  root.querySelector('button').onclick=()=>panel.hidden=true
  async function refresh(){
    if(!open())return
    try{
      const [{parent,messages,thinking,queued},unread]=await Promise.all([api(path+'?parent_id='+id),api('state/unread')])
      if(!open())return
      connection()
      viewed(unread,id)
      working(busy,thinking,[parent,...messages])
      drawQueue(waiting,queued,path,id,refresh)
      sendButtons(send,other,thinking)
      const key=messages.at(-1)?.id||'empty'
      if(key===seen)return
      seen=key
      log.innerHTML=[parent,...messages].map(m=>bubble(m,false)).join('')
      questionForms(log,messages,async answer=>{
        await api(path,'POST',{answer,parent_id:id,...turn(),send_mode:state.settings.chat_send_mode})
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
    if(!text.value.trim()||send.disabled||other.disabled)return
    const button=e.submitter===other?other:send,mode=button===other?other.dataset.mode:state.settings.chat_send_mode
    run(button,other.hidden?'send':mode,async()=>{
      const value=text.value.trim()
      if(!value)return CANCELLED
      try{
        await api(path,'POST',{text:value,parent_id:id,...turn(),send_mode:mode})
        if(text.value.trim()===value)text.value=''
      }finally{refresh()}
    },{toast:false,once:true})
  }
  refresh()
}
async function poll(v){
  try{
    const [{messages,thinking,queued,vibe,context_usage},unread]=await Promise.all([api(thread()),api('state/unread')])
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
    $('send').disabled=current.kind==='shared_space'&&!current.can_post
    sendButtons($('send'),$('sendOther'),!!thinking)
    const id=current.id
    drawQueue($('queued'),queued,thread(),'',()=>{if(current?.id===id)poll(version)})
    const tail=messages.at(-1)?.id||'empty'
    const key=tail+':'+messages.reduce((n,m)=>n+(m.reply_count||0),0)
    if(last===key)return
    if(last)speak(messages.slice(messages.findIndex(m=>m.id===newest)+1))
    last=key
    $('log').innerHTML=messages.map(m=>bubble(m)).join('')||
      '<div class="empty"><h2>'+t('greeting')+'</h2></div>'
    questionForms($('log'),messages,async answer=>{
      if($('send').disabled)throw Error(t('threadBusy'))
      await api(thread(),'POST',{answer,...turn(),send_mode:state.settings.chat_send_mode})
      if(v===version){markConversationActive(current.id);clearTimeout(timer);poll(v)}
    })
    // A new reply count alone should not move the reader.
    if(tail!==newest)$('log').scrollTop=$('log').scrollHeight
    newest=tail
  }catch(error){
    if(v===version)connection(error)
  }finally{
    if(v===version){
      clearTimeout(timer)
      timer=setTimeout(()=>poll(v),$('thinking').hidden?6000:1500)
    }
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
  sendDraft($('send'))
}
$('sendOther').onclick=()=>sendDraft($('sendOther'))
function sendDraft(button){
  const other=$('sendOther')
  if((!$('draft').value.trim()&&!pending.length)||$('send').disabled||other.disabled)return
  const send_mode=button===other?other.dataset.mode:state.settings.chat_send_mode
  run(button,other.hidden?'send':send_mode,async()=>{
    const draft=$('draft').value,text=draft.trim(),files=pending
    if(!text&&!files.length)return CANCELLED
    const v=++version
    clearTimeout(timer)
    try{
      const path=thread(),shared=current.kind==='shared_space',asBot=shared&&botQuery()
      const body=shared?{content:text}:{text,...turn(),send_mode}
      Object.assign(body,await uploadFiles(files,shared?{space_id:current.id}:{thread_id:current.id}))
      if(asBot){
        body.task_id=crypto.randomUUID()
        if(!await guardrails.preview(path,body))return CANCELLED
      }
      await api(path,'POST',body)
      if(v===version){
        if(!shared)markConversationActive(current.id)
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
function repoPickerHtml(name,value=''){
  return '<div class="repo-picker" data-repo-picker>'+
    '<label class="repo-search">'+t('repoSearch')+'<input class="repo-query" type="search" autocomplete="off"></label>'+
    '<input type="hidden" name="'+name+'" value="'+esc(value)+'">'+
    '<div class="repo-chosen"'+(value?'':' hidden')+'>'+esc(value)+'</div>'+
    '<div class="repo-list" role="listbox"></div>'+
    '<p class="repo-status" hidden></p>'+
    '<button type="button" class="repo-create-open">'+t('repoCreate')+'</button>'+
    '<div class="repo-create" hidden>'+
      '<label>'+t('repoName')+'<input class="repo-new-name" autocomplete="off"></label>'+
      '<label>'+t('repoOrg')+'<input class="repo-new-org" autocomplete="off"></label>'+
      '<label><input class="repo-new-private" type="checkbox" checked> '+t('repoPrivate')+'</label>'+
      '<button type="button" class="repo-create-go">'+t('repoCreateGo')+'</button>'+
    '</div>'+
    '<label class="repo-manual">'+t('repoManual')+'<input class="repo-fallback" value="'+esc(value)+'" autocomplete="off"></label>'+
  '</div>'
}
function setRepoPicker(box,value){
  if(!box)return
  box.querySelector('[type=hidden]').value=value||''
  box.querySelector('.repo-fallback').value=value||''
  box.querySelector('.repo-query').value=value||''
  const chosen=box.querySelector('.repo-chosen')
  chosen.hidden=!value
  chosen.textContent=value||''
}
async function bindRepoPicker(box,opts={}){
  if(!box)return
  const hidden=box.querySelector('[type=hidden]')
  const query=box.querySelector('.repo-query')
  const list=box.querySelector('.repo-list')
  const status=box.querySelector('.repo-status')
  const fallback=box.querySelector('.repo-fallback')
  const create=box.querySelector('.repo-create')
  let repos=[]
  const pick=value=>{
    setRepoPicker(box,value)
    opts.onPick?.(value)
  }
  fallback.oninput=()=>{
    hidden.value=fallback.value
    opts.onPick?.(fallback.value)
  }
  const draw=()=>{
    const q=query.value.trim().toLowerCase()
    const rows=repos.filter(item=>!q||item.full_name.toLowerCase().includes(q)).slice(0,50)
    list.innerHTML=rows.map(item=>'<button type="button" role="option" data-repo="'+esc(item.full_name)+'" aria-selected="'+(item.full_name===hidden.value)+'">'+
      esc(item.full_name)+(item.private?' · '+t('repoPrivate'):'')+'</button>').join('')
    status.hidden=rows.length>0
    status.textContent=t(repos.length?'repoEmpty':'repoDisconnected')
    list.querySelectorAll('[data-repo]').forEach(button=>button.onclick=()=>pick(button.dataset.repo))
  }
  query.oninput=draw
  box.querySelector('.repo-create-open').onclick=()=>{create.hidden=!create.hidden}
  box.querySelector('.repo-create-go').onclick=async()=>{
    status.hidden=false
    status.textContent=t('repoCreating')
    try{
      const created=await api('vcs/github/repos','POST',{
        name:box.querySelector('.repo-new-name').value.trim(),
        org:box.querySelector('.repo-new-org').value.trim()||undefined,
        private:box.querySelector('.repo-new-private').checked,
        auto_init:true
      })
      const full=created.full_name||created.repo?.full_name
      if(!full)throw Error(t('repoCreateFailed'))
      repos=[{full_name:full,private:created.private??created.repo?.private??true},...repos.filter(item=>item.full_name!==full)]
      pick(full)
      create.hidden=true
      status.hidden=false
      status.textContent=t('repoCreated')
    }catch(error){
      status.hidden=false
      status.textContent=error.message
    }
  }
  try{
    const data=await api('vcs/github/repos')
    repos=(Array.isArray(data)?data:data.repos||[]).filter(item=>item&&item.full_name)
    draw()
  }catch{
    list.innerHTML=''
    status.hidden=false
    status.textContent=t('repoDisconnected')
  }
  if(hidden.value)setRepoPicker(box,hidden.value)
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
  editor(bot.id?t('inspect'):t('newBot'),'<div class="stack" data-hidden-feature="bot-icon"><div class="row wrap"><img id="iconView" class="icon big" alt="Bot icon" '+(bot.icon?'src="'+esc(iconSrc(bot.icon))+'"':'hidden')+'>'+
    '<label>Upload icon · up to 256 KB<input id="iconFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"></label></div>'+
    '<div class="row" data-separate><input id="iconPrompt" aria-label="Icon prompt" maxlength="500" placeholder="Describe an icon"><button type="button" id="iconMake">Generate</button></div>'+
    (bot.id?'<button type="button" id="iconAuto">Regenerate from role</button>':'<small>Leave blank for an automatic icon.</small>')+'</div>'+input(t('name'),'name',bot.name,'text','required')+input(t('role'),'role',bot.role)+
    area(t('instructions'),'system_instructions',bot.system_instructions)+
    '<div class="stack" data-hidden-feature="bot-routing"><label>'+t('difficulty')+'<select name="difficulty">'+['auto','low','medium','high'].map(x=>'<option value="'+x+'" '+(x===r.difficulty?'selected':'')+'>'+t(x)+'</option>').join('')+'</select></label>'+
    '<label><input type="checkbox" name="smart_routing" '+(r.smart_routing===false?'':'checked')+'> '+t('smartRouting')+'</label>'+
    input(t('provider'),'provider',r.provider,'text','list="botProviders" placeholder="'+t('auto')+'"')+
    input(t('model'),'model',r.model,'text','list="botModels" placeholder="'+t('auto')+'"')+
    '<datalist id="botProviders">'+state.providers.map(p=>'<option value="'+esc(p.provider)+'" label="'+esc(statusLabel(p))+'">').join('')+'</datalist><datalist id="botModels"></datalist>'+
    '<label>'+t('speedMode')+'<select name="speed_mode">'+speedOptions(r.speed_mode)+'</select></label>'+
    '<small id="botAvailability"></small></div>',async d=>{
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
    repoPickerHtml('repo')+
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
  const picker=form.querySelector('[data-repo-picker]')
  function syncRepoMode(){
    const github=!fields.provider.value||fields.provider.value==='github'
    picker.querySelector('.repo-search').hidden=!github
    picker.querySelector('.repo-list').hidden=!github
    picker.querySelector('.repo-create-open').hidden=!github
    if(!github)picker.querySelector('.repo-create').hidden=true
  }
  function restore(){
    const product=fields.product.value, saved=bindings[product]
    fields.provider.value=saved?.provider||''
    setRepoPicker(picker,saved?.repo||'blastoinc/'+product)
    fields.number.value=fields.run.value=out.textContent=''
    syncRepoMode()
  }
  fields.product.onchange=restore
  fields.provider.onchange=syncRepoMode
  restore()
  bindRepoPicker(picker)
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
  modal.setAttribute('aria-label',title)
  modal.onclose=()=>modal.classList.remove('wide')
  modal.innerHTML='<div class="stack"><div class="row"><h2>'+esc(title)+'</h2><button id="dismiss" class="icon-btn" aria-label="'+t('close')+'">✕</button></div>'+body+'</div>'
  $('dismiss').onclick=()=>closeDialog(modal)
  if(!modal.open)modal.showModal()
}
const memoryPath='context/system'
const contextCategories={background:'memoryBackground',interest:'memoryInterest',preference:'memoryPreference',
  convention:'memoryConvention',project_learning:'memoryProject',goal:'memoryGoal'}
const memoryApps={core:'memoryCore',vibe:'memoryVibe',bots:'memoryBots',pulse:'memoryPulse',command_center:'memoryCommandCenter'}
function memoryApp(id='bots'){
  const [name,kind]=id.replace('command-center','command_center').split('-'),app=t(memoryApps[name])
  return kind?t(({mobile:'memoryMobile',desktop:'memoryDesktop',app:'memoryApp'})[kind],{app}):app
}
const peerSummary=status=>Object.entries(status||{}).map(([key,value])=>[value,memoryApp(key.replace(/_url$/,''))+' · '+
  t(({ok:'synchronized',failed:'memorySyncFailed',unsupported:'memoryUnsupported'})[value])])
const memoryNumber=value=>Number(value||0).toLocaleString(locales[document.documentElement.lang])
const memoryOption=(id,label,selected)=>'<option value="'+esc(id)+'"'+(selected===id?' selected':'')+'>'+esc(label)+'</option>'
const memoryScope=scope=>memoryOption('user',t('memoryPersonal'),scope)+memoryOption('global',t('memoryCompany'),scope)
function categorySelect(value,all=false){
  return '<select name="category" aria-label="'+t('memoryCategory')+'">'+(all?memoryOption('',t('memoryCategoryAll')):'')+
    Object.entries(contextCategories).map(([id,key])=>memoryOption(id,t(key),value)).join('')+'</select>'
}
async function memoryRequest(scope,suffix,method,body,download=false){
  try{return await api(memoryPath+suffix,method,body,download)}
  catch(error){
    if(error.status===403&&scope==='global')error.message=t('memoryReadOnly')
    if(error.status===404&&suffix==='/import/commit')error.message=t('memoryExpired')
    throw error
  }
}
const contextPanel=(scope='user',view={})=>openPanel(t('memory'),
  ()=>api(memoryPath+'?scope=all&include_inactive=true&include_suggested=true'),data=>drawContext(data,scope,view))
function drawContext(data,scope='user',view={}){
  const admin=data.can_edit_global,company=data.entries.some(e=>e.scope==='global')||data.multi_user
  if(!company)scope='user'
  const global=scope==='global',editable=!global||admin
  const entries=data.entries.filter(e=>(e.scope||'user')===scope).sort((a,b)=>Number(b.pinned)-Number(a.pinned))
  const saved=entries.filter(e=>e.active&&e.status!=='suggested'),suggestions=entries.filter(e=>e.active&&e.status==='suggested')
  const apps=[...new Set(entries.map(e=>e.source_service))]
  const tab=(key,label)=>'<button role="tab" aria-controls="memoryPage" aria-selected="'+(scope===key)+'" tabindex="'+
    (scope===key?0:-1)+'" data-scope="'+key+'">'+t(label)+'</button>'
  const learn='<button id="memoryLearn" class="memory-toggle" role="switch" aria-checked="'+(global?data.global_auto_learn:data.auto_learn)+'">'+
    t(global?'memoryLearnGlobal':'memoryLearn')+'</button>'
  const search='<input id="memorySearch" type="search" aria-label="'+t('search')+'" placeholder="'+t('search')+'" value="'+esc(view.query)+'">'
  const clearLabel=global?'memoryClearGlobal':'memoryClear'
  const currentScope=global?'memoryCompany':'memoryPersonal'
  workspace(t('memory'),'<div id="memory" class="stack"><small>'+t(company?'memoryShared':'memorySolo')+'</small>'+
    (company?'<div role="tablist" class="row" aria-label="'+t('memory')+'">'+tab('user','memoryPersonal')+tab('global','memoryCompany')+'</div>':'')+
    '<div class="stack" id="memoryPage"'+(company?' role="tabpanel" aria-label="'+t(currentScope)+'"':'')+'>'+
    (global?'':learn)+(editable?'<form id="memoryAdd"><div class="row"><input name="content" aria-label="'+t('memoryInput')+
      '" placeholder="'+t('memoryInput')+'" autocomplete="off" required><button class="primary">'+t('memoryAdd')+'</button></div></form>':
      '<small>'+t('memoryReadOnly')+'</small>')+
    (saved.length>8?search:'')+
    '<div id="memoryDefault"><div class="stack" id="memoryList"><h3>'+t('memorySaved')+'</h3><div id="memoryRows" aria-live="polite"></div>'+
    (editable?'<div class="row" id="memoryFooter"><button id="memoryImport">'+t('memoryImport')+'</button>'+
      '<button class="btn-danger" id="memoryClear">'+t(clearLabel)+'</button></div>':'')+'</div></div>'+
    '<details id="memoryAdvanced"'+(view.advanced?' open':'')+'><summary>'+t('memoryAdvanced')+'</summary><div class="stack">'+
    (saved.length<=8?search:'')+'<div class="row" id="memoryFilters">'+categorySelect(view.category,true)+
    '<select aria-label="'+t('memoryApps')+'" name="source">'+memoryOption('',t('memoryApps'))+
    apps.map(app=>memoryOption(app,memoryApp(app),view.source)).join('')+'</select></div>'+
    '<div class="row"><label><input type="checkbox" id="memoryGroup"'+(view.group?' checked':'')+'>'+t('memoryGroup')+'</label>'+
    '<label><input type="checkbox" id="memoryForgotten"'+(view.forgotten?' checked':'')+'>'+t('memoryForgotten')+'</label></div>'+
    (global&&admin?learn+'<small>'+t('memoryRequiredHint')+'</small>':'')+'<div id="memoryDetailList"></div>'+
    (global&&admin&&suggestions.length?'<h3>'+t('memorySuggested')+'</h3><div id="memorySuggested"></div>':'')+
    '<hr><form id="memoryExport"><div class="row"><select name="scope" aria-label="'+t('memoryScope')+'">'+
    (company?memoryScope(scope):memoryOption('user',t('memoryPersonal')))+memoryOption('all',t('memoryAll'))+
    '</select><select name="format" aria-label="'+t('memoryFormat')+'">'+memoryOption('json',t('memoryJson'))+memoryOption('markdown',t('memoryMarkdown'))+
    '</select><button>'+t('memoryExport')+'</button></div><label><input type="checkbox" name="include_inactive">'+t('memoryIncludeForgotten')+'</label></form>'+
    (editable?'<hr><h3>'+t('memorySync')+'</h3><small>'+t('memorySyncHint')+'</small><div id="memoryStatus" role="status">'+
      peerSummary(view.status).map(([,message])=>'<small>'+esc(message)+'</small>').join('')+'</div>'+
      '<div><button id="memorySync">'+t('memorySyncNow')+'</button></div>':'')+
    (admin?memoryPeerForm(data):'')+'</div></details></div></div>')
  const root=$('memory'),advanced=$('memoryAdvanced'),rows=$('memoryRows'),list=$('memoryList')
  const active=()=>root.isConnected&&$('modal').open
  const tabs=root.querySelectorAll('[role=tab]')
  for(const button of tabs){
    button.onclick=()=>{
      const next=button.dataset.scope
      if(next===scope||!leaveForms(root))return
      drawContext(data,next)
    }
    button.onkeydown=e=>{
      if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
        e.preventDefault()
        tabs[e.key==='Home'?0:e.key==='End'?1:global?0:1].click()
      }
    }
  }
  async function reload(result,selected=scope){
    if(!active())return
    const next=selected===scope?view:{}
    if(result.peer_status)next.status=result.peer_status
    await contextPanel(selected,next)
  }
  async function write(suffix,method,body){
    if(!leaveForms(root))return CANCELLED
    const result=await memoryRequest(scope,suffix,method,body)
    await reload(result)
    for(const [value,message] of peerSummary(result.peer_status))if(value!=='ok')notify(message,'warning')
    return result
  }
  if(editable){
    const toggle=$('memoryLearn'),key=global?'global_auto_learn':'auto_learn'
    onAction(toggle,'save',()=>write('/settings','PUT',{[key]:!data[key]}))
    const add=track($('memoryAdd'))
    onSubmit(add,'create',()=>write('/learn','POST',{scope,explicit:true,entry:{content:add.elements.content.value.trim(),category:'preference'}}))
    $('memoryClear').onclick=()=>{
      if(leaveForms(root))memoryConfirm(clearLabel,t(global?'memoryClearGlobalConfirm':'memoryClearConfirm',
        {count:memoryNumber(saved.length+suggestions.length)}),async disable_auto_learn=>{
        const result=await memoryRequest(scope,'/clear','POST',{scope,confirm:'CLEAR',disable_auto_learn})
        await reload(result)
        const issues=peerSummary(result.peer_status).filter(([value])=>value!=='ok').map(([,message])=>message)
        return [t('memoryCleared',{count:memoryNumber(result.cleared_count)}),...issues].join(' · ')
      },true)
    }
    $('memoryImport').onclick=()=>{if(leaveForms(root))memoryImport(scope,admin,reload)}
    onAction($('memorySync'),'sync',()=>write('/sync','POST',{scope}))
  }
  if(admin)bindMemoryPeers(write)
  const exportForm=$('memoryExport')
  onSubmit(exportForm,'load',async()=>{
    const {scope,format,include_inactive}=exportForm.elements
    const query=new URLSearchParams({scope:scope.value,format:format.value,include_inactive:include_inactive.checked})
    const file=await memoryRequest(scope.value,'/export?'+query,'GET',undefined,true)
    const link=document.createElement('a')
    link.href=URL.createObjectURL(file)
    link.download='blasto-'+scope.value+(format.value==='json'?'.json':'.md')
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),1000)
  })
  function row(e,suggested=false){
    const el=document.createElement('div'),url='/'+encodeURIComponent(e.id)+'?scope='+scope
    el.className='memory-row'
    el.innerHTML='<div class="memory-text">'+esc(e.content)+(!e.active?'<small>'+t('memoryForgottenBefore')+'</small>':'')+
      (advanced.open&&global&&admin&&e.updated_by?
      '<small>'+esc(t('memoryUpdatedBy',{name:e.updated_by}))+'</small>':'')+'</div>'
    if(!editable)return el
    const button=(label,pressed)=>{
      const b=document.createElement('button')
      b.textContent=t(label)
      if(pressed!==undefined)b.setAttribute('aria-pressed',pressed)
      el.append(b)
      return b
    }
    if(!e.active){
      onAction(button('memoryRestore'),'restore',()=>write(url,'PATCH',{active:true}))
      return el
    }
    if(suggested){
      onAction(button('memoryApprove'),'approve',()=>write('/global/approve','POST',{ids:[e.id]}))
    }else{
      if(advanced.open){
        onAction(button(e.pinned?'unpin':'pin',e.pinned),'save',()=>write(url,'PATCH',{pinned:!e.pinned}))
        if(global)onAction(button('memoryRequired',e.required),'save',()=>write(url,'PATCH',{required:!e.required}))
      }
      button('memoryEdit').onclick=()=>{
        el.innerHTML='<form><textarea name="content" aria-label="'+t('memory')+'" required>'+esc(e.content)+'</textarea>'+
          '<div class="row">'+categorySelect(e.category)+'<button class="primary">'+t('save')+'</button>'+
          '<button type="button">'+t('memoryCancel')+'</button></div></form>'
        const form=track(el.firstElementChild)
        form.elements.content.focus()
        form.querySelector('button[type=button]').onclick=()=>{
          BlastoUI.setFormDirty(form,false)
          const restored=row(e)
          el.replaceWith(restored)
          restored.querySelector('button').focus()
        }
        onSubmit(form,'save',()=>write(url,'PATCH',Object.fromEntries(new FormData(form))))
      }
    }
    const forget=suggested?'memoryDiscard':'delete'
    button(forget).onclick=()=>{
      if(leaveForms(root))memoryConfirm(forget,t(global?'memoryForgetGlobal':'memoryForget'),async()=>{
        await write(url,'DELETE')
        return t('deleted')
      })
    }
    return el
  }
  if($('memorySuggested'))$('memorySuggested').append(...suggestions.map(e=>row(e,true)))
  const searchBox=$('memorySearch'),category=$('memoryFilters').querySelector('[name=category]'),source=$('memoryFilters').querySelector('[name=source]')
  function render(){
    if(!active())return
    if(!leaveForms(rows)){
      advanced.open=view.advanced
      searchBox.value=view.query
      category.value=view.category
      source.value=view.source
      $('memoryGroup').checked=view.group
      $('memoryForgotten').checked=view.forgotten
      return
    }
    const open=advanced.open
    Object.assign(view,{advanced:open,query:searchBox.value,category:category.value,source:source.value,
      group:$('memoryGroup').checked,forgotten:$('memoryForgotten').checked})
    const query=open||saved.length>8?view.query.trim().toLowerCase():''
    const visible=entries.filter(e=>(e.active?e.status!=='suggested':open&&view.forgotten)&&
      (!open||(!view.category||e.category===view.category)&&(!view.source||e.source_service===view.source))&&
      e.content.toLowerCase().includes(query))
    rows.replaceChildren()
    if(open&&view.group){
      for(const [id,key] of Object.entries(contextCategories)){
        const group=visible.filter(e=>e.category===id)
        if(!group.length)continue
        const heading=document.createElement('h3')
        heading.textContent=t(key)
        rows.append(heading,...group.map(e=>row(e)))
      }
    }else for(const entry of visible)rows.append(row(entry))
    if(!visible.length)rows.innerHTML='<p>'+t(saved.length||query||open&&(view.category||view.source)?'memoryNoMatch':'memoryEmpty')+'</p>'
    // Keep just one copy of each row. Advanced actions live inside the disclosure.
    $(open?'memoryDetailList':'memoryDefault').append(list)
  }
  advanced.ontoggle=()=>{
    if(advanced.open!==view.advanced){
      render()
      advanced.querySelector('summary').scrollIntoView({block:'nearest'})
    }
  }
  searchBox.oninput=category.onchange=source.onchange=$('memoryGroup').onchange=$('memoryForgotten').onchange=render
  render()
  ;(root.querySelector('[aria-selected=true]')||$('memoryLearn')||$('dismiss')).focus({preventScroll:true})
}

function memoryPeerForm(data){
  return '<form id="memoryPeers">'+Object.keys(memoryApps).map(key=>
    '<fieldset><legend>'+memoryApp(key)+'</legend><div class="row">'+input(t('memoryPeerUrl',{app:memoryApp(key)}),key+'_url',data.peers?.[key+'_url'],'url')+
    input(t('memoryToken'),key+'_token','','password','autocomplete="new-password" spellcheck="false"')+'</div>'+
    (data.peer_auth?.[key]?'<label><input type="checkbox" name="'+key+'_remove">'+t('memoryTokenRemove')+'</label>':'')+'</fieldset>'
  ).join('')+'<div class="row"><button>'+t('save')+'</button></div></form>'
}
function bindMemoryPeers(write){
  const form=track($('memoryPeers'))
  onSubmit(form,'save',()=>{
    const peers={},peer_tokens={}
    for(const name of Object.keys(memoryApps)){
      const url=form.elements[name+'_url'],token=form.elements[name+'_token']
      if(url.value!==url.defaultValue)peers[url.name]=url.value.trim()
      if(form.elements[name+'_remove']?.checked)peer_tokens[token.name]=''
      else if(token.value)peer_tokens[token.name]=token.value
      token.value=''
    }
    return write('/settings','PUT',{peers,peer_tokens})
  },{retry:false})
}
function memoryDialog(title){
  const dialog=document.createElement('dialog')
  dialog.id='memoryDialog'
  dialog.setAttribute('aria-labelledby','memoryTitle')
  dialog.innerHTML='<div class="stack"><h2 id="memoryTitle">'+t(title)+'</h2><div class="stack" id="memoryStep"></div></div>'
  document.body.append(dialog)
  dialog.onclose=()=>dialog.remove()
  return dialog
}
function memoryConfirm(label,question,apply,clear=false){
  const dialog=memoryDialog(label)
  $('memoryStep').innerHTML='<p>'+esc(question)+'</p>'+
    (clear?'<label><input type="checkbox" id="memoryStop">'+t('memoryStop')+'</label>':'')+
    '<div class="row wrap"><button id="memoryCancel" autofocus>'+t('memoryCancel')+'</button>'+
    '<button id="memoryConfirm" class="btn-danger">'+t(label)+'</button></div>'
  $('memoryCancel').onclick=()=>dialog.close()
  onAction($('memoryConfirm'),'delete',async()=>{
    const message=await apply(!!$('memoryStop')?.checked)
    dialog.close()
    return message
  },{toast:message=>message,retry:false})
  dialog.showModal()
}
function memoryImport(scope,admin,reload){
  const dialog=memoryDialog('memoryImportTitle'),step=$('memoryStep')
  const hints={auto:'memoryHintAuto',chatgpt:'memoryHintChatGPT',claude:'memoryHintClaude',cursor:'memoryHintCursor',
    blasto:'memoryHintBlasto',generic:'memoryHintOther'}
  const target=()=>t(scope==='global'?'memoryImportGlobal':'memoryImportUser')
  function start(){
    step.innerHTML='<form id="memoryUpload">'+
      (admin?'<label>'+t('memoryImportScope')+'<select name="scope">'+memoryScope(scope)+'</select></label>':'<small>'+target()+'</small>')+
      '<label>'+t('memoryImportSource')+'<select name="source">'+memoryOption('auto',t('memoryImportAuto'))+
      memoryOption('chatgpt',t('memoryChatGPT'))+memoryOption('claude',t('memoryClaude'))+memoryOption('cursor',t('memoryCursor'))+
      memoryOption('blasto',t('memoryImportBlasto'))+memoryOption('generic',t('memoryImportOther'))+'</select></label>'+
      '<small id="memoryHint">'+t(hints.auto)+'</small>'+
      '<label>'+t('memoryPaste')+'<textarea name="text" rows="5" autocomplete="off" spellcheck="false"></textarea></label>'+
      '<label class="memory-drop">'+t('memoryFile')+'<input type="file" name="file" accept=".zip,.json,.md,.txt,.cursorrules,.mdc"></label>'+
      '<div class="row wrap"><button type="button" id="memoryCancel">'+t('memoryCancel')+'</button>'+
      '<button class="primary">'+t('memoryPreview')+'</button></div></form>'
    const upload=$('memoryUpload'),{file,text,source}=upload.elements,drop=file.parentElement
    $('memoryCancel').onclick=()=>dialog.close()
    source.onchange=()=>$('memoryHint').textContent=t(hints[source.value])
    file.onchange=()=>{text.disabled=!!file.files.length}
    drop.ondragover=e=>{e.preventDefault();drop.classList.add('dropping')}
    drop.ondragleave=()=>drop.classList.remove('dropping')
    drop.ondrop=e=>{
      e.preventDefault()
      drop.classList.remove('dropping')
      if(!e.dataTransfer?.files.length)return
      file.files=e.dataTransfer.files
      file.onchange()
    }
    onSubmit(upload,'load',async()=>{
      if(admin)scope=upload.elements.scope.value
      let body={scope,source:source.value,text:text.value}
      if(file.files.length){
        body=new FormData()
        body.set('scope',scope)
        body.set('source',source.value)
        body.set('file',file.files[0])
      }else if(!text.value.trim())throw Error(t('memoryChoose'))
      text.value=file.value=''
      text.disabled=false
      const preview=await memoryRequest(scope,'/import/preview','POST',body)
      if(dialog.open)review(preview)
    },{retry:false,toast:false})
  }
  function review({preview_id,items,counts}){
    const status={new:'memoryNew',duplicate:'memoryDuplicate',forgotten_before:'memoryForgottenBefore',
      secret_removed:'memoryRedacted',dropped_secret:'memoryDropped'}
    const candidate=e=>{
      const disabled=e.status==='dropped_secret'?' disabled':''
      const note=e.status==='forgotten_before'?(scope==='global'?'memoryForgottenGlobal':'memoryForgottenUser'):
        e.note==='company_to_personal'?'memoryToPersonal':''
      return '<div class="stack memory-candidate" data-index="'+e.index+'"><div class="row wrap"><label>'+
        '<input type="checkbox" name="selected" aria-label="'+t('memoryImportItem',{number:memoryNumber(e.index+1)})+'"'+
        (e.selected&&!disabled?' checked':'')+disabled+'><span class="badge">'+t(status[e.status])+'</span></label>'+
        (disabled?'':categorySelect(e.category))+'</div>'+(note?'<small>'+t(note)+'</small>':'')+
        '<textarea name="content" aria-label="'+t('memory')+'" maxlength="500"'+disabled+'>'+esc(e.content)+'</textarea></div>'
    }
    const summary=t('memoryImportSummary',{count:memoryNumber(items.length),duplicates:memoryNumber(counts.duplicate),
      forgotten:memoryNumber(counts.forgotten_before),redacted:memoryNumber(counts.secret_removed),
      skipped:memoryNumber((counts.dropped_secret||0)+(counts.skipped||0))})
    step.innerHTML='<strong>'+target()+'</strong><small role="status">'+(items.length?summary:t('memoryImportNone'))+'</small>'+
      '<form id="memoryReview">'+Object.entries(contextCategories).map(([category,key])=>{
        const group=items.filter(e=>e.category===category)
        return group.length?'<h3>'+t(key)+'</h3>'+group.map(candidate).join(''):''
      }).join('')+'<div class="row wrap"><button type="button" id="memoryCancel">'+t('memoryCancel')+'</button>'+
      '<button type="button" id="memoryRestart">'+t('memoryRestart')+'</button>'+
      '<button class="primary" id="memoryCommit" aria-live="polite"></button></div></form>'
    const form=$('memoryReview'),commit=$('memoryCommit')
    const checked=()=>[...form.querySelectorAll('input:checked:not(:disabled)')]
    function update(){
      const count=checked().length
      commit.disabled=!count
      commit.textContent=t(count===1?'memoryImportOne':'memoryImportCount',{count:memoryNumber(count)})
    }
    update()
    form.onchange=update
    $('memoryCancel').onclick=()=>dialog.close()
    $('memoryRestart').onclick=()=>{start();$('memoryUpload').elements.text.focus()}
    ;(form.querySelector('input:enabled')||$('memoryRestart')).focus()
    onSubmit(form,'save',async()=>{
      const items=checked().map(box=>{
        const row=box.closest('[data-index]')
        return {index:Number(row.dataset.index),category:row.querySelector('select').value,content:row.querySelector('textarea').value}
      })
      if(!items.length)return CANCELLED
      const result=await memoryRequest(scope,'/import/commit','POST',{preview_id,scope,items,sync:true})
      dialog.close()
      await reload({...result,peer_status:result.peer_status||result.peers},scope)
      return result
    },{retry:false,toast:result=>[t('memoryImported',{imported:memoryNumber(result.imported_count),merged:memoryNumber(result.merged_count),
      skipped:memoryNumber(result.skipped_count)}),...peerSummary(result.peer_status||result.peers).map(([,message])=>message)].join(' · ')})
  }
  start()
  dialog.showModal()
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
    input(t('name'),'name','','text','required')+area('Details','description',$('draft').value)+
    '<div id="vibeRepo">'+repoPickerHtml('repo')+'</div>',async d=>{
      if(d.type==='project')await api('vibe/projects','POST',{name:d.name,description:d.description,...(d.repo?{repo:d.repo}:{})})
      else{
        if(!created)await api('vibe/projects/'+encodeURIComponent(project.id)+'/actions','POST',{...d,content:d.description})
        created=true
        await api('vibe/context/sync','POST',{thread_id:id,project_id:project.id})
      }
      if(current?.id===id)select(id)
    },null,false,'create',{once:true})
  const form=$('modal').querySelector('form'), slot=$('vibeRepo'), type=form.elements.type
  const sync=()=>{slot.hidden=type.value!=='project'}
  type.onchange=sync
  sync()
  bindRepoPicker(slot.querySelector('[data-repo-picker]'))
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
$('language').onchange=changeLanguage
async function changeLanguage(e){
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
body{display:flex;flex-direction:column;min-height:100vh;min-height:100dvh;margin:0;font-size:16px}
.blasto-topbar #language{border-color:transparent;background:none;color:var(--muted)}
.auth-card{width:min(380px,calc(100% - 40px));margin:auto;padding:24px 0 max(72px,env(safe-area-inset-bottom));text-align:center}
.auth-card>img{display:block;margin:0 auto 20px}
.auth-card h1{margin:0 0 28px;font:500 30px/1.2 var(--serif);letter-spacing:-.01em}
.auth-card label{display:block;margin:12px 0;color:var(--muted);font-size:14px;text-align:left}
.auth-card input,.auth-card select{display:block;width:100%;margin-top:6px;border-radius:12px;font-size:16px}
.auth-card form>button,.auth-card .primary{width:100%;min-height:44px;margin:12px 0}
summary{display:flex;align-items:center;justify-content:center;min-height:44px;color:var(--muted);font-size:14px;cursor:pointer}
.auth-card a:not(.primary){display:inline-flex;align-items:center;min-height:44px}
${topBarStyle}
${authErrorCss}
</style></head>
${pageBody}`
const authBar = (lang: Language, title: Key, urls: Record<string, string>, hostname: string) => topBar(lang, urls, hostname, {
  title: `<div class="blasto-topbar-title">${translator(lang)(title)}</div>`,
  actions: `${switcher(lang)}<div data-blasto-theme-control data-hidden-feature="header"></div>`,
}) + authSheet(translator(lang))
const authScript = (lang: Language) => `${switcherScript(lang)}
BlastoUI.initTheme()
BlastoUI.initNavSheet()
matchMedia('(min-width: 1024px)').addEventListener('change',BlastoUI.closeNavSheet)`
const authLogo = '<img src="/repo-icons/bots.svg" alt="Blasto Bots" width="44" height="44">'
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
  return String.raw`<!doctype html><html lang="${lang}" dir="ltr"${legacyAttribute()}>
${authHead}
${authBar(lang, setup ? "createOwner" : "login", urls, hostname)}
<main class="auth-card">
${authLogo}
<h1>${setup?t('createOwner'):t('login')}</h1>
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
${authScript(lang)}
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
  return `<!doctype html><html lang="${lang}" dir="ltr"${legacyAttribute()}>
${authHead}
${authBar(lang, "login", urls, hostname)}
<main class="auth-card">
${authLogo}
<h1>${t("login")}</h1>
${authErrorBanner(message)}
<a class="button primary" id="signIn" href="/api/auth/sso/login">${t("ssoSignIn")}</a>
${leave && `<a href="${leave}">${t("ssoSwitch")}</a>`}</main>
${kitScript}
<script>
${authScript(lang)}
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
  return `<!doctype html><html lang="${lang}" dir="ltr"${legacyAttribute()}>
${authHead}
${authBar(lang, "billingLocked", urls, hostname)}
<main class="auth-card">${authLogo}<h1>${t("billingLocked")}</h1><p>${t("billingHelp")}</p>
<a class="button primary" href="${escapeAttr(renewUrl)}">${t("billingRenew")}</a></main>
${kitScript}
<script>
${authScript(lang)}
</script></body></html>`
}
