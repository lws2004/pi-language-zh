# pi-language-zh

Pi 扩展：每轮向 system prompt 尾部注入一段中文近因，正文取自共享纪律 SSOT，与 DSH 的 `dsh-language-zh`、freehand 的 `lang.py` 同源。

## 机制

`before_agent_start`（每轮 run 触发）把近因写进 `systemPromptOptions.sections.language_near`：

- **sections 增量补丁**：Pi 只对变化的 section 发一次 system 消息，保留 KV cache 前缀。不返回 `systemPrompt` / `forceSystemPrompt`（整段替换会每轮 cache miss）。
- **不注入 message**：不往会话历史写持久化用户消息。DSH 的首步卡片曾因长任务中被英文工具返回淹没、离当前 turn 越来越远而被砍，近因必须每轮随 system 送达。
- **正文单一源**：从 `~/.agents/discipline/global-discipline.md` 的 `near-hint` 标记读取，三套 agent 共用一份文本，改一处即同步；读不到降级为兜底文本，不阻断加载。

静态锚点由 `~/.pi/agent/APPEND_SYSTEM.md` 承担（全程权重兜底），本扩展只补近因层，对齐 freehand 的「锚点 + 近因」结构。

## 安装

源码目录：`/Users/lanws/workspace/pi-extensions/pi-language-zh`。

加载方式（二选一）：

```bash
# A. 软链到 Pi 全局扩展目录（改源码即生效，无需重装）
ln -s /Users/lanws/workspace/pi-extensions/pi-language-zh/extensions/language-zh.ts \
      ~/.pi/agent/extensions/language-zh.ts

# B. pi 标准包安装
pi install /Users/lanws/workspace/pi-extensions/pi-language-zh
```

软链被 Pi 的扩展 loader 接受（`isSymbolicLink()` 分支），且本扩展只 import node 内置模块与 type-only 的 `pi-coding-agent`，无相对路径依赖，软链安全。

## 验证

```bash
bun install          # 装 devDependencies（typescript + @types/node）
bun run test         # 4 项：hook 注册、SSOT 近因、无 message、幂等
bun run typecheck
```

## 边界

软约束：只降频、不归零。Pi 没有等价的流式中止 hook（`before_provider_request` 只能改请求、拦不住已生成文本），这是与 DSH/freehand 共同的边界。
