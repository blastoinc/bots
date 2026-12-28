import test from "node:test"
import assert from "node:assert/strict"
import { register } from "node:module"
register("../scripts/loader.mjs", import.meta.url)
const { markdownScript, markdownStyle } = await import("../src/markdown.ts")
const { html } = await import("./web/page.mjs")

const render = new Function(markdownScript + "\nreturn renderMarkdown")()
/** The rendered HTML without the wrapper every reply shares. */
const md = text => render(text).replace(/^<div class="blasto-md">([\s\S]*)<\/div>$/, "$1")
const cases = (name, rows) => test(name, () => {
  for (const [source, expected] of rows) assert.equal(md(source), expected, JSON.stringify(source))
})
const web = (url, label = url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`

cases("headings one to six", [
  ...[1, 2, 3, 4, 5, 6].map(n => ["#".repeat(n) + " Title", `<h${n}>Title</h${n}>`]),
  ["## Closed ##", "<h2>Closed</h2>"], ["# C#", "<h1>C#</h1>"], ["## **Bold** `x`", "<h2><strong>Bold</strong> <code>x</code></h2>"],
  ["####### Seven", "<p>####### Seven</p>"], ["#hashtag", "<p>#hashtag</p>"], ["Intro\n## Next\nText", "<p>Intro</p><h2>Next</h2><p>Text</p>"],
])

cases("bold, italic and strikethrough", [
  ["**a** __b__", "<p><strong>a</strong> <strong>b</strong></p>"], ["*a* _b_", "<p><em>a</em> <em>b</em></p>"],
  ["***both***", "<p><em><strong>both</strong></em></p>"], ["**a *b* c**", "<p><strong>a <em>b</em> c</strong></p>"],
  ["*a **b** c*", "<p><em>a <strong>b</strong> c</em></p>"], ["~~old~~ new", "<p><del>old</del> new</p>"],
  ["**Total:** 5", "<p><strong>Total:</strong> 5</p>"], ["**Done!**🎉", "<p><strong>Done!</strong>🎉</p>"],
  ["snake_case_name and 2 * 3 * 4", "<p>snake_case_name and 2 * 3 * 4</p>"], ["about ~5 or ~6", "<p>about ~5 or ~6</p>"],
  ["\\*not\\* \\_this\\_", "<p>*not* _this_</p>"], ["**año** y *niño*", "<p><strong>año</strong> y <em>niño</em></p>"],
])

cases("inline and fenced code keep their text", [
  ["Run `npm test`", "<p>Run <code>npm test</code></p>"], ["``a ` b``", "<p><code>a ` b</code></p>"], ["`` ` ``", "<p><code>`</code></p>"],
  ["`**x** <b>`", "<p><code>**x** &lt;b&gt;</code></p>"],
  ["```js\nconst a = 1 < 2\n\n  **b**\n```\nAfter", '<pre><code class="language-js">const a = 1 &lt; 2\n\n  **b**</code></pre><p>After</p>'],
  ["~~~\n```\n~~~", "<pre><code>```</code></pre>"], ["````\n```\n````", "<pre><code>```</code></pre>"],
  ['```"onload=x\ny\n```', "<pre><code>y</code></pre>"], ["Tree:\n\n    a\n      b", "<p>Tree:</p><pre><code>a\n  b</code></pre>"],
])

const makefile = '<pre><code class="language-make">all:\n\tprintf &quot;done&quot;\n\t\tx\ty</code></pre>'
cases("code keeps literal tabs, while tabs elsewhere still indent blocks", [
  ['```make\nall:\n\tprintf "done"\n\t\tx\ty\n```', makefile], ['```make\nall:\n\tprintf "done"\n\t\tx\ty', makefile],
  ['1. Run\n   ```make\n   all:\n   \tprintf "done"\n   \t\tx\ty\n   ```', `<ol><li>Run${makefile}</li></ol>`],
  ['- Run\n\t```make\n\tall:\n\t\tprintf "done"\n\t\t\tx\ty\n\t```', `<ul><li>Run${makefile}</li></ul>`],
  ['> ```make\n> all:\n> \tprintf "done"\n> \t\tx\ty\n> ```', `<blockquote>${makefile}</blockquote>`],
  ["  ```\n  a\n  \tb\n  ```", "<pre><code>a\n\tb</code></pre>"], ["```\na\n\t\n  b\n```", "<pre><code>a\n\t\n  b</code></pre>"],
  ["\tall:\n\t\tx", "<pre><code>all:\n\tx</code></pre>"],
  ["- a\n\t- b\n\t\t- c", "<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li></ul>"], [">\ta\n> \tb", "<blockquote><p>a<br>b</p></blockquote>"],
])

