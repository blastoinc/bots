import { recall } from "./blasto-runtime.ts"
import { API_VERSION, coreClient, type Raw } from "./core-client.ts"
import type { Settings } from "./core-connection.ts"
import { normalizeLanguage, type Language } from "./i18n/languages.ts"
import { catalogs, translator } from "./i18n/messages.ts"

const topics = [
  ["getting-started", "Start"],
  ["core-ai", "Core"],
  ["shared-spaces", "Spaces"],
  ["browser-control", "Control"],
  ["mobile-desktop", "Apps"],
  ["troubleshooting", "Support"],
  ["trust-guardrails", "Trust"],
] as const

export function articles(language: Language) {
  const copy = catalogs[language]
  return topics.map(([id, topic]) => ({
    id,
    title: copy[`help${topic}Title`],
    category: copy[`help${topic}Category`],
    summary: copy[`help${topic}Summary`],
    body: copy[`help${topic}Body`],
    keywords: copy[`help${topic}Keywords`].split(","),
  }))
}

const stop = new Set(("a an and are as at be can do for from how i in is it my of on or the to what where with you " +
  "al como con cual de del donde el en es esta la las los mi o para por puedo que se un una y").split(" "))
const tokens = (text: string) => (text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[a-z0-9]+/g) ?? [])
  .filter(word => !stop.has(word))

// BM25 with k1 = 1.2, b = 0.75. Stable ties follow the reading order.
export function retrieve(docs: ReturnType<typeof articles>, query: string) {
  const terms = new Set(tokens(query))
  const rows = docs.map(article => {
    const words = tokens((article.title + " ").repeat(3) + [article.summary, article.body, ...article.keywords].join(" "))
    const counts = new Map<string, number>()
    for (const word of words) if (terms.has(word)) counts.set(word, (counts.get(word) ?? 0) + 1)
    return { article, counts, length: words.length, score: 0 }
  })
  const average = rows.reduce((sum, row) => sum + row.length, 0) / rows.length || 1
  for (const term of terms) {
    const frequency = rows.filter(row => row.counts.has(term)).length
    const weight = Math.log((rows.length + 1) / (frequency + 0.5))
    for (const row of rows) {
      const count = row.counts.get(term) ?? 0
      row.score += weight * 2.2 * count / (count + 1.2 * (0.25 + 0.75 * row.length / average))
    }
  }
  rows.sort((a, b) => b.score - a.score)
  const hits = rows.filter(row => row.score >= 0.3)
  return (hits.length ? hits.slice(0, 6) : rows.slice(0, 3)).map(row => row.article)
}

function conversation(input: unknown) {
  if (!Array.isArray(input) || input.length > 1000) return null
  const messages: { role: "user" | "assistant"; content: string }[] = []
  for (const item of input) {
    const content = typeof item?.content === "string" ? item.content.trim() : ""
    if (!content || [...content].length > 4000 || typeof item.role !== "string") return null
    messages.push({ role: item.role, content })
  }
  return recall("help-conversation", messages.map(m => m.role)) === "yes" ? messages : null
}

export async function help(req: Request, settings: Settings, preferred: Language) {
  const read = req.method === "GET"
  const input = read ? null : await req.json<Raw>().catch(() => null)
  const language = normalizeLanguage(read ? new URL(req.url).searchParams.get("lang") : input?.language) ?? preferred
  const t = translator(language)
  const reply = (body: object, status = 200) => Response.json({
    ok: status === 200, api_version: API_VERSION, service: "bots", language, ...body,
  }, { status, headers: { "Cache-Control": "no-store" } })
  const all = articles(language)
  if (read) return reply({
    app_version: API_VERSION, categories: [...new Set(all.map(a => a.category))], articles: all,
  })
  const messages = conversation(input?.messages)
  if (!input || !messages) return reply({ error: t("helpInvalid") }, 400)
  const { platform = "web", page = "" } = input
  const option = (value: unknown) => value === undefined ? "" : typeof value === "string" && value ? value : "invalid"
  if (typeof page !== "string" || recall("help-options", [option(platform), option(input.language)]) !== "yes")
    return reply({ error: t("helpOptions") }, 400)

  const product = "bots"
  const question = messages[messages.length - 1].content
  const docs = retrieve(all, question)
  const citations = docs.map(({ id, title, category }) => ({ id, title, category }))
  const core = settings.core_token ? coreClient(settings) : null
  const result = await core?.askHelp({ product, messages, language, platform, page, docs }).catch(() => null)
  if (result?.ai_configured === true && typeof result.answer === "string" && result.answer.trim() &&
      (!result.language || result.language === language)) {
    const ids: unknown[] = Array.isArray(result.citations) ? result.citations.map((c: Raw) => c?.id) : []
    const cited = citations.filter(c => ids.includes(c.id))
    return reply({
      product, answer: result.answer.trim(), citations: cited.length ? cited : citations, ai_configured: true,
      provider: typeof result.provider === "string" ? result.provider : null,
      model: typeof result.model === "string" ? result.model : null,
    })
  }
  const terms = new Set(tokens(question))
  const excerpts = docs.map(article => {
    const paragraphs = article.body.split("\n\n")
    const matches = paragraphs.filter(text => tokens(text).some(word => terms.has(word)))
    return article.title + "\n" + (matches[0] ?? paragraphs[0])
  })
  return reply({
    product, answer: [t("helpFallback"), ...excerpts].join("\n\n"), citations,
    ai_configured: false, provider: null, model: null,
  })
}
