# pi-language-zh

Pi 扩展：中文语言两层防护 —— system 端近因 + 对话尾部漂移兜底。近因正文取自共享纪律 SSOT，与 DSH 的 `dsh-language-zh`、freehand 的 `lang.py` 同源。

## 机制

`before_agent_start`（每轮 run 触发）把近因写进 `systemPromptOptions.sections.language_near`：

- **sections 增量补丁**：Pi 只对变化的 section 发一次 system 消息，保留 KV cache 前缀。不返回 `systemPrompt` / `forceSystemPrompt`（整段替换会每轮 cache miss）。
- **不注入 message**：不往会话历史写持久化用户消息。DSH 的首步卡片曾因长任务中被英文工具返回淹没、离当前 turn 越来越远而被砍，近因必须每轮随 system 送达。
- **正文单一源**：从 `~/.agents/discipline/global-discipline.md` 的 `near-hint` 标记读取整块正文（含标签行之间的全部非注释行），三套 agent 共用一份文本，改一处即同步；读不到降级为兜底文本，不阻断加载。

`context`（每次 LLM 请求前）做漂移兜底：

- 看最后一条 assistant 消息的 thinking，去掉代码块后 CJK 占比 < 10% 且字母数 ≥ 60 判为漂移。
- 漂移时在 messages 尾部追加一条 `role: "custom"`（转成 user 消息）的中文提醒，等价于用户打断提示；实测 system 端近因压不住长轮漂移，尾部 user 消息才拉得回。提醒不落盘，模型恢复后自然消失。
- 60 秒内首次触发会 `ui.notify` 一次；尾部已有同类提醒时不重复堆叠。

静态锚点由 `~/.pi/agent/APPEND_SYSTEM.md` 承担（全程权重兜底），本扩展补近因层与漂移兜底层，对齐 freehand 的「锚点 + 近因」结构。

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
bun run test         # 7 项：hook 注册、SSOT 近因整块、无 message、幂等、漂移判定、注入、去重
bun run typecheck
```

## 边界

软约束：只降频、不归零。Pi 没有等价的流式中止 hook（`before_provider_request` 只能改请求、拦不住已生成文本），这是与 DSH/freehand 共同的边界。