cases("lists, nesting and numbering", [
  ["- a\n- b", "<ul><li>a</li><li>b</li></ul>"], ["* a\n+ b", "<ul><li>a</li></ul><ul><li>b</li></ul>"],
  ["1. a\n2. b", "<ol><li>a</li><li>b</li></ol>"], ["3) a\n4) b", '<ol start="3"><li>a</li><li>b</li></ol>'],
  ["- a\n  - b\n    - c\n- d", "<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li><li>d</li></ul>"],
  ["1. a\n  - b\n2. c", "<ol><li>a<ul><li>b</li></ul></li><li>c</li></ol>"], ["- a\n\n- b", "<ul><li><p>a</p></li><li><p>b</p></li></ul>"],
  ["1. Run\n   ```sh\n   ls\n   ```\n2. Done", '<ol><li>Run<pre><code class="language-sh">ls</code></pre></li><li>Done</li></ol>'],
  ["Steps:\n- a", "<p>Steps:</p><ul><li>a</li></ul>"], ["It opened in\n2025. Then", "<p>It opened in<br>2025. Then</p>"],
  ["- a\nmore", "<ul><li>a<br>more</li></ul>"], ["- a\n\nafter", "<ul><li>a</li></ul><p>after</p>"],
])

cases("quotes, rules, paragraphs and line breaks", [
  ["> a\n> **b**\n\nc", "<blockquote><p>a<br><strong>b</strong></p></blockquote><p>c</p>"],
  ["> - a\n>> b", "<blockquote><ul><li>a</li></ul><blockquote><p>b</p></blockquote></blockquote>"],
  ["a\n\n---\n\nb", "<p>a</p><hr><p>b</p>"], ["***", "<hr>"], ["_ _ _", "<hr>"], ["a\n---\nb", "<p>a</p><hr><p>b</p>"], ["--", "<p>--</p>"],
  ["one\ntwo\r\n\r\nthree", "<p>one<br>two</p><p>three</p>"], ["", ""], [undefined, ""], ["  \n ", ""],
])

test("tables keep their header, alignment, cells and scroll wrapper", () => {
  assert.equal(md("| Name | Qty | Note |\n|:-----|----:|:---:|\n| **A** | 1 | `x` |\n| B | 2 | c |"),
    '<div class="md-table"><table><thead><tr><th>Name</th><th style="text-align:right">Qty</th><th style="text-align:center">Note</th></tr></thead>' +
    '<tbody><tr><td><strong>A</strong></td><td style="text-align:right">1</td><td style="text-align:center"><code>x</code></td></tr>' +
    '<tr><td>B</td><td style="text-align:right">2</td><td style="text-align:center">c</td></tr></tbody></table></div>')
  const table = (head, body) => '<div class="md-table"><table><thead><tr>' + head.map(x => `<th>${x}</th>`).join("") + "</tr></thead>" +
    (body.length ? "<tbody>" + body.map(row => "<tr>" + row.map(x => `<td>${x}</td>`).join("") + "</tr>").join("") + "</tbody>" : "") + "</table></div>"
  for (const [source, expected] of [
    ["a | b\n--- | ---\n1 | 2", table(["a", "b"], [["1", "2"]])],
    ["|a|b|\n|-|-|\n|1|\n|1|2|3|", table(["a", "b"], [["1", ""], ["1", "2"]])],
    ["|a|b|\n|-|-|\n|x \\| y||", table(["a", "b"], [["x | y", ""]])],
    ["Totals:\n|a|\n|-|\n|1|\nAfter", "<p>Totals:</p>" + table(["a"], [["1"]]) + "<p>After</p>"],
    ["|a|b|\n|-|-|\n|<img src=x onerror=alert(1)>|[x](javascript:alert(1))|",
      table(["a", "b"], [["&lt;img src=x onerror=alert(1)&gt;", "x"]])],
    ["a | b\nc | d", "<p>a | b<br>c | d</p>"], ["|a|b|\n|-|", "<p>|a|b|<br>|-|</p>"],
  ]) assert.equal(md(source), expected, source)
})

