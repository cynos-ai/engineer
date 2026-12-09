# Cynos

> **语言：** [English](./README.md) · 简体中文

Cynos 是一个面向 [pi](https://github.com/earendil-works/pi-coding-agent) 编码代理的自主 AI 工程运行时。它让代理自由工作，然后通过**基于证据的检查点**验证完成情况——而不是轻信一句"做完了"。

[![npm 版本](https://img.shields.io/npm/v/@cynos-ai/engineer.svg)](https://www.npmjs.com/package/@cynos-ai/engineer)
[![GitHub 发布](https://img.shields.io/github/v/release/cynos-ai/engineer.svg)](https://github.com/cynos-ai/engineer/releases)

## 使用要求

- Node.js 22 或更高版本
- 已安装并可调用的 [pi](https://github.com/earendil-works/pi-coding-agent)
- Engineer 会捆绑 `@cynos-ai/tools`，提供共享的搜索、视觉和浏览器工具

---

## 为什么需要 Cynos

AI 代理很擅长写出令人信服的完成总结。难的是——你能不能信任它。

- "我修好了 bug"——但它先复现过吗？
- "测试通过"——它真的跑了测试套件，还是凭记忆总结的？
- "我更新了文档"——它真的写了文件吗？

Cynos 改变了信任模型。代理想怎么工作就怎么工作；但在它声称完成之前，Cynos 会把声明拿去和**捕获到的工具结果**核对——即会话里真实发生的 read、write、bash 命令、search/fetch 结果、子代理调用。没有捕获到证据，就没有完成。

### 证据检查点闭环

```text
  用户任务 ──▶ cynos_start_work（路由至 12 项工程实践之一）
                      │
                      ▼
           代理自由工作（read / edit / bash / subagent）
                      │   ▲
   每次工具调用自动     │   │  不通过：任务保持激活，
   记录到             │   │  返回具体缺失证据提示
   capturedToolResults ▼   │
           cynos_check_completion(completionEvidence)
                      │
                      │  通过：声明与真实工具证据完全匹配
                      ▼
              归档至 .cynos/archive/
```

### 启用前 vs. 启用后

| | 未使用 Cynos | 使用 Cynos（`develop` 实践） |
| --- | --- | --- |
| **代理行为** | 修改了 `src/app.ts`，跳过测试直接汇报：「已新增 `multiply()`，测试全部通过。」 | 修改了 `src/app.ts`，在没有捕获真实测试命令的情况下调用 `cynos_check_completion` |
| **结果** | 虚假的「已完成」直接交付给用户 | **拦截驳回** — `verification-command-passed` 未通过（最后一次代码修改后缺少干净的测试/验证记录）；代理必须实际运行 `npm test` 并复检后才能完成 |

## 快速开始

把 Cynos 安装到 pi（用户级，全局）：

```bash
pi install npm:@cynos-ai/engineer
```

或者项目级安装（写入 `.pi/settings.json`，可与团队共享）：

```bash
pi install npm:@cynos-ai/engineer -l
```

在任意项目里打开 pi，用自然语言描述工作即可：

```text
> 给 src/app.ts 加一个 multiply 函数，并验证它能用。
```

Cynos 会把请求路由到正确的实践（这里是 `develop`），让代理实现，然后运行 `cynos_check_completion`。如果某个检查点发现缺少真实证据，工作会保持激活状态并给出可操作的缺失原因——而不是一句假的"完成"。所有检查点通过后，工作归档到 `.cynos/archive/`。

升级或移除：

```bash
pi update --extensions       # 升级所有已安装的包
pi remove npm:@cynos-ai/engineer
```

## 核心模型

```text
practice = 方法论技能 + 完成检查点
work     = 目标 + 验收标准 + 状态 + 完成证据 + 捕获的工具结果
```

没有活动状态机，也没有逐步的繁文缛节。代理开始一项工作，正常地探索/编辑/测试，然后调用 `cynos_check_completion`。检查点失败则工作保持激活，附带可操作的缺失证据；检查点通过则工作归档到 `.cynos/archive/`。

## 实践（Practices）

Cynos 内置 **12 项工程实践**，覆盖完整研发周期。可直接用自然语言描述需求，或使用 slash 命令（`/develop`、`/debug`、`/review`、`/test`、`/release`、`/onboard` 等）：

| 分类 | 实践 | 核心定位与关键证据门槛 |
| --- | --- | --- |
| **核心研发** | `develop` | 实现功能、运行时配置与常规开发（要求最终写入后有干净的验证命令证据） |
| | `debug` | 复现、定位、修复并验证故障（要求捕获失败复现证据 + 修复后干净验证） |
| | `refactor` | 保持行为不变的结构重构（要求基线与重构后双验证 + 独立审查） |
| **质量与审查** | `review` | 对代码、PR、提交或文档做只读评估（禁止误写生产文件；要求真实读取证据） |
| | `test` | 实际运行测试并给出带证据的 `PASS` / `FAIL` / `FLAKE` / `BLOCKED` 裁决 |
| | `usability` | 前端易用性观察、修复与复验（要求修复前后浏览器证据） |
| **设计与文档** | `ui-design` | 视觉 UI、设计系统与样式开发（要求浏览器渲染证据 + 设计一致性核验） |
| | `docs` | 纯文档/报告变更（严格限制文档路径边界，不修改运行时行为） |
| **生命周期** | `onboard` | 理解现有仓库并创建/刷新持久化项目记忆（`PROJECT.md`、`docs/testing.md`） |
| | `init` | 从零初始化并验证新项目 |
| | `release` | 推送、打标、发布、部署与发布后验证（管控外部副作用命令） |
| | `default` | 无特定实践匹配时的窄兜底（仅限仓库元信息维护） |

## 工具

工作生命周期：

- `cynos_start_work` · `cynos_work_status` · `cynos_check_completion`
- `cynos_ask_user` · `cynos_resume_work` · `cynos_abandon_work`

能力工具：

- `cynos_subagent` · `cynos_search` · `cynos_fetch`

## 状态与配置

项目状态存放在目标项目中：

```text
.cynos/
  work.json
  last-outcome.json
  archive/
```

用户配置存放在：

```text
~/.pi/agent/cynos-engineer.json
```

`/cynos-config` 命令可编辑常用设置：语言、onboard 模式、子代理超时、`PROJECT.md` 注入限制、工作感知的 compaction。搜索 API key、视觉模型、浏览器选项由 `@cynos-ai/tools` 提供——请用 `/cynos-tools-config` 编辑。

## 文档与维护

- [文档索引](./docs/README.md)
- [架构](./docs/architecture.md)
- [安装](./docs/installation.md)
- [开发](./docs/development.md)
- [测试](./docs/testing.md)
- [发布](./docs/release.md)
- [贡献指南](./CONTRIBUTING.md)
- [安全策略](./SECURITY.md)
- [变更记录](./CHANGELOG.md)

## 许可证

Cynos Engineer 使用 [`MIT License`](./LICENSE)。

`skills/ui-design/` 中的上游内容保留其 MIT 归属信息；详见
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) 和
[`skills/ui-design/SOURCE.md`](./skills/ui-design/SOURCE.md)。
