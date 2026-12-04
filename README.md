# 回声 · YouTube 视频笔记

把有字幕的 YouTube 视频整理成简体中文文章，边生成边阅读。每个章节都可以单独查看结构化 5W1H。

**公开预览** [回声 · Cloudflare Workers](https://huisheng-youtube.detongchang.workers.dev)

**示例视频** [a16z · Marc Andreessen’s 2026 Outlook](https://www.youtube.com/watch?v=xRh2sVcNXQ8) · [a16z 播客页面](https://a16z.com/podcast/marc-andreessens-2026-outlook-ai-timelines-us-vs-china-and-the-price-of-ai/)

打开页面即可阅读「对话安德森：AI革命的万亿美金之问」，并点击「智能经济：收入爆发与成本塌陷」旁的 5W1H 查看题面给定的六项。点击「使用示例视频」可填入题目链接。要真实生成，在「字幕与 Gemini API 密钥」输入 Google AI Studio 密钥，按需填写生成要求，再点击「生成中文文章」。默认模型是提供免费层的 Gemini 3.1 Flash-Lite。 [获取密钥](https://aistudio.google.com/apikey) · [模型与定价](https://ai.google.dev/gemini-api/docs/pricing)

## 从字幕到文章

1. **提取字幕。** Worker 将 watch、短链接、shorts 等形式解析为视频 ID。先请求 YouTube 视频页，从播放器元数据发现字幕轨，优先人工字幕，再尝试自动字幕。使用 json3 字幕格式合并片段、去空白和连续重复。字幕地址限定为 YouTube 的 timedtext，避免把用户 URL 当成服务端请求地址。
2. **应对验证码。** YouTube 可能返回验证码、登录页或空字幕。示例视频在在线读取失败时使用标明来源的内置访谈节选纪要。其他视频会尝试用 [Gemini 视频输入](https://ai.google.dev/gemini-api/docs/video-understanding#youtube)提取对话纪要，成功后标明来源。该方式支持 Gemini 可访问的公开视频，文章和 5W1H 都基于同一份保存的纪要。仍无法读取时，可从 YouTube 的「显示文字记录」复制内容，或粘贴 SRT / VTT。示例文章和它的六项总结是预写试读内容，真实生成时才调用 Gemini。本项目未接入 Webshare，使用代理时字幕轨仍可能受权限或请求凭据限制。
3. **实时生成。** Worker 通过 streamGenerateContent?alt=sse 向 Gemini 发请求。服务端解析 SSE，把每条文本增量立即转成 NDJSON 事件。浏览器流式解码并在动画帧内合并渲染，对 Markdown 转成的 HTML 先做白名单净化。最后一个 done 事件只在 Gemini 正常结束、文章通过基本结构检查并且上下文写入成功后发送。
4. **控制写作方向。** 生成要求跟字幕分别作为 JSON 字段交给 Gemini。系统提示约定中文文章、标题与章节结构、事实须有字幕依据。用户可以指定任务类型、文风、受众和范围。比如「写给没学过 AI 的高中生，只讨论定价，用简短问答」。
5. **按章总结。** 文章保存到按生成 ID 寻址的 SQLite Durable Object。点击 5W1H 时浏览器只给出生成 ID 和章节 ID，有自带密钥时通过请求头传递。Worker 使用原始字幕、全文和指定章节生成总结，用 JSON Schema 指定六个字段再对返回值做校验。对象缓存同章结果，合并并发请求，约 24 小时后通过 alarm 清理整次上下文。

## 本地开发与部署

Node.js 22+。

```sh
npm ci
npm run check
npm test
npm run dev
```

本地开发用 Wrangler 模拟 Workers 及其 SQLite Durable Objects。可以直接在页面填写自己的 Gemini 密钥。若希望体验者打开应用就能生成，可在本地忽略的 `.dev.vars` 设置 `GEMINI_API_KEY`，部署后通过 Wrangler Secret 注入，免费层配额由应用共享。

```sh
npx wrangler login
npm run deploy
npx wrangler secret put GEMINI_API_KEY  # 可选
```

Wrangler 负责发布 Worker、静态文件与 Durable Object 迁移，并输出 workers.dev 地址。构建时将示例文章预渲染到首页，并生成 robots.txt 与 sitemap.xml，再由 esbuild 打包浏览器代码。部署到自己的域名时可通过 PUBLIC_ORIGIN 指定 canonical、分享链接和 sitemap 的站点来源。

## 工程取舍

- 静态资源和 API 由同一个 Worker 提供，页面使用 TypeScript 和原生 DOM。Markdown 兼顾流式展现与文章组织，文章完成后才启用章节总结。
- 使用 SQLite Durable Objects 使文章保存后即可查询，24 小时保留期覆盖一次阅读。生成 ID 是随机 UUID，持有 ID 的用户可访问对应总结。换页后没有阅读历史。密钥仅在请求期间使用，页面关闭后清除。
- 默认由体验者自带密钥，免配置也能看示例和示例 5W1H。在线字幕的可用性取决于 YouTube 页面和字幕端点，真实生成还取决于 Google AI Studio 的地区、模型权限及配额。
- 输入上限为 10 万字符的字幕和 1500 字符的生成要求。超长字幕可选段后重新提交。测试覆盖视频链接解析、字幕规范化、SSE 任意分块和提前结束、写作要求传递以及六字段总结。
