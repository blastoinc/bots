// The chat page with its files in it, the way a browser puts them together.
import { html as page, pageFiles } from "../../src/ui.ts"
const file = path => pageFiles()[path][0]
export const html = (...options) => page(...options)
  .replace(/<link rel="stylesheet" href="(\/bots\.css)\?v=[^"]+">/, (_, path) => "<style>" + file(path) + "</style>")
  .replace(/<script src="(\/bots\.[^?"]+)\?v=[^"]+"><\/script>/g, (_, path) => "<script>" + file(path) + "</script>")
