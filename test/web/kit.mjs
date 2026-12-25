import assert from "node:assert/strict"
import { js } from "../../src/blasto-ui.ts"

const navigate = "window.location.assign(link.href)"
assert.equal(js.split(navigate).length, 2, "Blasto UI opens tapped links in one place")
/** The vendored kit for jsdom, which cannot navigate. Opened addresses are collected in window.visits, which the test provides. */
export const kit = js.replace(navigate, "window.visits.push(link.href)")
