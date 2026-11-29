# Skill Registry

> 统一管理 AI Agent Skills 的 CLI 工具

---

## 简介

Skill Registry 是一个专业的命令行工具，用于统一管理来自 Git 仓库和本地目录的 AI Agent Skills，实现跨项目的 Skill 拉取与部署。

---

## ✅ 实现状态

**当前版本**: v2.0.0

**已实现功能**:
- ✅ 核心架构（纯文件系统，无数据库）
- ✅ Skill 注册（Git 和本地源）
- ✅ Skill 管理（添加、移除、列表、更新）
- ✅ Group 管理（创建、添加、删除、列表）
- ✅ Target 管理（全局预定义、自定义）
- ✅ 项目管理（初始化、配置、拉取）
- ✅ Target 独立 Skill 列表（覆盖项目默认列表）
- ✅ 兼容插件通过注释管理工作区 Target
- ✅ 单向增量拉取（只添加，不删除）
- ✅ 自动 Git 检测
- ✅ 全局配置管理
- ✅ 状态查看
- ✅ 项目优先命令设计

**技术栈**:
- TypeScript
- Node.js
- Commander.js (CLI)
- simple-git (Git 操作)
- js-yaml (YAML 解析)
- chalk (终端输出)

---

## 核心特性

- 📦 **集中管理**：统一管理散落在各处的 Skills
- 🌐 **全局预定义**：预定义所有智能体，项目自动继承
- 🎯 **项目级管理**：默认共享 Skill 集合，也可为每个 Target 配置独立列表
- 🔄 **单向增量拉取**：只添加不删除，保护动态创建的 Skills
- 🏷️ **Skill Groups**：按场景组织和管理 Skills
- 🏠 **统一管理**：项目和家目录使用同一套机制
- ⚡ **项目优先设计**：默认操作在项目级，全局操作需显式指定

---

## 安装

### 从 npm 安装（即将发布）

```bash
npm install -g skill-registry
```

### 从源码构建

```bash
# 克隆仓库
git clone https://github.com/user/skill-registry.git
cd skill-registry

# 安装依赖
npm install

# 构建
npm run build

# 全局链接（开发模式）
npm link
```

---

## 快速开始

### 1. 全局初始化

```bash
# 使用默认路径初始化
skill-registry init -g

# 使用自定义路径初始化
skill-registry init -g --path /custom/skills/path
```

### 2. 项目初始化

```bash
cd my-project
skill-registry init
```

### 3. 注册 Skills

```bash
# 从 Git 注册到全局 registry
skill-registry skill add -g git+https://github.com/user/skills.git#drawio

# 从本地目录注册
skill-registry skill add -g /path/to/local/skill
```

### 4. 添加到项目

```bash
# 添加已注册的 skill
skill-registry skill add drawio

# 或使用 Group
skill-registry group add web-dev
```

### 5. 拉取到 Targets

```bash
skill-registry pull
```

---

## 核心概念

### Skill
AI Agent 的技能包，包含 SKILL.md 文件和可选的资源文件。

### Target
Skill 的部署目标，定义了同步路径。例如：
- `claude-code`: `.claude/skills`
- `cursor`: `.cursor/rules`

### Group
一组相关 Skills 的集合，用于快速应用多个 Skills。

### Project
用户的工作项目，或家目录（用于管理全局 Skills）。

---

## 🎯 Target 自动识别

`pull` 时会自动扫描当前项目目录，将命中"探测标记"的全局预设 Target 纳入部署范围，**无需手动添加**。

仅识别项目根目录下的**隐藏目录**（如 `.claude/`），不依据 `CLAUDE.md`、`AGENTS.md` 等文件判断，避免误报。

| Target | 探测标记目录 |
|---|---|
| `claude-code` | `.claude/` |
| `cursor` | `.cursor/` |
| `codex` | `.codex/` |
| `kiro-steering` | `.kiro/` |
| `windsurf` | `.windsurf/` |
| `agent-generic` | `.agents/` |
| `qoder` | `.qoder/` |

