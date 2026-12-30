import { recall } from "./blasto-runtime.ts"
import { switcherMenu } from "./app-switcher.ts"
import { switcherScript, topBar, topBarStyle } from "./app-switcher-ui.ts"
import { aiKeysScript } from "./ai_keys_ui.ts"
import { helpDialog, helpScript } from "./help_ui.ts"
import { markdownScript, markdownStyle } from "./markdown.ts"
import { ATTACHMENT_POLICY } from "./attachments.ts"
import { actionScript, authSheet, baseStyle, glyph, kitScript, navScript, navSheet, pageBody, pageHead, themeScript } from "./shell_ui.ts"
import { catalogs, translator, type Key } from "./i18n/messages.ts"
import { hash } from "./icons.ts"
import type { Language } from "./i18n/languages.ts"
import { INTL_LOCALES } from "./i18n/locale-format.ts"
import { dateTimeOptions } from "./i18n/datetime.ts"

function switcher(lang: Language = "en") {
  const t = translator(lang)
  return `<select id="language" aria-label="${t("language")}">
<option lang="en" value="en" ${lang === "en" ? "selected" : ""}>English</option>
<option lang="es" value="es" ${lang === "es" ? "selected" : ""}>Español</option></select>`
}

const languages = Object.keys(catalogs) as Language[]
// Technical notes and the plain words shown instead.
const plainNotes = { offline: "noteOffline", badToken: "noteAccess", timedOut: "noteSlow", noReport: "noteNoReply", maxHops: "noteHandoffs", noTask: "noteFailed", http: "noteFailed" }

// Browsers match only the last suffix, so .gz already covers .tar.gz.
const accept = Object.values(ATTACHMENT_POLICY.categories).flatMap(c => c.types.flatMap(x => x.extensions))
  .filter((x, i, all) => x.lastIndexOf(".") === 0 && all.indexOf(x) === i).join(",")

const embed = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c")
const pageStyle = String.raw`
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
#nav{flex:1;min-height:0;display:flex;flex-direction:column}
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
#live{padding:8px var(--gutter)}
#log{position:relative;flex:1;min-height:0;display:flex;flex-direction:column;gap:32px;overflow-y:auto;overscroll-behavior:contain;padding:28px var(--gutter) 40px;scrollbar-width:thin;scrollbar-color:var(--blasto-line-strong) transparent}
#log>*{flex-shrink:0;margin-top:0;margin-bottom:0}
#log>button{align-self:flex-start}
#log[data-older]::before{content:attr(data-older);position:absolute;inset:4px 0 auto;color:var(--muted);font:400 12px/16px var(--blasto-font-body);text-align:center}
/* The browser skips messages that are off the screen. The last ones keep their real size, so a chat opens exactly at its end. */
@supports(overflow-anchor:auto){#log>:nth-last-child(n+12){content-visibility:auto;contain-intrinsic-block-size:auto 120px;overflow-clip-margin:12px}}
.to-end{position:relative;height:0}
.to-end button{position:absolute;z-index:1;bottom:10px;left:calc(50% - 22px);width:44px;min-height:44px;padding:0;border-radius:50%;box-shadow:var(--blasto-shadow-raised)}
.outline{display:grid;gap:32px}
.outline i{width:100%;height:96px;border-radius:12px;background:var(--bubble)}
.outline i:nth-child(odd){justify-self:end;width:44%;height:44px;border-radius:18px}
.late{animation:late .2s step-end backwards}
@keyframes late{from{visibility:hidden}}
.bubble{position:relative;white-space:pre-wrap;font-size:16px;line-height:1.5}
.bubble.user{align-self:flex-end;width:fit-content;max-width:76%;padding:10px 16px;border-radius:18px;background:var(--bubble)}
.bubble:not(.user){font:var(--reply);color:var(--soft)}
#log>.bubble:not(.user,:last-child){padding-bottom:var(--reply-gap);border-bottom:1px solid var(--reply-line)}
.bubble[aria-busy=true]{opacity:.65}
.bubble form{margin-top:12px;white-space:normal;font:400 15px/1.5 var(--blasto-font-body)}
.bubble small{margin-top:6px;font-family:var(--blasto-font-body)}
.who{display:flex;align-items:center;gap:8px;margin-bottom:6px;font:500 13px/1.4 var(--blasto-font-body);color:var(--muted)}
.who b{font-weight:500}
.who .icon{width:20px;height:20px;border-radius:6px}
/* Screen readers always hear who is speaking. The page shows it only where the layout does not say it. */
.who:not(.shown){position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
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
.status-dot{width:9px;height:9px;flex:none;margin-right:8px;border-radius:50%;box-sizing:border-box}
.status-dot[data-status=working]{border:2px solid #3b82f6;border-top-color:transparent}
.status-dot[data-status=needs_input]{background:#eab308}
.status-dot[data-status=done]{background:#22c55e}
@media(prefers-reduced-motion:no-preference){.status-dot[data-status=working]{animation:spin .9s linear infinite}}
@keyframes spin{to{transform:rotate(360deg)}}

/* Composer */
#composer,#setupChat{flex:none;gap:0;width:calc(100% - 24px);max-width:712px;margin:0 auto max(20px,env(safe-area-inset-bottom));background:var(--blasto-surface);border:1px solid var(--blasto-line-strong);border-radius:24px;box-shadow:var(--blasto-shadow-raised)}
#composer:focus-within,#setupChat:focus-within{border-color:var(--muted)}
#composer textarea,#setupChat input{border:0;background:none;box-shadow:none;outline:0;font-size:16px;line-height:24px}
#composer textarea{display:block;min-height:46px;max-height:200px;padding:16px 18px 6px;resize:none;field-sizing:content}
@supports not (field-sizing:content){#composer textarea{height:70px}}
#composer textarea::placeholder,#setupChat input::placeholder{color:var(--muted);opacity:1}
.tools{display:flex;align-items:center;gap:4px;padding:4px 8px 8px}
.pick-button{flex:none;gap:6px;min-width:44px;min-height:44px;padding:0 10px;border:0;border-radius:10px;background:none;color:var(--muted);font-size:13px;font-weight:500}
.pick-button:hover{background:var(--blasto-surface-hover);color:var(--ink)}
.pick-button>span{max-width:9rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.model-option{display:grid;justify-content:start;justify-items:start;gap:2px;width:100%;margin-top:8px;padding:10px 12px;border-radius:12px;background:none;text-align:left}
.model-option small{color:var(--muted);font-size:13px;font-weight:400}
.model-option[aria-checked=true],#speedList [aria-checked=true]{border-color:var(--accent);background:var(--blasto-accent-soft)}
#speedBox{margin:12px 0 0;padding:0;border:0}
#speedList{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
#speedList button{min-height:36px;padding:0 12px;border-radius:999px;background:none;font-weight:500}
#send{margin-left:auto}
#attach{padding:0;border:0;background:none;color:var(--muted)}
#attach:hover{background:var(--blasto-surface-hover);border-radius:10px}
#send{flex:none;width:44px;min-width:44px;height:44px;min-height:44px;margin-left:auto;padding:0;border:0;border-radius:50%;background:var(--accent);color:var(--blasto-on-accent)}
#send:hover:not(:disabled){background:var(--blasto-accent-hover)}
#send .i{stroke-width:2}
/* While a bot replies, the send button names the queue action. */
#send[data-label]{width:auto;gap:6px;padding:0 16px 0 12px;border-radius:999px}
#send[data-label]::after{content:attr(data-label);font:500 14px/1 var(--blasto-font-body)}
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

/* Side panels and dialogs */
#panel{width:min(360px,36%);padding:18px;overflow:auto;background:var(--bg);border-left:1px solid var(--line)}
#panel .bubble{max-width:100%;margin-bottom:18px}
#botSchedules{margin-top:36px}
#botSchedules article{display:grid;gap:6px;padding:12px 0;border-top:1px solid var(--line)}
#botSchedules .row{flex-wrap:wrap}
#botSchedules h3{flex:1;margin:0}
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

.selected:not(.nav-item),[aria-pressed=true]:not([data-pin],.theme-segmented>*,.segmented>*,.filters>*){background:var(--blasto-accent-soft);color:var(--blasto-accent-text);border-color:var(--accent)}
.tint{--tint:var(--light);--edge:var(--light-edge);--name:var(--light-name);padding:12px 16px;border:1px solid var(--edge);border-radius:14px;background:var(--tint)}
:root[data-theme=dark] .tint{--tint:var(--dark);--edge:var(--dark-edge);--name:var(--dark-name)}
@media(prefers-color-scheme:dark){:root:not([data-theme=light]) .tint{--tint:var(--dark);--edge:var(--dark-edge);--name:var(--dark-name)}}
.tint b{color:var(--name)}
.appearance{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px}
.appearance .theme-segmented{flex:1 1 230px}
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
 #panel{position:fixed;inset:0;z-index:120;width:auto;border:0;padding:max(18px,env(safe-area-inset-top)) max(18px,env(safe-area-inset-right)) max(18px,env(safe-area-inset-bottom)) max(18px,env(safe-area-inset-left))}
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
@media(max-width:1023px),(pointer:coarse){#nav .side-search input{font-size:16px}}
@media(pointer:coarse){button,.button,select,#nav .side-search input{min-height:44px}}
${markdownStyle}
${topBarStyle}
`

