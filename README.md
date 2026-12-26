# pi-language-zh

Pi 扩展：思考语言漂移兜底。静态锚点交给 `AGENTS.md` 里的语言纪律条款（全程生效），本扩展只在检测到漂移时补一刀。

## 机制

`context`（每次 LLM 请求前）看最后一条 assistant 消息的 thinking：

- 去掉围栏代码块与行内代码后，`CJK + 拉丁字母 >= 60` 且 `CJK 占比 < 10%` 判为漂移
  （正常中文思考实测 30%–70%，漂移段 0%–9%；去掉代码避免路径/标识符把比例拉低）。
- 漂移时在 messages 尾部追加一条 `role: "custom"`、`display: false` 的中文提醒（`transformContext` 转成 user 文本进模型上下文），等价于用户打断提示；
  `display: false` 使交互界面完全不渲染它（用户无感），且不调 `ui.notify`。提醒不落盘，模型恢复后自然消失。尾部已有同类提醒时不重复堆叠。
- 无漂移零注入、零开销。

不做的事：

- 不注册 `before_agent_start`、不往 system prompt 塞近因：`AGENTS.md` 的语言纪律条款已覆盖静态锚点，
  单独再注一份既重复又实测压不住长轮漂移。
- 不注入持久化 message：长任务里会被英文工具返回淹没，离当前 turn 越来越远。

提醒正文从 `~/.agents/discipline/global-discipline.md` 的 `near-hint` 标记读整块正文，与 DSH 的
`dsh-language-zh`、Freehand 的 `atools hook post-bash`（经 append_note 注入）同源；读不到降级为兜底文本，不阻断加载。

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
bun test             # 5 项：hook 注册、SSOT 提醒正文、漂移判定、注入、去重
bun run typecheck
```

## 边界

软约束：只降频、不归零。Pi 没有等价的流式中止 hook（`before_provider_request` 只能改请求、拦不住已生成文本），
已生成的英文思考改不了，只能拉回后续请求。这是与 DSH/freehand 共同的边界。