规则说明：
- **并集语义**：候选 Target = 项目显式配置 ∪ 自动探测结果（同名时显式配置优先）
- **兜底**：候选集本来为空时，回退到全局 `settings.default_target`
- **启停**：最后跳过已注释的目标块；即使目录存在，也不参与拉取。全部停用后不会再次触发默认兜底
- **例外**：`claude-code-home` 不参与自动探测，必须显式添加
- **自定义标记**：全局 Target 可通过 `detect` 字段自定义标记

---

## 命令体系

### 设计理念

**项目优先，-g 切换全局**

- 默认操作作用域为项目级别
- 全局操作需要显式指定 `-g` (或 `--global`) 标志
- 符合 90% 使用场景都在项目内的实际情况

---

### 初始化命令

```bash
# 项目初始化
init                            # 在当前目录创建 .skill-registry/config.yaml

# 全局初始化
init -g                         # 使用默认路径
init -g --path <path>           # 使用自定义路径
```

---

### Skill 命令

```bash
# 项目级（默认）
skill add <source>              # 添加 Skill 到项目
skill list                      # 列出项目 Skills
skill remove <skill>            # 从项目移除
skill update                    # 更新项目 Skills

# 全局级（需要 -g）
skill add -g <source>           # 注册到全局 registry
skill list -g                   # 列出全局 Skills
skill remove -g <skill>         # 从全局删除
skill update -g [name]          # 更新全局 Skill(s)
```

---

### Target 命令

```bash
# 项目级（默认）
target list                     # 列出项目 Targets
target add <name>               # 添加 Target 到项目
target remove <name>            # 删除项目显式配置，仍可能被自动探测；停止拉取请在插件中停用或注释目标
target <name> add <skills...>    # 向 Target 独立列表添加一个或多个技能
target <name> remove <skills...> # 从 Target 独立列表移除一个或多个技能
target <name> clear              # 删除独立列表，恢复继承项目 Skills
target <name> alias set <skill> <entry> # 设置或更新入口别名，含空格时加引号
target <name> alias remove <skill>      # 删除别名，恢复使用 Registry ID
target <name> alias list                # 列出有效别名及配置来源
target <name> alias get <skill>         # 查询别名，未配置时显示 Registry ID

# 全局级（需要 -g）
target list -g                  # 列出全局预设
target add -g <name>            # 添加全局预设
target remove -g <name>         # 删除全局预设
target restore -g [name]        # 恢复默认预设
target default -g <name>        # 设置默认 Target
```

---

### Group 命令

```bash
# 项目级（默认）
group list                      # 列出项目 Groups
group add <group>               # 添加 Group 到项目
group remove <group>            # 从项目移除

# 全局级（需要 -g）
group list -g                   # 列出全局 Groups
group add -g <name>             # 创建全局 Group
group remove -g <name>          # 删除全局 Group
group skill add -g <group> <skill>      # 添加 Skill 到 Group
group skill remove -g <group> <skill>   # 从 Group 移除 Skill
```

---

### 核心操作

```bash
pull                            # 拉取 Skills 到 Targets
show                            # 显示项目配置
status                          # 显示完整状态（项目 + 全局）
```

---

### 全局配置

```bash
global show                     # 显示全局配置
global set-path <path>          # 设置自定义 registry 路径
global reset-path               # 重置 registry 路径
global edit                     # 编辑全局配置文件
```

---

## 使用示例

### 示例 1：管理全局 Skills

```bash
# 1. 初始化全局配置
skill-registry init -g

# 2. 注册 Skills
skill-registry skill add -g git+https://github.com/user/skills.git#pua
skill-registry skill add -g /path/to/local/handoff

# 3. 在家目录初始化
cd ~
skill-registry init

# 4. 添加全局 Skills
skill-registry skill add pua
skill-registry skill add handoff

# 5. 拉取
skill-registry pull

# 结果：~/.claude/skills/pua, ~/.claude/skills/handoff
```

---

### 示例 2：多智能体项目