/** The chat page. Its style, script and words are files that browsers keep, so it holds only what differs per installation. */
export function html(lang: Language = "en", urls: Record<string, string> = {}, hostname = "") {
  const t = translator(lang)
  return String.raw`<!doctype html>
<html lang="${lang}" dir="ltr">
${pageHead}
<link rel="stylesheet" href="${fileUrl("/bots.css")}"></head>
${pageBody}
${topBar(lang, urls, hostname, {
    title: `<h1 class="blasto-topbar-title"><button type="button" id="botSwitch" aria-controls="navSheet"><span class="t" id="topTitle">${t("chats")}</span>${glyph("down")}</button></h1>`,
    actions: `<button type="button" class="icon-btn" id="newChatTop" aria-label="${t("newChat")}" title="${t("newChat")}">${glyph("compose")}</button>
<button type="button" class="icon-btn" id="chatMenuBtn" hidden aria-haspopup="menu" aria-expanded="false" aria-label="${t("chatActions")}" title="${t("chatActions")}">${glyph("more")}</button>`,
    account: `<button type="button" id="logout" class="btn btn-ghost">${t("logout")}</button>`,
  })}
${navSheet(t)}
<main>
<section class="stack" id="chatPane">
<select id="language" hidden aria-label="${t("language")}">
<option lang="en" value="en" ${lang === "en" ? "selected" : ""}>English</option>
<option lang="es" value="es" ${lang === "es" ? "selected" : ""}>Español</option></select>
<h2 id="title" hidden></h2>
<div id="live" hidden></div>
<div id="log"></div>
<div class="to-end"><button type="button" id="toEnd" hidden aria-label="${t("toNewest")}" title="${t("toNewest")}">${glyph("down")}</button></div>
<div id="thinking" class="thinking" hidden><div class="step"><span class="spin" aria-hidden="true"></span><span id="thinkingLabel">${t("thinking")}</span></div></div>
<form id="setupChat" hidden>
<div id="setupRepo" hidden></div>
<div id="replies" class="row wrap"></div>
<div class="row"><input id="reply" required autocomplete="off" aria-label="${t("reply")}"><button class="primary">${t("send")}</button></div>
</form>
<form id="composer" hidden>
<div id="queued" class="queued" role="list" aria-label="${t("queued")}" hidden></div>
<div id="attachments" class="row wrap" hidden></div><small id="uploadStatus" role="status"></small>
<textarea rows="1" id="draft" aria-label="${t("message")}" placeholder="${t("message")}"></textarea>
<div class="tools"><input type="file" id="fileInput" multiple hidden accept="${accept}">
<button type="button" class="icon-btn" id="attach" aria-label="${t("attachFiles")}" title="${t("attachFiles")}">${glyph("plus")}</button>
<button type="button" class="pick-button" id="pickOpen" aria-haspopup="dialog" aria-label="${t("modelSettings")}" title="${t("modelSettings")}">${glyph("tune")}<span id="pickName" hidden></span></button>
<button id="send" class="primary" aria-label="${t("send")}" title="${t("send")}">${glyph("up")}</button></div>
</form>
</section>
<aside hidden id="panel"></aside>
</main>
${helpDialog}
<dialog id="modal"></dialog>
<dialog id="pickDialog" aria-labelledby="pickTitle"><form method="dialog">
<h2 id="pickTitle">${t("modelChoose")}</h2>
<p>${t("modelChooseHelp")}</p>
<div id="modelList" role="radiogroup" aria-label="${t("model")}"></div>
<fieldset id="speedBox"><legend>${t("speedMode")}</legend><div id="speedList" role="radiogroup" aria-label="${t("speedMode")}"></div></fieldset>
<div class="actions"><button class="primary">${t("pickDone")}</button></div>
</form></dialog>
<dialog id="aiKeysDialog" class="wide" aria-label="${t("aiKeys")}"></dialog>
${kitScript}
<script>
const appUrls=${embed(Object.fromEntries(switcherMenu(hostname, urls).map(app => [app.id, app.web_url])))}
const catalogs={},wordFiles=${embed(Object.fromEntries(languages.map(l => [l, fileUrl(`/bots.${l}.js`)])))}
</script>
<script src="${fileUrl(`/bots.${lang}.js`)}"></script>
<script src="${fileUrl("/bots.js")}"></script></html>`
}

