// The store texts in docs/store-listing.md: each stands in the code block
// after its bold name, in its store's section. The upload scripts send them
// along, so a listing follows the doc.

import { readFileSync, existsSync } from 'node:fs'

const DOC = new URL('../docs/store-listing.md', import.meta.url)

// The text called `name` in the section whose heading starts with `section`
// (all of the doc without one); undefined when there is none. Throws when it
// is longer than the store takes.
export function listingText(section, name, max) {
  if (!existsSync(DOC)) return undefined
  const doc = readFileSync(DOC, 'utf8')
  const part = section ? doc.split(/^## /m).find((p) => p.startsWith(section)) ?? '' : doc
  const text = part.match(new RegExp(`\\*\\*${name}\\*\\*[^\\n]*\\n+\`\`\`\\n([\\s\\S]+?)\\n\`\`\``))?.[1].trim()
  if (text && text.length > max) throw new Error(`docs/store-listing.md: "${name}" has ${text.length} characters; the store takes ${max}`)
  return text || undefined
}