cases("links open safely and only reach allowed addresses", [
  ["[Docs](https://blasto.dev/a?b=1&c=2)", "<p>" + web("https://blasto.dev/a?b=1&amp;c=2", "Docs") + "</p>"],
  ["[Docs](http://blasto.dev \"Title\")", "<p>" + web("http://blasto.dev", "Docs") + "</p>"],
  ["[Mail](mailto:a@b.co) [Home](/settings#x)", '<p><a href="mailto:a@b.co">Mail</a> <a href="/settings#x">Home</a></p>'],
  ["[**Bold** x](https://a.co)", "<p>" + web("https://a.co", "<strong>Bold</strong> x") + "</p>"],
  ["[W](https://en.wikipedia.org/wiki/A_(b))", "<p>" + web("https://en.wikipedia.org/wiki/A_(b)", "W") + "</p>"],
  ["See https://a.co/x_y_z. (https://b.co)", "<p>See " + web("https://a.co/x_y_z") + ". (" + web("https://b.co") + ")</p>"],
  ["**https://a.co** <https://b.co>", "<p><strong>" + web("https://a.co") + "</strong> " + web("https://b.co") + "</p>"],
  ["[https://a.co](https://a.co)", "<p>" + web("https://a.co") + "</p>"],
  ["![Chart](https://a.co/c.png)", "<p>" + web("https://a.co/c.png", "Chart") + "</p>"],
  ["[a [b](https://a.co) c](https://b.co)", "<p>[a " + web("https://a.co", "b") + " c](" + web("https://b.co") + ")</p>"],
  ["[x] and [y] (z)", "<p>[x] and [y] (z)</p>"],
])

// Every tag in the output must be one the renderer writes, with only the attributes it writes.
const allowed = /^<\/?(?:div|p|h[1-6]|strong|em|del|code|pre|ul|ol|li|blockquote|hr|br|table|thead|tbody|tr|th|td|a)(?: class="(?:blasto-md|md-table|language-[\w+#.-]+)"| start="\d+"| style="text-align:(?:right|center)"| href="(?:https?:\/\/[^\/"<>]|mailto:|\/(?!\/))[^"<>\\]*"(?: target="_blank" rel="noopener noreferrer")?)?>$/i
function safe(source) {
  const out = render(source)
  for (const tag of out.match(/<[^>]*>?/g)) assert.match(tag, allowed, JSON.stringify(source) + " gave " + tag)
  return out
}

test("raw HTML is escaped and unsafe links never become links", () => {
  for (const payload of ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>", "<svg/onload=alert(1)>", "<a href='javascript:alert(1)'>x</a>",
    "<iframe srcdoc=\"<script>1</script>\">", "</div></div><script>alert(1)</script>", "<!--><img src=x onerror=1>-->", "<style>*{display:none}</style>"]) {
    for (const wrap of [x => x, x => "# " + x, x => "- " + x, x => "> " + x, x => "`" + x + "`", x => "```\n" + x, x => "```" + x + "\n" + x,
      x => "**" + x + "**", x => `[${x}](https://a.co)`, x => `[a](https://a.co/${x})`, x => `[a](<https://a.co/${x}>)`, x => `|${x}|\n|-|\n|${x}|`, x => "https://a.co/" + x])
      safe(wrap(payload))
  }
  for (const url of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "java\tscript:alert(1)", "\x01javascript:alert(1)", "javascript&colon;alert(1)",
    "&#106;avascript:alert(1)", "data:text/html,<script>1</script>", "vbscript:x", "file:///etc/passwd", "blob:null/1", "//evil.co", "/\\evil.co", "\\\\evil.co",
    "/\t/evil.co", "https:evil", "#x", "relative"]) {
    for (const source of [`[x](${url})`, `[x](<${url}>)`, `![x](${url})`, `<${url}>`]) assert.doesNotMatch(safe(source), /<a /, source)
  }
  const out = safe('[x](https://a.co/"onmouseover="alert(1)) [y](https://a.co/\'onclick=\'1)')
  assert.match(out, /href="https:\/\/a\.co\/&quot;onmouseover=&quot;alert\(1\)"/)
  assert.doesNotMatch(out, / on\w+="/)
})