// The page brings the words of its language. Another one is loaded when someone picks it.
const pageScript = () => String.raw`
let strings=catalogs[document.documentElement.lang]
const loadWords=lang=>catalogs[lang]?undefined:new Promise((resolve,reject)=>{
  const script=document.createElement('script')
  script.src=wordFiles[lang]
  script.onload=resolve
  script.onerror=()=>{script.remove();reject(Error(t('loadFailed')))}
  document.head.append(script)
})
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
  $('aiKeysDialog').ariaLabel=t('aiKeys')
  $('language').ariaLabel=t('language')
  $('helpOpen').ariaLabel=$('helpOpen').querySelector('span').textContent=t('helpOpen')
  $('menu').ariaLabel=t('menu')
  $('navSheet').ariaLabel=$('nav').ariaLabel=t('chats')
  $('newChatTop').ariaLabel=$('newChatTop').title=t('newChat')
  $('toEnd').ariaLabel=$('toEnd').title=t('toNewest')
  $('sidebarToggle').ariaLabel=$('sidebarToggle').title=t('toggleSidebar')
  $('account').ariaLabel=$('accountLabel').textContent=t('settings')
  $('settingsLabel').textContent=t('settings')
  $('logout').textContent=$('signOutLabel').textContent=t('logout')
  $('sheetClose').ariaLabel=t('close')
  appearance.localize()
  $('reply').ariaLabel=t('reply')
  $('thinkingLabel').textContent=t('thinking')
  $('draft').ariaLabel=$('draft').placeholder=t('message')
  $('attach').ariaLabel=$('attach').title=t('attachFiles')
  drawFiles()
  $('queued').ariaLabel=t('queued')
  $('send').ariaLabel=$('send').title=$('setupChat').querySelector('button.primary').textContent=t('send')
}
const $=id=>document.getElementById(id)
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
// Technical detail stays reachable, but closed until someone asks for it.
const tech=text=>text?'<details class="tech"><summary>'+t('details')+'</summary><small>'+esc(text)+'</small></details>':''
let state,current,room,timer,version=0,last='',navQuery='',recents=[],showArchived=false,chatMenuId='',spaces=[]
// How often to read, from blasto/polling.blasto. Coming back to the tab reads at once.
const paces=${recall("chat-polling", {})}
const pace=busy=>document.hidden?paces.hidden:busy?paces.active:paces.idle
// A chat opens with its newest messages, also from blasto/conversations.blasto.
const pageSize=${JSON.parse(recall("message-page", { sized: false, before: false, after: false, waits: false })).limit}
let reading=0,again=false,wake=()=>{},wakePanel=()=>{}
document.addEventListener('visibilitychange',()=>{if(!document.hidden){wake();wakePanel()}})
// Chats opened before, the text and files not sent in each, and where the person was reading. In memory only.
const opened=new Map(),unsent=new Map(),places=new Map()
${markdownScript}
// Only bots write Markdown. What a person types stays exactly as typed.
const messageBody=(text,fromBot)=>fromBot?renderMarkdown(text):'<div>'+esc(text)+'</div>'
const uploads=${JSON.stringify(ATTACHMENT_POLICY)}
let pending=[],usageSeen=''
const iconSrc=x=>x.src||'/api/storage/objects/'+encodeURIComponent(x.id)
const icon=(bot,cls='')=>bot?.icon?'<img class="icon '+cls+'" alt="" src="'+esc(iconSrc(bot.icon))+'">':''
const icons=x=>x?.members?'<span class="icons">'+x.members.slice(0,3).map(id=>icon(state.bots.find(b=>b.id===id))).join('')+'</span>':icon(x)
const unreadText=id=>{
  const n=state.unread.threads[id]||state.unread.replies[id]
  return n>99?'99+':n||''
}
// Blue and spinning while a bot works, yellow when it needs your input, green when it is done.
const dot=id=>{
  const s=state.unread.activity?.[id]
  const label={working:t('status_working'),needs_input:t('status_needs_input'),done:t('status_done')}[s]
  return label?'<span class="status-dot" data-status="'+s+'" role="img" aria-label="'+label+'" title="'+label+'"></span>':''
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
  if(changed&&$('navList'))drawNavList()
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
  clearTimeout(timer)
  if(v!==version)return
  wake=()=>watch(v)
  if(reading===v)return
  reading=v
  try{
    const unread=await api('state/unread')
    if(v===version)badges(unread)
    connection()
  }catch(error){
    if(v===version)connection(error)
  }finally{
    if(reading===v)reading=0
    if(v===version)timer=setTimeout(()=>watch(v),pace(false))
  }
}
${actionScript}
${navScript}
for(const button of [$('logout'),$('signOut')])signOutWith(button)
function signOutWith(button){onAction(button,'signOut',async()=>{
  const {logout_url}=await api('logout','POST')
  appSwitch.clear()
  helpCenter.identify(null)
  location.replace(logout_url||'/')
},{toast:false,errorBox:document.createElement('div'),ask:()=>new Promise(resolve=>leaveForms(document,()=>resolve(true),()=>resolve(false)))})}
async function api(path,method='GET',data,signal){
  // The browser sets the multipart boundary for uploads.
  const upload=data instanceof FormData
  const headers={...(!upload&&{'Content-Type':'application/json'}),'Accept-Language':navigator.languages?.join(',')||navigator.language}
  const res=await fetch('/api/'+path,{method,headers,body:upload?data:JSON.stringify(data),signal})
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
  if(bot.id==='chief'&&bot.role===${embed(catalogs.en.chiefRole)})return t('chiefRole')
  if(bot.id==='engineer'&&bot.role===${embed(catalogs.en.engineerRole)})return t('engineerRole')
  return bot.role
}
${themeScript}
// Times for the Performance panel of the browser. They are never sent anywhere and hold no chat, name or text.
const startTime=name=>performance.mark('blasto '+name)
function endTime(name){
  if(!performance.getEntriesByName('blasto '+name,'mark').length)return
  performance.measure('blasto '+name,'blasto '+name)
  performance.clearMarks('blasto '+name)
}
// The chat that waits for the first word of a reply, and its newest message before.
let awaited=null
async function load(id=current?.id){
  const shared=api('spaces').catch(()=>({spaces:[]})),before=state
  try {
    const next=await api('state')
    await loadWords(next.settings.locale)
    state=next
    renderPicker()
  }catch(error){
    applyLanguage(document.documentElement.lang)
    $('nav').innerHTML='<p>'+esc(error.message)+'</p>'
    if(!wide.matches)BlastoUI.openNavSheet(sheet,$('menu'))
    throw error
  }
  preparing.clear()
  if(before&&(before.user_id!==state.user_id||before.workspace_id!==state.workspace_id)){
    for(const saved of [opened,unsent,places])saved.clear()
    current=null
  }
  helpCenter.identify(state)
  applyLanguage(state.settings.locale)
  appSwitch.identify(state)
  appearance.identify(state)
  identifyAccount()
  sidebar()
  badges(state.unread)
  const first=state.bots.find(b=>!b.archived)?.id||state.rooms.find(r=>!r.archived)?.id
  ;({spaces}=await shared)
  if(spaces.length)drawNavList()
  // Saved chats show while the current ones load. Those that are gone must not.
  for(const saved of opened.keys())if(![...state.bots,...state.rooms,...spaces].some(x=>x.id===saved))opened.delete(saved)
  select(id||(!state.onboarding.complete?'setup':first))
}
// Use the account initial when the sign-in ID reads like a name.
function identifyAccount(){
  const id=state.user_id||'',name=/^[^\s@]{1,24}$/.test(id)&&!/\d{4}|^default$/.test(id)?id:t('accountName')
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
  return '<div class="item recent"><button data-open="'+x.id+'">'+dot(x.id)+'<span class="t">'+esc(x.name)+'</span>'+(x.members?pill(x.id):'')+'</button>'+chatMenuButton(x)+'</div>'
}
function chatItem(x){
  return '<div class="item"><button data-open="'+x.id+'" title="'+esc(x.name)+'">'+dot(x.id)+icons(x)+'<span class="t">'+esc(x.name)+'</span>'+pill(x.id)+'</button>'+chatMenuButton(x)+'</div>'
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
function saveRecents(ids){
  recents=ids
  try{localStorage.setItem(recentsKey(),JSON.stringify(recents))}catch{}
}
async function deleteConversation(id){
  await api('conversations/'+id,'DELETE')
  opened.delete(id)
  saveRecents(recents.filter(x=>x!==id))
  const next=current?.id===id?nextActiveChat(id):current?.id
  await load(next||undefined)
  if(!next)newChat()
}
// Shows at once. After a failure the chat goes back to where it was.
async function archiveConversation(id,archive){
  const x=[...state.bots,...state.rooms].find(item=>item.id===id),{archived,archived_at}=x,listed=recents
  x.archived=archive
  x.archived_at=archive?new Date().toISOString():null
  if(archive)saveRecents(recents.filter(item=>item!==id))
  drawNavList()
  const next=archive&&current?.id===id?nextActiveChat(id):null
  if(next)select(next)
  else if(next==='')newChat()
  try{await api('conversations/'+id+'/'+(archive?'archive':'unarchive'),'POST',{})}
  catch(error){
    Object.assign(x,{archived,archived_at})
    saveRecents(listed)
    drawNavList()
    if(next!==null&&(current?.id||'')===next)select(id)
    throw error
  }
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
  menu.innerHTML='<button type="button" role="menuitem" data-chat-action="share">'+t('shareChat')+'</button>'+
    (state.bots.includes(x)?'<button type="button" role="menuitem" data-chat-action="edit">'+t('editBot')+'</button>':'')+
    '<button type="button" role="menuitem" data-chat-action="'+archive+'">'+t(archive)+'</button>'+
    '<button type="button" role="menuitem" data-chat-action="delete">'+t('delete')+'</button>'
  document.body.append(menu)
  const box=button.getBoundingClientRect()
  menu.style.top=Math.min(box.bottom+4,innerHeight-menu.offsetHeight-8)+'px'
  menu.style.left=Math.min(box.left,innerWidth-menu.offsetWidth-8)+'px'
  menu.querySelector('[data-chat-action=archive], [data-chat-action=unarchive]')?.focus()
  const edit=menu.querySelector('[data-chat-action=edit]')
  if(edit)edit.onclick=()=>{closeChatMenu();inspect(x)}
  menu.querySelectorAll('[data-chat-action]:not([data-chat-action=edit])').forEach(item=>onAction(item,item.dataset.chatAction==='delete'?'delete':item.dataset.chatAction,async()=>{
    const action=item.dataset.chatAction
    if(action==='share'){closeChatMenu();shareChat(id);return}
    closeChatMenu()
    await (action==='delete'?deleteConversation(id):archiveConversation(id,action==='archive'))
  },{toast:()=>t(item.dataset.chatAction==='delete'?'deleted':item.dataset.chatAction==='unarchive'?'restored':'archivedDone'),
    ask:item.dataset.chatAction==='delete'&&(async()=>{
      const yes=await askDelete(t('confirmDeleteConversation'),t('deleteConversation'))
      if(!yes)closeChatMenu()
      return yes
    })}))
}
function matchesNav(x){
  const q=navQuery.trim().toLowerCase()
  if(q&&!(x.name+' '+(x.description||'')+' '+(x.role||'')).toLowerCase().includes(q))return false
  return true
}
function drawNavList(){
  const all=[...state.bots,...state.rooms]
  const pool=all.filter(x=>showArchived?!!x.archived:!x.archived)
  const shown=pool.filter(matchesNav)
  const group=(title,rows,item=chatItem)=>rows.length?'<p class="nav-group">'+t(title)+'</p>'+rows.map(item).join(''):''
  const bots=x=>!x.members,rest=shown.filter(x=>!x.pinned)
  const shared=spaces.filter(x=>!navQuery.trim()||x.name.toLowerCase().includes(navQuery.trim().toLowerCase()))
  $('navList').innerHTML=(showArchived?group('archived',shown):
    group('bots',shown.filter(bots))+group('recents',recentChats(shown),recentItem)+
    (shared.length?'<p class="nav-group">'+t('sharedChats')+'</p>'+shared.map(x=>'<div class="item"><button data-space="'+x.id+'"><span class="t">'+esc(x.name)+'</span></button></div>').join(''):''))+
    (shown.length||shared.length?'':'<p>'+t(showArchived?'noArchived':'noMatches')+'</p>')
  navItems()
  markNav(navButton(current?.id))
  $('nav').querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>select(b.dataset.open))
  $('nav').querySelectorAll('[data-space]').forEach(b=>b.onclick=()=>openSpace(b.dataset.space))
  $('nav').querySelectorAll('[data-chat-menu]').forEach(b=>b.onclick=e=>{e.stopPropagation();openChatMenu(b,b.dataset.chatMenu)})
}
function coreLink(label,path){
  let base=appUrls.core||''
  if(!base)try{base=JSON.parse($('blastoSwitcherApps').textContent).find(app=>app.id==='core')?.web_url||''}catch{}
  return base?'<a href="'+esc(path?new URL(path,base).href:base)+'" target="_blank" rel="noopener noreferrer">'+label+'</a>':''
}
function preferences(){
  workspace(t('settings'),'<div id="settingsHome"><div class="pref"><span id="themeLabel">'+t('appearance')+'</span><div data-blasto-theme-control aria-labelledby="themeLabel"></div></div>'+
    '<div class="pref"><label for="prefLanguage">'+t('language')+'</label><select id="prefLanguage">'+$('language').innerHTML+'</select></div>'+
    '<div class="pref"><span>'+t('aiKeys')+'</span><button type="button" id="settingsAiKeys">'+t('aiKeys')+'</button></div>'+
    '<div class="pref"><span>'+t('accountName')+'<small>'+esc(state.user_id)+'</small></span><button type="button" id="settingsSignOut">'+t('logout')+'</button></div>'+
    '<div class="pref licenseStatus" id="licenseStatus"><span>'+t('licenseTitle')+'</span><small id="licenseLabel"></small></div>'+
    '<div class="pref">'+(coreLink(t('machines'),'/#machines')||'<span>'+t('machines')+'</span>')+'<small>'+t('machinesHint')+'</small></div>'+
    '<div class="pref">'+(coreLink(t('moreInCore'))||'<span>'+t('moreInCore')+'</span>')+'</div></div>')
  $('modal').classList.remove('wide')
  BlastoUI.syncThemeControls()
  $('prefLanguage').value=document.documentElement.lang
  $('prefLanguage').onchange=async e=>{
    await switchLanguage(e.target)
    if($('modal').open&&$('prefLanguage')){preferences();$('prefLanguage').focus()}
  }
  $('settingsAiKeys').onclick=()=>{$('modal').close();openAiKeys()}
  signOutWith($('settingsSignOut'))
  api('license/status').then(showLicense).catch(()=>{$('licenseLabel').textContent=t('licenseUnavailable')})
}
function showLicense(s){
  const label=$('licenseLabel')
  if(!label)return
  label.textContent=s.valid?(s.mode==='self_hosted'?t('licenseSelfHosted'):[s.plan,s.status].filter(Boolean).join(' · ')):t('licenseUnavailable')
}
function openSettings(){
  preferences()
}
function sidebar(){
  const keep=navQuery
  $('nav').innerHTML=(!state.onboarding.complete?'<button data-open="setup">'+t('setup')+'</button>':'')+
    '<button type="button" id="newChat" title="'+esc(t('newChat'))+'">${glyph("compose")}<span class="t">'+t('newChat')+'</span></button>'+
    '<div class="side-search">${glyph("search")}<input id="navSearch" type="search" value="'+esc(keep)+'" placeholder="'+esc(t('search'))+'" aria-label="'+esc(t('searchChats'))+'"></div>'+
    '<button type="button" id="archivedToggle" aria-pressed="'+showArchived+'">'+t(showArchived?'activeChats':'archived')+'</button>'+
    '<div id="navList"></div>'
  drawNavList()
  $('navSearch').oninput=e=>{navQuery=e.target.value;drawNavList()}
  $('newChat').onclick=newChat
  $('archivedToggle').onclick=()=>{showArchived=!showArchived;sidebar()}
}
$('settings').onclick=()=>openSettings()
$('newChatTop').onclick=newChat
$('chatMenuBtn').onclick=e=>{e.stopPropagation();if(current)openChatMenu($('chatMenuBtn'),current.id)}
document.addEventListener('click',e=>{if(!e.target.closest('#chatMenu,[data-chat-menu],#chatMenuBtn'))closeChatMenu()})
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeChatMenu()})
// A chat belongs to a bot or a group, so a new one starts by choosing who to talk to.
function newChat(){leaveForms(document,chooseChat)}
function chooseChat(){
  select(null)
  pageTitle(t('newChat'))
  const pick=(id,content)=>'<button type="button" data-pick="'+id+'">'+content+'</button>'
  $('log').innerHTML='<div class="empty"><h2>'+t('chooseBot')+'</h2><div class="picks">'+
    (state.onboarding.complete?'':pick('setup',esc(t('setup'))))+state.bots.map(b=>pick(b.id,icon(b)+esc(b.name))).join('')+
    '<button type="button" id="pickNewBot">${glyph("plus")}'+t('newBot')+'</button><button type="button" id="pickNewGroup">${glyph("plus")}'+t('newRoom')+'</button></div></div>'
  $('log').querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=>leaveForms(document,()=>{
    select(b.dataset.pick)
    if(wide.matches&&!$('composer').hidden)$('draft').focus()
  }))
  $('pickNewBot').onclick=()=>inspect()
  $('pickNewGroup').onclick=()=>editRoom()
}
const navButton=id=>Array.from($('nav').querySelectorAll('[data-open]')).find(b=>b.dataset.open===id)
const firstPage='?limit='+pageSize
// A chat starts loading when the pointer rests on it or a finger touches it, so it is often there before the click ends.
const preparing=new Map()
let resting
function prepare(id){
  if(id==='setup'||opened.has(id)||preparing.has(id))return
  const reading=api('threads/'+id+'/messages'+firstPage)
  preparing.set(id,reading)
  reading.then(data=>{if(preparing.get(id)===reading&&!opened.has(id))keep(id,merged(null,data))}).catch(()=>{})
    .finally(()=>{if(preparing.get(id)===reading)preparing.delete(id)})
}
$('nav').addEventListener('pointerover',e=>{
  clearTimeout(resting)
  const id=e.target.closest('[data-open]')?.dataset.open
  if(id)resting=setTimeout(()=>prepare(id),e.pointerType==='touch'?0:80)
})
$('nav').addEventListener('pointerleave',()=>clearTimeout(resting))
function keep(id,chat){
  opened.delete(id)
  opened.set(id,chat)
  if(opened.size>20)opened.delete(opened.keys().next().value)
}
// Unsent text and the place in the conversation stay with the chat they belong to.
function leaveChat(){
  if(!current||current.id==='setup')return
  if($('draft').value.trim()||pending.length)unsent.set(current.id,{draft:$('draft').value,files:pending})
  const place=last&&readingPlace($('log'))
  if(place)places.set(current.id,place)
}
function select(id){
  clearTimeout(timer)
  version++
  leaveChat()
  last=''
  current=[{id:"setup",name:t('setup')},...state.bots,...state.rooms,...spaces].find(x=>x.id===id)
  room=current?.members
  if(current&&id!=='setup')remember(id)
  markNav(navButton(id))
  connection()
  clearErrors()
  $('panel').hidden=true
  $('composer').hidden=!current
  $('toEnd').hidden=true
  returnUnsent(id)
  usageSeen=''
  drawQueue($('queued'))
  sendButtons($('send'),null,false)
  $('log').textContent=''
  $('thinking').hidden=true
  pageTitle(current?.name||t('build'))
  if($('chatMenuBtn'))$('chatMenuBtn').hidden=!current||id==='setup'
  closeChatMenu()
  $('setupChat').hidden=true
  $('reply').value=''
  if(id==='setup'){
    $('composer').hidden=true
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
  $('draft').ariaLabel=$('draft').placeholder=t('direct',{name:current.name})
  openChat(id,++version)
}
// A chat opened before shows its last messages while the current ones load.
function openChat(id,v){
  awaited=null
  startTime('chat opened')
  if(opened.has(id))drawChat(opened.get(id))
  else showOutline($('log'))
  poll(v)
}
function showOutline(log){
  log.innerHTML='<div class="outline" role="status" aria-label="'+t('loadingNow')+'"><i></i><i></i><i></i><i></i></div>'
}
function clearErrors(){
  document.querySelectorAll('#composer .action-error,#setupChat .action-error').forEach(x=>x.remove())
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
  return current.kind==='shared_space'?'spaces/'+current.id+'/messages':'threads/'+current.id+'/messages'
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
const pickKey=()=>'blasto.bots.pick.'+state.user_id+'/'+state.workspace_id
const picked=()=>{try{return JSON.parse(localStorage.getItem(pickKey())||'{}')}catch{return{}}}
// Automatic sends no model or speed, so bot, workspace and Blasto Core defaults apply.
const turn=()=>{
  const {model,speed}=picked()
  return {timezone:deviceZone(),...(model&&model!=='auto'&&{model}),...(speed&&{speed_mode:speed})}
}
let pick={model:'auto',speed:''}
function renderPicker(){
  const speedLabels={standard:t('modeStandard'),fast:t('modeFast'),speed:t('modeSpeed')}
  const saved=picked(),models=(state.models||[]).filter(m=>m.model==='auto'||m.allowed!==false)
  const speeds=['',...(state.speed_modes||['standard','fast','speed'])]
  pick={model:models.some(m=>m.model===saved.model)?saved.model:'auto',speed:speeds.includes(saved.speed)?saved.speed:''}
  const name=pick.model==='auto'?'':models.find(m=>m.model===pick.model)?.name||pick.model
  $('pickName').hidden=!name
  $('pickName').textContent=name
  $('pickOpen').title=t('modelSettings')+': '+(name||t('auto'))+(pick.speed?' · '+speedLabels[pick.speed]:'')
  $('modelList').innerHTML=models.map(m=>'<button type="button" class="model-option" role="radio" data-model="'+esc(m.model)+
    '" aria-checked="'+(m.model===pick.model)+'"><b>'+esc(m.model==='auto'?t('auto'):m.name||m.model)+'</b>'+
    (m.model==='auto'?'<small>'+esc(t('modelAutoHelp'))+'</small>':'')+'</button>').join('')
  $('speedList').innerHTML=speeds.map(x=>'<button type="button" role="radio" data-speed="'+x+'" aria-checked="'+(x===pick.speed)+'">'+
    esc(x?speedLabels[x]:t('inheritSpeed'))+'</button>').join('')
}
function savePick(next){
  try{localStorage.setItem(pickKey(),JSON.stringify({...pick,...next}))}catch{}
  renderPicker()
}
$('modelList').onclick=e=>{const b=e.target.closest('[data-model]');if(b)savePick({model:b.dataset.model})}
$('speedList').onclick=e=>{const b=e.target.closest('[data-speed]');if(b)savePick({speed:b.dataset.speed})}
$('pickOpen').onclick=()=>{renderPicker();$('pickDialog').showModal()}
// Shows only what the page knows: words that arrive, files on the message, a handoff or a long wait.
function working(el,thinking,messages,writing){
  if(!thinking){el.hidden=true;return}
  const tail=messages.findLast(m=>m.sender_type!=='system'),id=String(tail?.id)
  if(el.hidden||el.dataset.tail!==id){
    el.dataset.tail=id
    el.dataset.since=Date.now()
  }
  const text=writing?t('writing'):Date.now()-el.dataset.since>20000?t('stillWorking'):tail?.to?t('askingBot',{name:tail.to}):
    tail?.steered?t('steering'):tail?.sender_type==='user'&&tail.attachments?.length?t('readingFiles'):t('thinking')
  const label=el.querySelector('.step').lastChild
  if(label.textContent!==text)label.textContent=text
  el.hidden=false
}
// While a bot replies, a new message waits in the queue.
function sendButtons(send,other,busy){
  const label=t(busy?'queue':'send')
  const name=(button,text)=>{if(!button.dataset.state)(button.querySelector('.btn-label')||button).textContent=text}
  if(other)other.hidden=true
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
    esc(m.text||m.attachments.map(a=>a.name).join(', '))+'</span>'+
    '<button type="button" class="icon-btn" data-unqueue="'+m.id+'" aria-label="'+t('removeQueued')+'" title="'+t('removeQueued')+'">✕</button></div>').join('')
  const change=async(id,method,body)=>{
    try{await api(path.replace(/messages$/,'queue/')+id+(parent?'?parent_id='+parent:''),method,body)}
    finally{refresh()}
  }
  host.querySelectorAll('[data-unqueue]').forEach(b=>onAction(b,'delete',()=>change(b.dataset.unqueue,'DELETE'),{pendingLabel:'…',successLabel:'✓',toast:false}))
}
// Notes may be stored in either language.
const plainNotes=${embed(languages.flatMap(l => Object.entries(plainNotes).map(([key, plain]) => [catalogs[l][key as Key], plain])))}
const rawError=/^(Blasto Core (failed|error|cancelled|canceled|expired|timeout|timed_out|needs_human|Invalid job)\b|Blasto runtime failed|[{[<]|\w*Error:)|is not valid JSON|^(fetch failed|Failed to fetch|Load failed|NetworkError|Network connection lost)/
// Rewords known technical notes. Any other text stays as sent.
function plainNote(text){
  for(const [note,plain] of plainNotes){
    const [start,end]=note.split(/{{\w+}}/)
    if(end===undefined?text===start:text.startsWith(start)&&text.endsWith(end))return t(plain)
  }
  if(text.startsWith('Vibe sync failed.'))return t('noteVibe')
  if(/aborted due to timeout/.test(text))return t('noteSlow')
  return rawError.test(text)?t('noteFailed'):text
}
function bubble(m,replies=true){
  const stamp=''
  if(m.author)return '<div class="bubble"><span class="badge">'+(m.author.kind==='bot'?t('bot'):t('human'))+'</span> <b>'+esc(m.author.display_name)+'</b>'+messageBody(m.content,m.author.kind==='bot')+attached(m)+stamp+'</div>'
  if(m.sender_type==='system'){
    const text=plainNote(m.text)
    return '<div class="note">'+esc(text)+stamp+(text===m.text?'':tech(m.text))+'</div>'
  }
  const bot=m.sender_type==='bot'&&state.bots.find(b=>m.bot_id?b.id===m.bot_id:b.name===m.sender)
  const c=bot&&bot.icon?.bubble
  const colors=c?' style="'+['light','dark'].map(k=>'--'+k+':'+c[k].background+';--'+k+'-edge:'+c[k].border+';--'+k+'-name:'+c[k].accent).join(';')+'"':''
  const label=m.sender_type==='user'?t('you'):m.to?'<span class="badge">'+esc(m.sender)+'</span> → <span class="badge">'+esc(m.to)+'</span>':esc(m.sender)
  const n=m.reply_count
  // In a group or a handoff the layout alone does not say which bot is speaking.
  const named=m.to||room&&m.sender_type==='bot'
  return '<div class="bubble '+(c?'tint ':'')+(m.to?'handoff':m.sender_type)+'"'+colors+'><div class="who'+(named?' shown':'')+'">'+icon(bot)+'<b>'+label+'</b></div>'+messageBody(m.text,m.sender_type==='bot')+
    (m.interrupted?'<span class="badge">'+t('stopped')+'</span>':'')+attached(m)+stamp+(m.schedule_name?'<small>'+esc(m.schedule_name)+'</small>':'')+''+
    // A message that already has replies keeps its link, so nobody loses a thread.
    (replies&&n?'<button class="reply" data-reply="'+m.id+'">'+n+(n===1?t('oneReply'):t('manyReplies'))+pill(m.id)+'</button>':'')+'</div>'
}
$('log').onclick=e=>{
  const button=e.target.closest('[data-reply]')
  if(button)openThread(button.dataset.reply)
}
function openThread(id){leaveForms($('panel'),()=>showThread(id))}
function showThread(id){
  const panel=$('panel'),path=thread()
  panel.innerHTML='<div class="stack"><div class="row"><h2>'+t('thread')+'</h2><button class="icon-btn" aria-label="'+t('close')+'">✕</button></div><div></div>'+
    '<div class="thinking" hidden><div class="step"><span class="spin" aria-hidden="true"></span><span></span></div></div><form><div class="queued" role="list" aria-label="'+t('queued')+'" hidden></div><textarea rows="2" required placeholder="'+t('replyThread')+'" aria-label="'+t('replyThread')+'"></textarea>'+
    '<div class="row"><button class="primary">'+t('respondThread')+'</button></div></form></div>'
  panel.hidden=false
  const root=panel.firstChild
  const [,log,busy,form]=root.children
  showOutline(log)
  const text=form.querySelector('textarea'),waiting=form.firstChild
  const send=form.lastChild.querySelector('button')
  const other=null
  const open=()=>panel.firstChild===root&&!panel.hidden
  let wait,seen,busyReading,readAgain,sending,saved,held
  root.querySelector('button').onclick=()=>panel.hidden=true
  async function refresh(){
    clearTimeout(wait)
    if(!open()||sending||document.hidden&&seen)return
    if(busyReading){readAgain=true;held?.abort();return}
    busyReading=true
    readAgain=false
    held=holds(saved,!busy.hidden)
    const before=saved?.cursor,started=Date.now()
    let next
    try{
      const part=before?'&after='+encodeURIComponent(before)+(held?'&wait='+paces.wait:''):''
      const [data,early]=await Promise.all([api(path+'?parent_id='+id+part,'GET',undefined,held?.signal),held?null:readUnread()])
      if(!open()||sending||readAgain)return
      if(data.reset){
        // Replies are always shown in full.
        saved=null
        seen=''
        readAgain=true
        return
      }
      saved=merged(saved,data)
      const {parent,thinking,queued,writing}=data,{messages}=saved
      next=nextRead(data,held,before,started)
      connection()
      working(busy,thinking,[parent,...messages],writing)
      drawQueue(waiting,queued,path,id,refresh)
      sendButtons(send,other,thinking)
      const key=(messages.at(-1)?.id||'empty')+':'+(writing?.text||'')
      if(key!==seen){
        seen=key
        drawMessages(log,[parent,...messages,...live(writing)],m=>bubble(m,false))
        questionForms(log,messages,async answer=>{
          await api(path,'POST',{answer,parent_id:id,...turn(),send_mode:'queue'})
          await refresh()
        },1)
        form.scrollIntoView({block:'nearest'})
      }
      const unread=early||await lateUnread(data)
      if(unread&&open())viewed(unread,id)
    }catch(error){
      if(open()&&!readAgain)connection(error)
    }finally{
      busyReading=false
      clearTimeout(wait)
      if(open())wait=setTimeout(refresh,readAgain?0:next??pace(!busy.hidden))
    }
  }
  wakePanel=refresh
  text.onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){
      e.preventDefault()
      if(!send.disabled)form.requestSubmit()
    }
  }
  form.onsubmit=e=>{
    e.preventDefault()
    if(!text.value.trim()||send.disabled)return
    const button=send
    run(button,'send',async()=>{
      const value=text.value.trim()
      if(!value)return CANCELLED
      const sent=showSent(log,busy.hidden?null:waiting,value)
      text.value=''
      sending=true
      try{
        await api(path,'POST',{text:value,parent_id:id,...turn(),send_mode:'queue'})
        sent.done()
        seen=''
      }catch(error){
        sent.undo()
        text.value=joined(value,text.value)
        throw error
      }finally{
        sending=false
        refresh()
      }
    },{toast:false,once:true})
  }
  refresh()
}
// While a bot replies, the server holds a read until there is news. Leaving or asking again ends it early.
let holding,unreadAt=0
const holds=(saved,busy)=>saved?.cursor&&busy&&!document.hidden?new AbortController():null
// When to read next while a bot replies. A server that had no room to wait is asked again at the usual pace.
const nextRead=({cursor,thinking},held,before,started)=>cursor&&thinking&&!document.hidden?
  held&&cursor===before?Math.max(0,paces.active-(Date.now()-started)):0:undefined
const live=writing=>writing?[{id:'writing',sender_type:'bot',...writing}]:[]
function readUnread(){
  unreadAt=Date.now()
  return api('state/unread')
}
// A read that waited brings no counts. They are read when a message came, when the reply ended and now and then.
const lateUnread=({messages,thinking})=>messages.length||!thinking||Date.now()-unreadAt>=paces.idle?readUnread():null
// One read at a time. A read asked for meanwhile starts right after the running one, whose answer may be too old.
async function poll(v){
  clearTimeout(timer)
  if(v!==version)return
  wake=()=>poll(v)
  if(reading===v){again=true;holding?.abort();return}
  holding?.abort()
  reading=v
  again=false
  const id=current.id,shared=current.kind==='shared_space',cursor=opened.get(id)?.cursor,started=Date.now()
  const held=holding=shared?null:holds(opened.get(id),!$('thinking').hidden)
  const part=shared?'':cursor?'?after='+encodeURIComponent(cursor)+(held?'&wait='+paces.wait:''):firstPage
  let next
  try{
    const [data,early]=await Promise.all([document.hidden&&last?null:!cursor&&preparing.get(id)||api(thread()+part,'GET',undefined,held?.signal),
      held?null:readUnread()])
    if(v!==version||again)return
    connection()
    if(!data)return badges(early)
    const {thinking,queued,writing}=data,chat=merged(opened.get(id),data)
    chat.writing=writing
    next=nextRead(data,held,cursor,started)
    working($('thinking'),thinking,chat.messages,writing)
    $('send').disabled=current.kind==='shared_space'&&!current.can_post
    sendButtons($('send'),null,!!thinking)
    drawQueue($('queued'),queued,thread(),'',()=>{if(current?.id===id)poll(version)})
    keep(id,chat)
    // The same messages can come back with other words, such as notices after a language change.
    if(data.reset)last=''
    drawChat(chat)
    const unread=early||await lateUnread(data)
    if(!unread||v!==version)return
    if(shared)badges(unread)
    else viewed(unread)
  }catch(error){
    if(v!==version||again)return
    // Someone who lost access must not keep reading a saved copy.
    if(error.status===403||error.status===404){
      opened.delete(id)
      last=''
      $('log').textContent=''
    }
    connection(error)
  }finally{
    if(reading===v)reading=0
    if(v===version){
      clearTimeout(timer)
      timer=setTimeout(()=>poll(v),again?0:next??pace(!$('thinking').hidden))
    }
  }
}
// Adds what changed to the messages the page has. A changed message that is not loaded is older than all of them.
// It is kept aside, because an older page that is already on its way can still hold the version before the change.
function merged(saved,data){
  if(!saved?.cursor||!data.cursor||data.reset)return {messages:data.messages,cursor:data.cursor,more:data.has_more}
  const messages=[...saved.messages],newest=messages.at(-1),skipped=new Map(saved.skipped)
  for(const m of data.messages){
    const i=messages.findIndex(x=>x.id===m.id)
    if(i>=0)messages[i]=m
    else if(!newest||m.created_at>=newest.created_at)messages.push(m)
    else skipped.set(m.id,m)
  }
  return {...saved,messages,skipped,cursor:data.cursor}
}
const chatKey=messages=>messages[0]?.id+':'+messages.at(-1)?.id+':'+messages.reduce((n,m)=>n+(m.reply_count||0),0)
// Reads the page before the first message when the reader comes near it. What is on the screen stays where it is.
let readingOlder=false
async function loadOlder(){
  const log=$('log'),id=current?.id,first=opened.get(id)?.messages[0]?.id
  if(readingOlder||!opened.get(id)?.more||log.scrollTop>600)return
  readingOlder=true
  log.dataset.older=t('loadingNow')
  try{
    const page=await api(thread()+'?limit='+pageSize+'&before='+encodeURIComponent(first))
    setTimeout(loadOlder)
    const saved=opened.get(id)
    if(saved?.messages[0]?.id!==first)return
    const older=page.messages.map(m=>saved.skipped?.get(m.id)||m)
    for(const m of older)saved.skipped?.delete(m.id)
    saved.messages=[...older,...saved.messages]
    saved.more=page.has_more
    // A message on its way is not in the saved chat yet, so it stays until the send is done.
    if(current?.id===id&&last)drawChat(saved,log.querySelector(':scope>[aria-busy=true]'))
  }catch(error){
    if(current?.id===id)connection(error)
  }finally{
    readingOlder=false
    delete log.dataset.older
  }
}
const awayFromEnd=log=>log.scrollHeight-log.scrollTop-log.clientHeight>80
$('log').addEventListener('scroll',()=>{
  $('toEnd').hidden=!last||!awayFromEnd($('log'))
  loadOlder()
},{passive:true})
$('toEnd').onclick=()=>{$('log').scrollTop=$('log').scrollHeight}
// The first message on the screen and its distance from the top. Nothing when the reader is at the end.
function readingPlace(log){
  if(!awayFromEnd(log))return
  const top=log.getBoundingClientRect().top
  for(const [id,{node}] of log.drawn||[]){
    const box=node.getBoundingClientRect()
    if(node.parentNode===log&&box.bottom>top)return {id,offset:box.top-top}
  }
}
function drawChat({messages,writing},sending){
  const key=chatKey(messages)+':'+(writing?.text||''),log=$('log')
  if(last===key)return
  last=key
  const id=current.id,place=places.get(id)||readingPlace(log)
  places.delete(id)
  if(messages.length)drawMessages(log,[...messages,...live(writing)],bubble,sending)
  else log.innerHTML='<div class="empty"><h2>'+t('greeting')+'</h2></div>'
  questionForms(log,messages,async answer=>{
    if($('send').disabled)throw Error(t('threadBusy'))
    await api(thread(),'POST',{answer,...turn(),send_mode:'queue'})
    if(current?.id===id){markConversationActive(id);poll(version)}
  })
  // New messages come into view only when the reader is at the end. Otherwise what is on the screen stays there.
  // The finished message takes the place of the words that were still arriving.
  const node=place&&(log.drawn?.get(place.id)||place.id==='writing'&&log.drawn?.get(messages.at(-1)?.id))?.node
  if(node?.parentNode===log)log.scrollTop+=node.getBoundingClientRect().top-log.getBoundingClientRect().top-place.offset
  else log.scrollTop=log.scrollHeight
  $('toEnd').hidden=!awayFromEnd(log)
  endTime('chat opened')
  const newest=messages.at(-1)
  if(awaited?.id===id&&(writing||newest?.sender_type==='bot'&&newest.id!==awaited.newest)){
    awaited=null
    endTime('first word')
  }
  loadOlder()
}
// Only new and changed messages are drawn. The others keep their selection, open details and answers being written.
function drawMessages(log,messages,draw,sending){
  const before=log.drawn,drawn=log.drawn=new Map()
  for(const m of messages){
    let entry=before?.get(m.id)
    if(entry?.m!==m||entry.node.parentNode!==log){
      const html=draw(m)
      if(entry?.html!==html||entry.node.parentNode!==log){
        const box=document.createElement('template')
        box.innerHTML=html
        entry={html,node:box.content.firstChild}
      }
      entry.m=m
    }
    drawn.set(m.id,entry)
  }
  const nodes=new Set(Array.from(drawn.values(),entry=>entry.node))
  for(const node of [...log.children])if(!nodes.has(node)&&node!==sending)node.remove()
  let next=log.firstChild
  for(const node of nodes)if(node===next)next=next.nextSibling
  else log.insertBefore(node,next)
}
// Shows a message at once, in the queue while a bot replies. done keeps it until the next read and undo removes it.
function showSent(log,queue,text,files=[],shared=false){
  const names=files.map(({file})=>file.name),host=queue||log
  const box=document.createElement('div')
  box.innerHTML=queue?'<div class="row" role="listitem"><span class="badge">'+t(queue.children.length?'queued':'nextUp')+'</span><span class="t">'+esc(text||names.join(', '))+'</span></div>':
    bubble(shared?{author:{kind:'human',display_name:t('you')},content:text}:{sender_type:'user',text})
  const item=box.firstChild,empty=log.querySelector('.empty')
  item.setAttribute('aria-busy','true')
  if(queue)delete queue.dataset.key
  else{
    if(names.length)item.insertAdjacentHTML('beforeend','<div class="files">'+names.map(name=>'<span class="badge">'+esc(name)+'</span>').join('')+'</div>')
    if(empty)empty.hidden=true
  }
  host.hidden=false
  host.append(item)
  log.scrollTop=log.scrollHeight
  return {
    done(){item.removeAttribute('aria-busy')},
    undo(){
      item.remove()
      if(queue)queue.hidden=!queue.children.length
      else if(empty)empty.hidden=false
    },
  }
}
const joined=(...texts)=>texts.filter(text=>text.trim()).join('\n')
// Text typed since then stays below the message that comes back.
function giveBack(id,draft,files){
  if(current?.id===id){
    $('draft').value=joined(draft,$('draft').value)
    pending=[...files,...pending]
    return drawFiles()
  }
  const later=unsent.get(id)
  unsent.set(id,{draft:joined(draft,later?.draft||''),files:[...files,...later?.files||[]]})
}
function returnUnsent(id){
  const message=unsent.get(id)
  unsent.delete(id)
  $('draft').value=message?.draft||''
  pending=message?.files||[]
  drawFiles()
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
function sendDraft(button){
  if((!$('draft').value.trim()&&!pending.length)||$('send').disabled)return
  const send_mode='queue'
  run(button,'send',async()=>{
    const draft=$('draft').value,text=draft.trim(),files=pending
    if(!text&&!files.length)return CANCELLED
    const id=current.id
    version++
    clearTimeout(timer)
    const path=thread(),shared=current.kind==='shared_space'
    const body=shared?{content:text}:{text,...turn(),send_mode}
    if(!shared&&$('thinking').hidden){
      awaited={id,newest:opened.get(id)?.messages.at(-1)?.id}
      startTime('first word')
    }
    const sent=showSent($('log'),$('thinking').hidden?null:$('queued'),text,files,shared)
    $('draft').value=''
    clearFiles()
    try{
      Object.assign(body,await uploadFiles(files,shared?{space_id:id}:{thread_id:id}))
      await api(path,'POST',body)
      sent.done()
      if(!shared)markConversationActive(id)
      if(current?.id===id)last=''
    }catch(error){
      if(awaited?.id===id)awaited=null
      sent.undo()
      giveBack(id,draft,files)
      throw error
    }finally{if(current?.id===id)poll(version)}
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
  form.querySelector('button').onclick=()=>leaveForms(el,close)
  if(remove)onAction(form.querySelector('.actions .btn-danger'),'delete',async()=>{
    await remove()
    close()
  },{ask:()=>askDelete(t('confirmDelete'))})
  track(form)
  onSubmit(form,verb,async()=>{
    const data=new FormData(form)
    const result=await submit(Object.fromEntries(data),data)
    if(result!==CANCELLED)close()
    return result
  },opts)
  if(panel){el.hidden=false}
  else if(!el.open)el.showModal()
}
function inspect(bot){leaveForms($('panel'),()=>editBot(bot))}
function editBot(bot={}){
  editor(t(bot.id?'editBot':'newBot'),input(t('name'),'name',bot.name,'text','required')+input(t('role'),'role',bot.role)+
    area(t('instructions'),'system_instructions',bot.system_instructions),async d=>{
      const saved=await api(bot.id?'bots/'+bot.id:'bots',bot.id?'PUT':'POST',{name:d.name,role:d.role,system_instructions:d.system_instructions})
      await load(bot.id?current?.id:saved.id)
    },null,true,bot.id?'save':'create')
  if(!bot.id)return
  const box=document.createElement('section')
  box.id='botSchedules'
  box.innerHTML='<div class="row"><h3>'+t('schedules')+'</h3><button type="button">'+t('scheduleAdd')+'</button></div><div></div>'
  $('panel').append(box)
  const list=box.lastChild,refresh=()=>drawSchedules(list,bot)
  box.querySelector('button').onclick=()=>editSchedule(bot,undefined,refresh)
  refresh()
}
const scheduleActions={edit:'change',pause:'pause',resume:'resume',run:'runNow',history:'history'}
/** The schedules of one bot, each with everything a person can do to it. */
async function drawSchedules(list,bot){
  const path='bots/'+bot.id+'/schedules'
  if(!list.firstChild)showLoading(list)
  try{
    const {schedules}=await api(path)
    if(!list.isConnected)return
    list.innerHTML=schedules.map(s=>'<article><b>'+esc(s.name)+'</b><small>'+[esc(s.trigger_label),
      s.ended_at?t('scheduleOver',{time:formatDateTime(s.ended_at)}):s.status==='paused'?t('paused'):s.next_run_at&&t('scheduleNext',{time:formatDateTime(s.next_run_at)}),
      !s.ended_at&&s.ends_at&&t('scheduleEnds',{time:formatDateTime(s.ends_at)}),
      !s.ended_at&&s.max_runs&&t('scheduleCount',{count:s.run_count||0,total:s.max_runs}),
      s.last_run?.status==='failed'&&t('scheduleRunError')].filter(Boolean).join('<br>')+'</small><div class="row action-group">'+
      ['edit',!s.ended_at&&(s.status==='paused'?'resume':'pause'),'run','history'].filter(Boolean)
        .map(action=>'<button type="button" data-do="'+action+'">'+t(scheduleActions[action])+'</button>').join('')+'</div></article>').join('')||
      '<small>'+t('scheduleNone')+'</small>'
    const refresh=()=>drawSchedules(list,bot)
    schedules.forEach((s,i)=>list.children[i].querySelectorAll('[data-do]').forEach(button=>{
      const action=button.dataset.do,at=path+'/'+s.id
      if(action==='edit')button.onclick=()=>editSchedule(bot,s,refresh)
      else if(action==='history')button.onclick=()=>openPanel(t('history')+' · '+s.name,()=>api(at+'/runs'),drawRuns)
      else onAction(button,action==='run'?'start':action,async()=>{await api(at+'/'+action,'POST');await refresh()},{once:true})
    }))
  }catch(error){
    if(!list.isConnected)return
    list.textContent=''
    showFailed(list,error,()=>drawSchedules(list,bot))
  }
}
function drawRuns({runs}){
  $('panelLoading').innerHTML=runs.map(r=>'<p>'+formatDateTime(r.started_at)+' · '+t(r.status==='failed'?'scheduleRunError':'started')+
    (r.triggered_by==='manual'?' · '+t('scheduleManual'):'')+(r.error?'<br><small>'+esc(r.error)+'</small>':'')+'</p>').join('')||'<p>'+t('scheduleNoRuns')+'</p>'
}
/** The day as a date field writes it, in this device's zone. */
const localDay=value=>{const d=new Date(value);return [d.getFullYear(),d.getMonth()+1,d.getDate()].map(n=>String(n).padStart(2,'0')).join('-')}
function editSchedule(bot,s,done){
  const now=s?.trigger||{kind:'interval',every_minutes:30},every=now.every_minutes||now.every_seconds/60||30,hours=every%60===0
  const zone=s&&now.kind!=='interval'?now.timezone||'UTC':deviceZone(),days=now.weekdays||[now.weekday??1]
  const name=new Intl.DateTimeFormat(locales[document.documentElement.lang],{weekday:'long',timeZone:'UTC'})
  const pick=(label,key,options,value)=>'<label>'+label+'<select name="'+key+'">'+options.map(([id,text])=>
    '<option value="'+id+'"'+(id===value?' selected':'')+'>'+text+'</option>').join('')+'</select></label>'
  const when=(kinds,body)=>'<div class="stack" data-when="'+kinds+'">'+body+'</div>'
  const path='bots/'+bot.id+'/schedules'+(s?'/'+s.id:''),stop=s?.ends_at?'date':s?.max_runs?'runs':'never'
  editor(t(s?'scheduleEdit':'scheduleAdd'),area(t('scheduleTask'),'prompt',s?.task?.prompt,3)+input(t('scheduleName'),'name',s?.name)+
    pick(t('scheduleRepeat'),'kind',[['interval',t('repeatInterval')],['daily',t('repeatDaily')],['weekly',t('repeatWeekly')],['monthly',t('repeatMonthly')]],now.kind)+
    when('interval','<div class="row">'+input(t('repeatEvery'),'every',hours?every/60:every,'number','required min="1"')+
      pick(t('repeatUnit'),'unit',[['1',t('minutes')],['60',t('hours')]],hours?'60':'1')+'</div><small>'+t('scheduleTooOften')+'</small>')+
    when('weekly','<fieldset><legend>'+t('repeatDays')+'</legend>'+[1,2,3,4,5,6,0].map(day=>'<label><input type="checkbox" name="weekdays" value="'+day+'"'+
      (days.includes(day)?' checked':'')+'> '+name.format(Date.UTC(2000,0,2+day))+'</label>').join('')+'</fieldset>')+
    when('monthly',input(t('repeatDay'),'day',now.day||1,'number','required min="1" max="31"')+'<small>'+t('repeatShort')+'</small>')+
    when('daily weekly monthly',input(t('repeatTime',{zone:esc(zone)}),'time',now.time||'09:00','time','required'))+
    pick(t('scheduleStop'),'end',[['never',t('endNever')],['date',t('endDate')],['runs',t('endRuns')]],stop)+
    when('date',input(t('endLast'),'last',s?.ends_at?localDay(s.ends_at):'','date','required'))+
    when('runs',input(t('endCount'),'runs',s?.max_runs||10,'number','required min="1" max="100000"')+
      (s?.run_count?'<small>'+t('scheduleCount',{count:s.run_count,total:s.max_runs||'∞'})+'</small>':'')),
  async(d,data)=>{
    const changes={prompt:d.prompt,name:d.name}
    const next=timing(data)
    // Unchanged timing stays out, because sending it would restart the wait for the next run.
    if(!s||next.trigger!==start.trigger)changes.trigger=JSON.parse(next.trigger)
    if(!s||next.end!==start.end)Object.assign(changes,JSON.parse(next.end))
    if(s&&d.prompt===s.task?.prompt)delete changes.prompt
    if(!d.name)delete changes.name
    if(!s)changes.conversation_id=bot.id
    await api(path,s?'PATCH':'POST',changes)
    await done()
  },s&&(async()=>{await api(path,'DELETE');await done()}),false,s?'save':'create',{once:!s})
  const form=$('modal').querySelector('form')
  form.elements.prompt.required=true
  const timing=data=>{
    const kind=data.get('kind'),end=data.get('end')
    const trigger=kind==='interval'?{kind,every_minutes:data.get('every')*data.get('unit')}:
      {kind,time:data.get('time'),timezone:zone,...(kind==='weekly'&&{weekdays:data.getAll('weekdays').map(Number)}),...(kind==='monthly'&&{day:+data.get('day')})}
    const ends_at=end==='date'&&data.get('last')?new Date(data.get('last')+'T23:59:59').toISOString():null
    // Only an end that is set or cleared goes to Core, so an older Core keeps working. A second limit stays until another end is picked.
    return {trigger:JSON.stringify(trigger),end:JSON.stringify({...(ends_at||end!==stop&&s?.ends_at?{ends_at}:{}),
      ...(end==='runs'?{max_runs:+data.get('runs')}:end!==stop&&s?.max_runs?{max_runs:null}:{})})}
  }
  const show=()=>form.querySelectorAll('[data-when]').forEach(part=>{
    part.hidden=![form.elements.kind.value,form.elements.end.value].some(x=>part.dataset.when.split(' ').includes(x))
    part.querySelectorAll('input,select').forEach(field=>{field.disabled=part.hidden})
  })
  form.elements.kind.onchange=form.elements.end.onchange=show
  show()
  const start=timing(new FormData(form))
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

const deviceZone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'
function questionForms(log,messages,submit,offset=0){
  const answered=messages.findLastIndex(m=>m.sender_type==='user')
  for(let i=0;i<messages.length;i++){
    const q=messages[i].human_question
    if(!q)continue
    const shown=log.children[i+offset].querySelector('form')
    if(i<answered)shown?.remove()
    if(shown||i<answered)continue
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
function workspace(title,body){
  const modal=$('modal')
  modal.classList.add('wide')
  modal.onclose=()=>modal.classList.remove('wide')
  modal.innerHTML='<div class="stack"><div class="row"><h2>'+esc(title)+'</h2><button id="dismiss" class="icon-btn" aria-label="'+t('close')+'">✕</button></div>'+body+'</div>'
  $('dismiss').onclick=()=>closeDialog(modal)
  if(!modal.open)modal.showModal()
}
$('language').onchange=e=>switchLanguage(e.target)
const switchLanguage=select=>leaveForms(document,()=>changeLanguage(select),()=>{select.value=document.documentElement.lang})
async function changeLanguage(select){
  const preferred_language=select.value
  select.disabled=true
  try{
    await loadWords(preferred_language)
    await api('settings','PUT',{preferred_language})
    document.cookie='bots_language='+preferred_language+'; Path=/; SameSite=Lax; Max-Age=31536000; Secure'
    await load()
    notify(t('saved'))
  }catch(error){
    select.value=document.documentElement.lang
    throw error
  }finally{select.disabled=false}
}
${switcherScript()}
${helpScript}
${aiKeysScript}
const guardrails={
  discover(){},
  preview(){return Promise.resolve(true)},
  async confirmAction(a){
    return new Promise(resolve=>{
      workspace(t('trust_pending'),'<p>'+esc(a.preview?.summary||a.action||t('trust_approval_required'))+'</p>'+
        '<div class="row"><button type="button" id="trustDeny">'+t('trust_deny')+'</button><button type="button" class="primary" id="trustApprove">'+t('trust_approveRun')+'</button></div>')
      // The question closes at once. If the answer does not arrive, the action that asked says why.
      const answer=verb=>{
        resolve(api('trust/approvals/'+encodeURIComponent(a.id)+'/'+verb,'POST',{surface:'web'}).then(({approval})=>approval?.status==='approved'))
        $('modal').close()
      }
      $('trustDeny').onclick=()=>answer('deny')
      $('trustApprove').onclick=()=>answer('approve')
      $('modal').onclose=()=>resolve(false)
    })
  }
}
function openSpace(id){leaveForms(document,()=>showSpace(id))}
function showSpace(id){
  clearTimeout(timer)
  const v=++version
  leaveChat()
  current=spaces.find(x=>x.id===id)||spaces[0]
  if(current)current.kind='shared_space'
  room=null
  last=''
  $('toEnd').hidden=true
  $('composer').hidden=!current
  pageTitle(current?.name||t('sharedChats'))
  $('log').textContent=current?.description||''
  if(!current)return
  $('composer').hidden=!current.can_post
  $('draft').placeholder=t('direct',{name:current.name})
  returnUnsent(id)
  $('send').disabled=true
  openChat(current.id,v)
}
function shareChat(id){
  const chat=[...state.bots,...state.rooms].find(x=>x.id===id)||current
  editor(t('shareChat'),input(t('sharePerson'),'user_id','','text','required'),async d=>{
    const {space}=await api('spaces','POST',{name:chat.name,description:'',scope:'workspace'})
    if(chat.members){
      for(const bot_id of chat.members)await api('spaces/'+space.id+'/participants','POST',{kind:'bot',bot_id,role:'collaborator'})
    }else if(chat.id&&chat.id!=='setup'){
      await api('spaces/'+space.id+'/participants','POST',{kind:'bot',bot_id:chat.id,role:'collaborator'})
    }
    await api('spaces/'+space.id+'/participants','POST',{kind:'human',user_id:d.user_id,role:'collaborator'})
    await load()
    openSpace(space.id)
  })
}
load().then(()=>{
  performance.measure('blasto first screen')
  helpCenter.shortcut()
})
`