```bash
# 1. 初始化项目
cd my-project
skill-registry init

# 2. 添加已注册的 Skills
skill-registry skill add drawio
skill-registry skill add pua

# 3. Targets 自动检测（无需手动添加）
# .claude/ 存在 → claude-code target 自动启用
# .cursor/ 存在 → cursor target 自动启用

# 4. 拉取
skill-registry pull

# 结果：所有 Skills 同步到所有 Targets
```

---

### 示例 3：使用 Group

```bash
# 1. 创建全局 Group
skill-registry group add -g web-dev
skill-registry group skill add -g web-dev drawio
skill-registry group skill add -g web-dev theme-factory

# 2. 应用到项目
cd my-project
skill-registry group add web-dev

# 3. 拉取
skill-registry pull

# 结果：Group 中的所有 Skills 都被拉取
```

---

### 示例 4：恢复误删的 Target

```bash
# 1. 误删预设
skill-registry target remove -g claude-code

# 2. 恢复
skill-registry target restore -g claude-code

# 或恢复所有
skill-registry target restore -g
```

---

### 示例 5：添加新的智能体

```bash
# 1. 在全局添加新 Target
skill-registry target add -g windsurf --path .windsurf/rules

# 2. 项目中自动检测
# 创建 .windsurf/ 目录
mkdir -p .windsurf

# 3. 拉取
skill-registry pull

# 所有 Skills 自动拉取到新的 windsurf target
```

---

## 配置文件

### 全局配置（~/.skill-registry/global.yaml）

```yaml
# 预定义智能体
defaults:
  targets:
    claude-code:
      path: .claude/skills
      description: Claude Code CLI
    cursor:
      path: .cursor/rules
      description: Cursor IDE

# 全局 Groups
groups:
  web-dev:
    skills: [drawio, theme-factory]

# 全局设置
settings:
  default_target: claude-code

# 可选：自定义 skills 存储路径
# registry:
#   path: /custom/path/to/skills
```

---

### 项目配置（.skill-registry/config.yaml）

```yaml
# 项目 Skills
skills:
  - drawio
  - pua

# 项目 Targets（可选）
targets:
  claude-code: {}
  cursor: {}
```

Target 未配置 `skills` 时，继承项目顶层的 `skills`。配置 `targets.<name>.skills` 后，使用该列表完整覆盖项目列表：

```yaml
skills: [drawio, pua]

targets:
  claude-code: {}          # 继承 [drawio, pua]
  codex:
    skills: [handoff]      # 只拉取 handoff，可引用项目列表之外的已注册技能
  cursor:
    skills: []            # 不拉取任何技能
```

- 独立列表不与项目列表合并；项目新增技能不会进入已配置独立列表的 Target。
- 预设 Target 按字段继承全局定义，因此只写 `skills` 即可，无需重复填写 `path`；自定义 Target 仍需指定路径。
- 删除 Target 的 `skills` 字段可恢复继承；`skills: null` 等非字符串列表配置会报错。
- `pull` 仍然只新增链接，缩小列表或设置空列表不会删除以前部署的技能。
- `skill add/remove/list` 管理项目默认列表；`target list`、`show`、`status` 显示各 Target 的实际拉取列表。
- 项目级 `skill update` 更新各 Target 实际选择的技能并集，包括仅出现在独立列表中的技能。

Target 可通过 `aliases` 保留原有的入口目录名，键仍是中央 Registry ID。CLI 和 uTools 插件使用相同映射；例如中央 `aihot` 在 WorkBuddy 中继续使用 `AI HOT`：

```yaml
targets:
  workbuddy:
    path: ~/.workbuddy/skills
    skills: [aihot]
    aliases:
      aihot: AI HOT
```

别名只允许单个目录名，拒绝路径跳转和同一目标内的重复入口名。`pull` 还会在创建任何目录或链接前，解析绝对／相对路径与已有父目录软链，检查所有目标的最终入口：不同 Skill 争用同一位置时报错，入口名的大小写和 Unicode 等价形式也会检查；同一 Skill 可以由多个目标共享同一入口。已有实体、其他软链及失效软链均保留；`pull` 不执行首次目录接管。

通过以下命令管理工作区 Target 的别名（不支持 `-g`）：