const reply = "# Plan\n\nHi **Ada**, _see_ ~~old~~ [docs](https://blasto.dev/a \"t\") and `code`.\n\n| Item | Qty |\n|:--|--:|\n| **A** | 1 |\n\n" +
  "1. One\n   - Two\n\n> Note\n\n---\n\n```js\nif (a < b) { run(`x`) }\n```\n\nBye https://a.co."

test("every partial reply is safe, and unfinished formatting stays readable", () => {
  for (let i = 0; i <= reply.length; i++) safe(reply.slice(0, i))
  for (const [source, expected] of [
    ["Hello **wor", "<p>Hello **wor</p>"], ["a `b", "<p>a `b</p>"], ["~~a", "<p>~~a</p>"], ["[docs](https://bla", "<p>[docs](" + web("https://bla") + "</p>"],
    ["[docs", "<p>[docs</p>"], ["```js\nconst a", '<pre><code class="language-js">const a</code></pre>'], ["```", "<pre><code></code></pre>"],
    ["| a | b |", "<p>| a | b |</p>"], ["-", "<ul><li></li></ul>"], ["# ", "<h1></h1>"], [">", "<blockquote></blockquote>"],
  ]) assert.equal(md(source), expected, source)
  assert.match(md("| a | b |\n|---|---|\n| 1"), /<td>1<\/td><td><\/td>/)
})

test("random and hostile input stays safe, balanced and quick", () => {
  const parts = ["*", "**", "_", "~~", "`", "```", "\n", "\n\n", "[", "](", ")", "!", "<", ">", "|", "|-|", "# ", "- ", "1. ", "> ", "    ", "\\", "a", " ", "é🎉", "https://a.co", "javascript:", '"', "'", "&"]
  let seed = 7
  const next = n => (seed = seed * 48271 % 2147483647) % n
  for (let run = 0; run < 4000; run++) {
    const source = Array.from({ length: 1 + next(24) }, () => parts[next(parts.length)]).join("")
    const open = []
    for (const [, end, tag] of safe(source).matchAll(/<(\/?)(\w+)[^>]*>/g)) {
      if (tag === "br" || tag === "hr") continue
      if (end) assert.equal(open.pop(), tag, JSON.stringify(source))
      else open.push(tag)
    }
    assert.deepEqual(open, [], JSON.stringify(source))
  }
  for (const unit of ["*a ", "a* ", "*a_ ", "**a", "[", "[a](", "![a](x ", "`", "` `` ", "> ", ">", "- ", "|", "|a\n|-\n", "https://a.co)", ")", "<https://", "\\", "~~a ", "  ", "# ", "a_*"]) {
    for (const source of [unit.repeat(20000), "*a ".repeat(5000) + unit.repeat(10000), "https://a.co/" + unit.repeat(20000), "[a](" + unit.repeat(20000)]) {
      const started = performance.now()
      render(source)
      assert.ok(performance.now() - started < 3000, JSON.stringify(unit) + " is slow")
    }
  }
})

test("the page carries the renderer once, with theme colors only", () => {
  const page = html("en")
  assert.equal(page.split("const renderMarkdown=").length, 2)
  assert.ok(page.includes(markdownScript) && page.includes(markdownStyle))
  assert.doesNotMatch(markdownScript, /<\/script/i)
  assert.doesNotMatch(markdownStyle, /#[\da-f]{3,8}\b|rgba?\(/i)
  assert.match(markdownStyle, /\.blasto-md\{[^}]*white-space:normal/)
  assert.match(markdownStyle, /\.blasto-md pre\{[^}]*white-space:pre;/)
  assert.match(markdownStyle, /\.md-table\{[^}]*overflow-x:auto/)
})
