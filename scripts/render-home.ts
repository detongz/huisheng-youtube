import { readFile, writeFile } from 'node:fs/promises'
import { URL } from 'node:url'
import { marked } from 'marked'
import { DEMO_ARTICLE } from '../src/demo.ts'
import { parseArticle, SAMPLE_VIDEO } from '../src/shared.ts'

const root = new URL('../', import.meta.url)
const source = (path: string) => new URL(path, root)
const canonical = new URL(process.env.PUBLIC_ORIGIN || 'https://huisheng-youtube.detongchang.workers.dev')
const origin = canonical.origin
const article = parseArticle(DEMO_ARTICLE)
const markdown = (value: string) => marked.parse(value, { async: false })
const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
const lead = markdown(article.introduction).replace(/<h1>(.+?)<\/h1>/, (_heading, title: string) =>
  `<h2 class="article-title">${title.replace(/^([^：]+：)(.+)$/, '$1<span>$2</span>')}</h2>`,
)
const sections = article.sections.map(section => `<section id="chapter-${section.id}" class="chapter">
  <div class="chapter-header">
    <h3>${marked.parseInline(section.title, { async: false })}</h3>
    <button type="button" class="summary-button" data-section="${section.id}" aria-label="${escape(section.title)}的 5W1H 总结" aria-expanded="false" aria-controls="${section.id}" hidden>5W1H</button>
  </div>
  <div id="${section.id}" class="summary-panel" aria-live="polite" hidden></div>
  <div>${markdown(section.body)}</div>
</section>`).join('\n')

const template = await readFile(source('src/home.html'), 'utf8')
const page = template
  .replaceAll('%%ORIGIN%%', escape(origin))
  .replace('%%VIDEO%%', SAMPLE_VIDEO)
  .replace('%%ARTICLE%%', () => `<div class="article-intro">${lead}</div>
<img class="cover" src="/transcript-desk.jpg" alt="暗红桌面上的录音机与访谈稿" width="1140" height="760" loading="lazy">
${sections}`)

await Promise.all([
  writeFile(source('public/index.html'), page),
  writeFile(source('public/robots.txt'), `User-agent: *\nDisallow: /api/\n\nSitemap: ${origin}/sitemap.xml\n`),
  writeFile(source('public/sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${origin}/</loc></url>\n</urlset>\n`),
])
