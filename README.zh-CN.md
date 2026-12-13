# pi-better-compaction

[English](README.md) | 中文

一个 [Pi](https://github.com/earendil-works/pi) 上下文压缩扩展，优先使用提供商原生能力，同时保护切模型后的历史连续性：

1. **OpenAI Responses 系列 API**（含支持的 GitHub Copilot 模型）优先使用原生压缩。同一模型继续会话时，以加密 checkpoint 保留上下文。
2. 原生压缩失败后，按配置顺序尝试文本摘要模型；全部失败才交给 Pi 默认压缩。
3. 原生压缩成功后，只有真正向不兼容模型发出请求时，才从当前会话分支的原始历史生成可移植摘要；仅切换模型不会额外调用摘要模型。

**生成 checkpoint 之前**可以逐级降级；**生成之后**若无法安全回放或生成可移植摘要，请求会中止，不会把占位文本当成完整历史悄悄发给模型。

## 发布版本与分支约定

本源码目标版本为 **0.7.4-fork.9**，基于社区 **0.7.4**，增加 Pi 1.7 已完成工具调用及 grammar custom tool 回放的窄兼容保护，并保留可验证的 portable 前缀接续、可取消的线性分块准备和原生 V2 诊断。此前 fork.6 及更早固定版本保留；旧运行时忽略前缀进度，回退可能需要完整重算。源码版本、GitHub 发布、磁盘选择和活跃会话加载分别核验；fork 使用 `<社区版本>-fork.<修订号>`，不冒充社区新版本。

- `main`：我们的维护、整合与发布主线，保留 fork 修复。
- `upstream-main`：仅镜像社区 `main`，不加入 fork 提交，也不作为安装来源。
- 改动通过经过审核的 PR 合入 `main`；保留现有分支和历史。

固定版本安装：

```bash
pi install git:github.com/chenhaoxiang/pi-better-compaction@v0.7.4-fork.9
```

安装前核对同版本 Release 与校验文件确实存在。[GitHub Releases](https://github.com/chenhaoxiang/pi-better-compaction/releases) 提供可安装的包、来源清单和 `SHA256SUMS` 校验文件；这不是向上游作者的 npm 命名空间发布。发布及制品安装流程见[维护说明](docs/releasing.md)。

## 安装

```bash
# 核对同版本 Release 后安装固定维护版。
pi install git:github.com/chenhaoxiang/pi-better-compaction@v0.7.4-fork.9
```

上游 npm 包 `@lll9p/pi-better-compaction` 是独立发布版本，不一定包含本 fork 的修复。只在安全空闲点按正常流程采用；安装不热更新活动会话，不为验证强制重载原业务。

## Anthropic 按需压缩

`anthropic-messages` 在 Pi 执行压缩时使用 `compact-2026-09-04` beta，保存签名块及其真实可读摘要。只有 provider/API/模型/base URL 同身份请求才回放签名块，其他模型继续使用文本；携带块的请求收到 HTTP 400 后退役该块，保留文本历史。兼容 helper 按需加载，beta/helper 不可用时沿配置回退，不影响 Responses 扩展启动。

某些网关会在启用 thinking 时注入 `context_management`。仅遇到这个冲突对应的 HTTP 400 拒绝，扩展才移除本次摘要请求的 thinking 参数重试一次；历史思考块、真实用量和后续会话思考设置保持不变。其他失败及用户中止不会走这条重试路径。

选择不兼容模型时会提示需要可移植历史，但本 fork 仍只在第一次实际请求前准备摘要；不能安全恢复时中止请求。仅切换模型不会调用摘要模型。

已有 OpenAI 不透明 checkpoint 时，绝不会把占位摘要直接交给 Anthropic：先重建可移植历史，失败则明确中止。仅记录提供商实际返回且有效的输入、输出和缓存用量；缺失不编造。本轮测试全部使用合成传输，未验证真实账号的 beta 接受情况。

## fork.7 的可恢复分块

已成功的 portable 块会在原会话分支追加不可见于模型上下文的 `pi-better-compaction-portable-progress`。正常重试或新的运行时只有在原 native checkpoint、候选 provider/API/模型/端点、思考档、摘要指令、分块策略、完整原始及序列化前缀和摘要 hash 都匹配时才复用；剩余历史仍须完整处理，部分摘要不能当成完整业务历史。原 checkpoint、保留 tail 和 raw history 不改；旧版本未记录的已取消进度无法凭空恢复。

可选缓存最多检查最近4096条分支记录、保留8个候选快照，每个摘要不超过1MiB、最多记录4096个已完成块。证据缺失、损坏、超出窗口或发生变化时正常安全重算，不假成功。前缀文本仍是原私有会话状态，不进入公开日志或另造数据库。复用前缀不会把旧调用用量再计一次；本次失败的手动 portable 调用也保留实际已返回用量，缺失账单仍未知。

分块准备改为线性计量并让出事件循环响应取消，每个实际序列化块仍复核预算。大模型在原保守半窗口约束内使用最多1MiB块，不再固定250k；累计摘要加新块仍受原安全输入预算保护。未改模型、思考档、渠道、回退顺序或全局设置，没有后台重试器。一个4000消息合成夹具保持输入全覆盖、零延迟stub调用4→3；CPU测量保留在交付原件，不外推真实供应商耗时、质量、p95或整体ROI。

取消仍为合作取消，只保留已经成功的前缀，不把未完成请求或部分native输出标为完成，也不保证上游已停或退款。非空流式片段不代表完成：生产适配层核对SDK实际stopReason，在推进前缀前检查caller取消、aborted和incomplete，已返回usage仍保留；修前候选的进度身份不复用。新运行时要在正常安全点采用，不能为测试唤醒退休会话或强制重载业务。

## 要求

- **Pi** ≥ 1.3.0-fork.1（`@earendil-works/pi-coding-agent >= 1.3.0-fork.1`）。开发与回归固定使用 1.3 维护版 SDK，历史旧版本不在本次支持范围内。

## 配置

配置文件路径：

```
~/.pi/agent/extensions/pi-better-compaction/config.json
```

文件不存在时使用默认值。扩展不会自动创建此文件。

### 默认配置

```jsonc
{
  "enabled": true,
  "compactionVersion": "v2",
  "nativeV2IdleTimeoutMs": 0,
  "compactionModel": null,
  "additionalCompactionModels": [],
  "localCompactionModels": [],
  "compactionThinkingLevel": "off",
  "responsesCompactApis": ["openai-responses", "openai-codex-responses"],
  "allowCompactionContinuityBreak": false,

  // 调试与日志
  "notifyOnLoad": false,
  "debug": false,
  "logProviderPayloads": false,
  "logCompactResponses": false,
  "redactSensitiveData": true,
  "artifactRoot": "~/.pi/agent/artifacts/pi-better-compaction"
}
```

### 配置项说明

| 选项 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `enabled` | `boolean` | `true` | 设为 `false` 可停用新压缩与原生回放；若当前会话已有只含占位摘要的原生 checkpoint，安全中止保护仍生效，不能把占位文本当真实摘要发送。 |
| `compactionVersion` | `"v1" \| "v2"` | `"v2"` | Responses 系列 API 的压缩协议。**V2**（流式，加密 blob）是 OpenAI 当前默认协议；**V1** 使用旧版 `/responses/compact` 端点。 |
| `nativeV2IdleTimeoutMs` | `number` | `0` | V2 可选网络空闲期限，整数 0–600000 毫秒；默认 `0` 关闭。原有整次原生操作 600 秒期限仍保留，不把正常慢压缩误判为空闲故障。 |
| `compactionModel` | `string \| null` | `null` | 原生失败后的第一文本回退模型，也是实际跨模型请求时首个可移植摘要候选。格式为 `"provider/model-id"`；`null` 表示跳过此候选。 |
| `additionalCompactionModels` | `string[]` | `[]` | 在 `compactionModel` 之后依次尝试的其他文本模型，最后才用 Pi 默认/当前模型。无效项会告警跳过，重复项只试一次。 |
| `localCompactionModels` | `{modelId, thinkingLevel}[]` | `[]` | 非空时取代上述两项按渠道指定的模型列表，按模型 ID 排序；仅选择 Pi 已注册、渠道名包含原样字符串 `local` 的候选。同一型号有多个合格渠道时按渠道名顺序尝试。未注册或鉴权不可用则跳过，实际压缩失败再试下一项，不额外调用模型做预探测。 |
| `compactionThinkingLevel` | `string` | `"off"` | 原有按渠道指定的回退模型所用思考级别；`localCompactionModels` 各项独立指定。可选：`off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`。 |
| `responsesCompactApis` | `string[]` | `["openai-responses", "openai-codex-responses"]` | 使用原生压缩的 Responses API 列表。只能缩小内置集合，未知项会被忽略并告警。 |
| `allowCompactionContinuityBreak` | `boolean` | `false` | 当会话最近一次压缩不是本扩展创建的时，是否允许重新开始原生压缩。会在该边界处牺牲不透明窗口的连续性。 |
| `notifyOnLoad` | `boolean` | `false` | 扩展加载时在 TUI 中显示通知。 |
| `debug` | `boolean` | `false` | 写入生命周期和压缩事件的调试文件。 |
| `logProviderPayloads` | `boolean` | `false` | 写入 `before_provider_request` 请求体调试文件。 |
| `logCompactResponses` | `boolean` | `false` | 写入压缩端点的请求/响应调试文件。 |
| `redactSensitiveData` | `boolean` | `true` | 在调试文件中脱敏。 |
| `artifactRoot` | `string` | `"~/.pi/agent/artifacts/pi-better-compaction"` | 调试文件根目录。支持 `~/` 和相对路径（相对于配置文件目录解析）。 |

### 示例：按顺序配置文本回退模型

```json
{
  "compactionModel": "codex-local/kimi-k3",
  "additionalCompactionModels": ["codex-local/gpt-5.6-sol"],
  "compactionThinkingLevel": "high"
}
```

模型条目必须明确指定提供商和型号；不受信中转渠道仍须遵守其目录及内容隔离规则，不能仅因写进回退列表就获得使用许可。

### 示例：按本地渠道中的模型名排序

```json
{
  "localCompactionModels": [
    { "modelId": "gpt-6-sol", "thinkingLevel": "max" },
    { "modelId": "kimi-k3", "thinkingLevel": "max" },
    { "modelId": "gpt-6-astra", "thinkingLevel": "high" }
  ]
}
```

支持的 Responses API 仍**先尝试原生压缩**，失败后才依次使用上面三种文本模型；尚无加密 checkpoint 时，最后交给 Pi 默认文本压缩。已有 checkpoint 后首次向不兼容模型请求时，则按同一优先级生成可移植摘要，最后尝试当前模型；全部失败会中止请求，绝不把占位文本当历史。注册与鉴权检查不会额外发送模型预探测请求；真正压缩失败才继续下一候选。**渠道名包含 `local` 不证明实际端点在本地或可信**，仍需自行核查渠道配置；原生压缩与 Pi 默认/当前模型路径不受此候选筛选限制。若候选恰好是当前模型，扩展会为落实指定的思考档直接调用 Pi 的 `compact()`；与 Pi 默认路径不同，此时不接入 Pi 的逐步流式回调，但状态栏仍会显示压缩方式。

### 示例：强制使用 V1 压缩协议

```json
{
  "compactionVersion": "v1"
}
```

## 原生 V2 等待与超时恢复

自动与手动压缩仍使用同一条原生优先路径。状态栏显示请求、响应头、读流、压缩输出、完成等阶段，以及总耗时、空闲时长和尝试次数；即使没有响应字节也每秒更新。整次原生操作仍最多 600 秒，重试不续期；可选网络空闲期限默认关闭。`deadline-exceeded` 与 `idle-timeout` 不再被当成用户取消，而是进入既有安全文本/可移植历史回退；用户主动取消仍立即停止整条回退链。V1、Anthropic 和文本摘要的传输期限不变。

已宣告或收到压缩输出、但缺少 `response.completed` 时，不保存部分 checkpoint，也不再发第二笔原生请求。`[DONE]` 和 `response.incomplete` 会结束读流，不继续等待 HTTP 关闭。这不代表未知计费已经消除，也不能证明上游已停止工作。

每笔返回的原生操作只追加一条不进入模型上下文的 `pi-better-compaction-native-attempt` 元数据，保存固定分类、耗时、计数与自动/手动触发原因，不记录正文、URL、凭据、响应 ID 或 blob。`/compaction-status` 可显示当前状态及当前分支最近十二条原生观察，reload 后仍可查看。

## 工作原理

pi 触发压缩时（`session_before_compact`）：

1. **检测到 Responses API** → 执行原生压缩（根据配置选择 V2 或 V1）：
   - **V2**：向 `/responses` 端点发送携带 `compaction_trigger` 的流式请求，API 返回加密压缩 blob。保留的用户/开发者消息 + blob 组成压缩后的上下文。
   - **V1**：POST 到 `/responses/compact`，接收不透明的压缩窗口。
   - 成功后，压缩窗口被存储，后续请求通过 `before_provider_request` 钩子回放。

2. **非 Responses API，或尚无加密 checkpoint 时原生压缩失败** → `localCompactionModels` 非空时按模型名优先级调用，否则按原有 `compactionModel`、`additionalCompactionModels` 顺序调用 Pi 文本压缩；成功即停，用户中止则取消，全部失败才由 Pi 默认压缩处理完整上下文。**已有加密 checkpoint 时若再次原生压缩失败**，从会话原始条目重建本次应压缩的完整历史，按配置模型顺序再到当前模型生成可移植摘要；全部失败就取消，不能让 Pi 只总结占位文本。

3. **原生压缩之后第一次实际请求不兼容模型** → 按 Pi 的上下文编辑规则重建被隐藏的历史，分块生成文本摘要并存入当前分支；后续复用。切回原模型仍使用原生 checkpoint。混合模型历史按 Pi 的 Responses 序列化规则处理：不向原生模型回放异模型的推理签名，并在压缩和 checkpoint 回放时一致地规范文本/工具 ID；无需真实模型的测试会将本地序列化结果与 Pi 转换器对照。若重建、摘要或原生回放失败，请求会明确中止，保留原会话以便重试。

有 UI 时，状态栏会显示当前压缩方式和模型；可移植摘要还会显示候选模型和顺序分块进度（`chunk N/M`，包含开始、完成和失败状态）。这只是可观测性增强，不新增硬超时，也不改变现有重试/回退顺序；完成后会提示原生 checkpoint、文本/可移植摘要，或 Pi 默认压缩的结果。原生压缩按 API 类型而非提供商判断。V2 流中明确返回 `response.failed` 或 `error` 时不重试；已收到压缩块但未收到完成事件就中断时，不持久化该块，也不自动重发可能已计费的请求。只有输出出现之前的传输中断才可能按有界次数重试，再逐级降级到文本压缩。提供商报告的 V1/V2 原生用量会进入 Pi 压缩统计；按需生成的可移植摘要用量记在扩展的会话条目中，但受 Pi 当前只读扩展接口限制，暂不计入 `/session` 总量。

**会话仍依赖加密 checkpoint 时，不要直接卸载或降级本 fork。** 卸载会连同请求保护一起移除，旧版可能只把占位文本发给模型。应先结束会话、核实可移植摘要能继续使用，或暂时保留该会话所需的锁定版本。

## 原生回放兼容性

以下原生回放兼容性和有界诊断已包含在 **0.7.4-fork.5**。旧 fork.4 安装和现有 session 仍保留为回退/运行历史，只有明确 reload 或替换后才会加载新代码。

Pi 扩展可能在请求发送前给机器通知增加来源标记，但不修改原始 session。原生回放现在只对持久化的 `subagent-*` / `subagent_*` 自定义消息兼容精确的 `pi_subagents_notice` 来源封套，并要求原始正文、类型、内容块和条目数量都不变；Pi 1.7 还会给回放的 `function_call`/`custom_tool_call` 条目增加 `status: "completed"`；grammar 约束工具调用可能在 `function_call` 与 `custom_tool_call` 之间转换，回放保护只兼容精确的一字符串参数转换及 completed 状态差异，不放宽其他字段；未标记消息仍走原有严格对齐。实际 tail 以 Pi 当前请求中的条目为准，保留的历史不会重复，持久化 checkpoint 不会被改写。该兼容判断不发送模型请求。

这不是对任意 custom context 改写的放行：正文或封套元数据被修改、消息被省略、人类消息伪装成通知、工具调用状态不是 `completed` 或 checkpoint 编辑不安全时仍 fail-closed。发生拒绝后可查看 `/compaction-status`：`Native replay guard: failed (...)` 是本地发送前观察，不是提供商调用失败；reload 或树导航会清理本次运行的观察，历史缺失诊断仍显示未知。

## 调试

启用调试文件输出：

```json
{
  "debug": true,
  "logCompactResponses": true
}
```

然后 `/reload`，执行 `/compact`，发送后续消息并检查。即使启用键名脱敏，调试文件仍可能包含提示词和工具输出，请妥善保管：

```
<artifactRoot>/sessions/<session-id>/
├── provider-requests/
├── compact-responses/
├── compaction-events/
└── lifecycle/
```

## 测试

```bash
npm install --ignore-scripts --package-lock=false
npm test               # 全部测试均不访问真实模型；RPC 加载和中止测试使用本机合成模型
npm run test:coverage  # 对照冻结基线防倒退，不声称达到 100%
```

CI 还要求 PR 中新增的、已进入覆盖率统计的运行时代码行全部被测试命中。[覆盖率基线](test/coverage-baseline.json)取自 fork 主分支 `481b30e`：2612/3306 行、224/250 个函数；Bun 当时没有报告分支覆盖率，因此**不**将分支覆盖率算作通过。严格 TypeScript 检查在该基线上已有 21 个错误，本 CI 不假称其全绿。所有测试都不会向真实模型发送消息。

## 只读查看压缩状态与用量

`/compaction-status` 显示 checkpoint 类型、当前历史是否已有可移植摘要缓存、最近返回的尝试结果和 token 记录；`/compaction-status usage` 只看用量。Pi 已统计的压缩条目与尚未进入 `/session` 的按需摘要分别展示，不重复相加。缺失用量和价格显示未知，不把零报价当成免费。命令不调用模型或鉴权，也不代替实际请求时的安全核验。见[诊断合同](docs/compaction-diagnostics.md)。

## 许可证

MIT