let files: Record<string, [string, string, string]> | undefined
/** The files of the chat page by path, each with its type and content hash. They are the same for everyone. */
export function pageFiles() {
  return files ??= Object.fromEntries([
    ["/bots.css", pageStyle, "text/css; charset=utf-8"],
    ["/bots.js", pageScript(), "text/javascript; charset=utf-8"],
    ...languages.map(l => [`/bots.${l}.js`, `catalogs.${l}=${embed(catalogs[l])}`, "text/javascript; charset=utf-8"]),
  ].map(([path, text, type]) => [path, [text, type, hash(text).toString(36) + "-" + text.length.toString(36)]]))
}
const fileUrl = (path: string) => path + "?v=" + pageFiles()[path][2]

const escapeAttr = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")
const escapeHtml = (value: string) => escapeAttr(value).replaceAll(">", "&gt;")
const turnstileWidget = (siteKey: string, action: string) =>
  siteKey ? `<div class="cf-turnstile" data-sitekey="${escapeAttr(siteKey)}" data-action="${action}" style="max-width:100%;overflow-x:auto"></div>` : ""
const authErrorCss = `.auth-error{display:flex;align-items:flex-start;gap:12px;text-align:left;background:#9b1c1c;color:#fff;border:3px solid #5c1010;border-radius:12px;padding:16px 18px;margin:0;font-size:1.15rem;font-weight:700;line-height:1.35;box-shadow:0 0 0 3px #fecaca}
.auth-error[hidden]{display:none}
.auth-error:focus{outline:3px solid #fff;outline-offset:3px}
.auth-error-icon{flex:0 0 auto;width:1.7rem;height:1.7rem;border-radius:50%;background:#fff;color:#9b1c1c;display:flex;align-items:center;justify-content:center;font-size:1.25rem;font-weight:800;line-height:1}
.auth-error-text{flex:1;font-weight:700}
/* The empty notice stays in the page so screen readers announce it, without leaving a gap. */
#notice{font-weight:600}
#notice:empty{margin-top:-16px}`
// Shared look of the pages people see before the app opens.
const authHead = `${pageHead}
<style>
${baseStyle}
body{display:flex;flex-direction:column;min-height:100vh;min-height:100dvh;margin:0;font-size:16px}
.blasto-topbar #language{border-color:transparent;background:none;color:var(--muted)}
.blasto-signin-card>h1{font:500 30px/1.2 var(--serif);letter-spacing:-.01em}
.blasto-signin-card form{display:grid;gap:16px}
.blasto-signin-card label{display:block;color:var(--muted);font-size:14px}
.blasto-signin-card input{display:block;width:100%;margin-top:6px;border-radius:12px;font-size:16px}
.blasto-signin-card :is(form>button,.primary){width:100%;min-height:44px}
.blasto-signin-card details[open]{padding-bottom:16px}
.blasto-signin-card details>a{display:inline-flex;align-items:center;min-height:44px}
summary{min-height:44px;align-content:center;color:var(--muted);font-size:14px;cursor:pointer}
${topBarStyle}
${authErrorCss}
</style></head>
${pageBody}`
const authBar = (lang: Language, title: Key, urls: Record<string, string>, hostname: string) => topBar(lang, urls, hostname, {
  title: `<div class="blasto-topbar-title">${translator(lang)(title)}</div>`,
  actions: `${switcher(lang)}<div data-blasto-theme-control></div>`,
}) + authSheet(translator(lang))
const authScript = (lang: Language) => `${switcherScript(lang)}
BlastoUI.initTheme()
BlastoUI.initNavSheet()
matchMedia('(min-width: 1024px)').addEventListener('change',BlastoUI.closeNavSheet)`
// The shared sign-in card. The top bar already shows the logo and the app name.
const authCard = (title: string, content: string) => `<main class="blasto-signin"><section class="blasto-signin-card">
<h1>${title}</h1>
${content}
</section></main>`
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
${authBar(lang, setup ? "createOwner" : "login", urls, hostname)}
${authCard(setup ? t("createOwner") : t("login"), `${authErrorBanner(error)}
<form id="login" method="post">
${setup?'<label>'+t('inviteCode')+'<input name="invite_code" required></label>':''}
<label>${t("username")}<input name="username" autocomplete="username" required></label>
${setup?'<label>'+t('recovery')+'<input type="email" name="email" autocomplete="email"></label>':''}
<label>${t("password")}${setup?t('minimum'):''}<input name="password" type="password" minlength="8" autocomplete="${setup?'new':'current'}-password" required></label>
${widget(setup ? "setup" : "login")}
<button>${setup?t('create'):t('login')}</button>
</form>
${github?`<div class="blasto-signin-links"><a href="/auth/github/login">${t("github")}</a></div>`:''}
${setup?`<details><summary>${t("waitlistPrompt")}</summary>
<form method="post" data-action="waitlist">
<label>${t("name")}<input name="name" autocomplete="name" required></label>
<label>${t("waitlistEmail")}<input name="email" type="email" autocomplete="email" required></label>
<input type="hidden" name="language" value="${lang}">
${widget("waitlist")}
<button>${t("joinWaitlist")}</button>
</form><a href="https://blasto.dev/#waitlist">blasto.dev/#waitlist</a></details>`: `<div><details><summary>${t("forgot")}</summary>
<form method="post" data-action="forgot-password"><label>${t("verifiedEmail")}<input type="email" name="email" required></label>${widget("forgot-password")}<button>${t("requestCode")}</button></form></details>
<details><summary>${t("reset")}</summary>
<form method="post" data-action="reset-password"><label>${t("resetCode")}<input name="token" required></label>
<label>${t("passwordNew")}<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>${widget("reset-password")}<button>${t("reset")}</button></form></details>
<details><summary>${t("verifyEmail")}</summary>
<form method="post" data-action="verify-email/confirm"><label>${t("signupCode")}<input name="token" required></label>${widget("verify-email")}<button>${t("verifyEmail")}</button></form></details></div>`}
<p id="notice" role="status"></p>`)}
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
  return `<!doctype html><html lang="${lang}" dir="ltr">
${authHead}
${authBar(lang, "login", urls, hostname)}
${authCard(t("login"), `${authErrorBanner(message)}
<a class="button primary" id="signIn" href="/api/auth/sso/login">${t("ssoSignIn")}</a>
${leave && `<div class="blasto-signin-links"><a href="${leave}">${t("ssoSwitch")}</a></div>`}`)}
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
  return `<!doctype html><html lang="${lang}" dir="ltr">
${authHead}
${authBar(lang, "billingLocked", urls, hostname)}
${authCard(t("billingLocked"), `<p>${t("billingHelp")}</p>
<a class="button primary" href="${escapeAttr(renewUrl)}">${t("billingRenew")}</a>`)}
${kitScript}
<script>
${authScript(lang)}
</script></body></html>`
}