```bash
skill-registry target workbuddy alias set aihot "AI HOT"
skill-registry target workbuddy alias list
skill-registry target workbuddy alias get aihot
skill-registry target workbuddy alias remove aihot
```

- Target 必须已在工作区中显式配置、自动探测、作为默认目标兜底，或以注释保留；仅有全局预设时需先 `target add <name>`。
- `set` 设置或更新映射，Skill 需已注册；允许为尚未选入清单的 Skill 预设别名。设置相同的有效映射不改写文件。
- `remove` 删除映射，不删除 Skill；未配置时会报错且不修改文件。中央源已删除的旧映射仍可查询或删除。`get` 在没有映射时返回 Registry ID。
- 未配置本地 `aliases` 时，整个映射继承自全局预设。首次修改会复制有效映射，保留其他别名；删除最后一条后保留 `aliases: {}`，避免重新继承全局别名。`list` 和 `get` 展示配置来源，且不会写入配置。
- 写入前检查有效清单内的重复入口及启用目标之间的最终路径冲突；失败时不保存。修改保留目标启停状态、暂停的自定义清单、单项技能注释和其他字段。
- 命令仅保存工作区配置，不改变路径或技能清单，也不创建目录、移动或删除已有链接。随后运行 `skill-registry pull` 部署新入口，旧入口仍保留。

也可以通过命令设置工作区 Target 的技能列表，包括已停用的 Target（技能需已注册到全局 registry）：

```bash
skill-registry target codex add handoff research
skill-registry target codex remove handoff
skill-registry target codex clear              # 删除独立配置，恢复项目默认列表
```

`add` 向已有独立列表追加技能并去重；首次添加时从空的独立列表开始，只包含明确添加的技能。
`add` 和 `remove` 都至少需要一个技能名称。
`remove` 只操作独立列表，指定项不在列表中时整次操作报错，不修改配置；移除最后一个技能会保留 `skills: []`。
`clear` 删除整个 `skills` 字段并保留 Target 的其他配置；已经继承默认列表时再次执行也不会改变配置。

Target 的启停由上层插件或手动注释 / 取消注释整个配置块完成。CLI 不提供 `target enable`、`target disable` 命令，也不导出目标启停 API。主程序负责读取并保留这些注释，不新增启停字段。

停用示例：

```yaml
skills: [research, handoff]

targets:
  # codex:
  #   skills: [research]
```

- 注释目标仍会被列出，但不参与自动探测和默认兜底；取消注释后恢复原配置。只有明确、完整且唯一的目标注释块会被识别，歧义配置会报错。
- 目标启停只读取目标块的注释状态，不识别 `enable` / `enabled` 字段，也不提供旧字段校验或迁移。
- 插件启停只增加或移除目标块的外层注释，保留路径、描述、未知字段及清单中的内部注释。
- 项目配置保存保留注释：插件暂停的自定义清单和单项技能不会因 CLI 增删其他配置而丢失。全部技能被注释时保留 `skills: []`，避免继承默认清单。
- 编辑停用 Target 的技能列表或执行 `clear` 都不会启用它。
- `target list`、`show`、`status` 同时展示启用和停用的目标；全部停用时 `pull` 成功结束且不新增任何链接。
- 停用只停止后续拉取，已经部署的技能链接仍然保留。

---

## 错误处理

### 未初始化全局配置

```bash
$ skill-registry skill list -g

Error: Global skill-registry not initialized.

Run: skill-registry init -g
Or: skill-registry init -g --path <custom-path>
```

### 非项目目录

```bash
$ skill-registry skill add my-skill

Error: Not a skill-registry project.

Options:
  1. Initialize: skill-registry init
  2. Use global: skill-registry <command> -g
```

---

## 设计文档

详细的设计文档请参阅：[docs/README.md](./docs/README.md)

---

## 许可证

MIT License

---

## 贡献

欢迎提交 Issue 和 Pull Request！

---

## 联系方式

- GitHub: [skill-registry](https://github.com/user/skill-registry)
- 文档: [https://skill-registry.dev](https://skill-registry.dev)
