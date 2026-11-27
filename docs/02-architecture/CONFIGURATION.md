# Skill Router - 配置文件设计

> 配置文件结构、规则和使用方法

---

## 📁 配置文件位置

```
~/.skill-registry/
├── global.yaml          # 全局配置
├── config.yaml          # 家目录项目配置
├── registry.db          # Skill 注册表数据库
└── skills/              # Skill 缓存目录

~/my-project/
└── .skill-registry/
    └── config.yaml      # 项目配置
```

---

## 一、全局配置文件 (global.yaml)

### 文件位置
```
~/.skill-registry/global.yaml
```

### 配置结构

```yaml
# ===== 全局预定义 Targets =====
# 定义所有可用的智能体及其默认路径
# 项目自动继承，无需显式声明
defaults:
  targets:
    # Claude Code
    claude-code:
      description: "Claude Code CLI"
      path: .claude/skills
    
    # Claude Code (家目录)
    claude-code-home:
      description: "Claude Code (home)"
      path: ~/.claude/skills
    
    # Cursor IDE
    cursor:
      description: "Cursor IDE"
      path: .cursor/rules
    
    # OpenAI Codex CLI
    codex:
      description: "OpenAI Codex CLI"
      path: .codex/skills
    
    # Kiro Steering
    kiro-steering:
      description: "Kiro Steering"
      path: .kiro/steering
    
    # Windsurf IDE
    windsurf:
      description: "Windsurf IDE"
      path: .windsurf/rules
    
    # 用户自定义智能体
    my-agent:
      description: "My Custom Agent"
      path: .my-agent/skills

# ===== 全局 Skill Groups =====
# 批量添加 Skills 的快捷方式
# 作用：在项目中快速添加一组相关 Skills
groups:
  web-dev:
    description: "Web development essentials"
    skills:
      - drawio
      - theme-factory
      - code-review
  
  productivity:
    description: "AI productivity"
    skills:
      - pua
      - handoff
      - research

# ===== 全局设置 =====
settings:
  # 默认 Target（项目未声明 targets 时自动使用）
  default_target: claude-code
```

### 字段说明

#### `defaults.targets`

预定义的智能体目录，所有项目自动继承。

| 字段 | 类型 | 必需 | 说明 |
|------|------|------|------|
| `<name>` | string | - | Target 名称（键） |
| `description` | string | 否 | 智能体描述 |
| `path` | string | 是 | Skill 存放路径 |

**路径格式**：
- 相对路径：`.claude/skills` → 相对于项目目录
- 家目录：`~/.claude/skills` → 相对于用户家目录
- 绝对路径：`/opt/skills` → 直接使用

---

#### `groups`

全局 Skill Groups，批量添加工具。

| 字段 | 类型 | 必需 | 说明 |
|------|------|------|------|
| `<name>` | string | - | Group 名称（键） |
| `description` | string | 否 | Group 描述 |
| `skills` | array | 是 | Group 包含的 Skills |

---

#### `settings`

全局设置。

| 字段 | 类型 | 必需 | 说明 |
|------|------|------|------|
| `default_target` | string | 是 | 默认 Target 名称 |

---

## 二、项目配置文件 (config.yaml)

### 文件位置

- **家目录项目**: `~/.skill-registry/config.yaml`
- **普通项目**: `<project-root>/.skill-registry/config.yaml`

---

### 配置格式

#### 形式 1：最简形式（使用默认）

```yaml
# 项目只声明 Skills
# 自动探测 Target；未探测到时使用 global.yaml 中的 settings.default_target

skills:
  - drawio
  - pua
  - handoff
```

**适用场景**：
- 单一智能体项目
- 使用全局默认 target
- 最简化配置

---

#### 形式 2：多智能体项目

```yaml
# 显式声明要使用的 targets
# 使用全局预定义的路径

targets:
  claude-code: {}
  cursor: {}
  codex: {}

skills:
  - drawio
  - theme-factory
  - pua
```

**适用场景**：
- 多智能体项目
- 使用全局预定义的 targets
- 所有智能体使用相同 Skills

---

#### 形式 3：自定义项目

```yaml
# 混合使用全局预定义和自定义

targets:
  # 使用全局预定义
  claude-code: {}
  
  # 使用全局预定义
  cursor: {}
  
  # 覆盖全局的路径
  codex:
    path: .codex/skills-custom
    description: "Codex with custom path"
  
  # 项目自定义智能体
  my-custom-agent:
    path: .my-agent/skills
    description: "My Custom Agent"

skills:
  - drawio
  - theme-factory
  - pua
```

**适用场景**：
- 需要自定义路径
- 需要自定义智能体
- 灵活定制

---

### 字段说明

#### 为 Target 单独配置 Skills

```yaml
skills: [drawio, pua]

targets:
  claude-code: {}         # 继承项目列表
  codex:
    skills: [handoff]     # 完整覆盖，不与项目列表合并
  cursor:
    skills: []           # 不拉取任何技能
```

独立列表可以引用项目默认列表之外、已注册在全局 registry 中的技能。
不配置 `skills` 字段时继承项目列表；显式空列表不会回退，`null`、字符串或包含非字符串/空白名称的列表会报错。
项目默认列表仍需声明，没有共用技能时设置为 `skills: []`。
独立列表只影响后续新增链接，不会删除已经部署的技能。

命令行设置方式：

```bash
skill-registry target codex add handoff research
skill-registry target codex remove handoff research
skill-registry target codex clear   # 删除独立列表，恢复继承
```

`add` 增量添加并去重；没有独立列表时从空列表开始，不复制项目默认列表。
`remove` 仅移除自定义列表中的指定项，移除最后一项后仍保留 `skills: []`。
添加和移除都至少需要一个技能名称，且先校验所有指定项再保存，校验失败不修改配置。
没有独立列表时执行 `remove` 会报错；技能已从 registry 注销时仍可从独立列表中移除。
`clear` 不接受技能参数，只删除 Target 的 `skills` 字段，保留路径和描述等配置；重复执行不会改变配置。

技能列表命令作用于项目中已显式配置（包括已停用）、自动探测或兜底启用的 Target，编辑列表不会改变启用状态。
未启用的预设可先通过 `target add <name>` 添加。
`skill add/remove/list` 继续管理项目默认列表；查看每个 Target 的实际列表使用 `target list`、`show` 或 `status`。
项目级 `skill update` 更新各 Target 实际选择的技能并集，包括 Target 专属技能。

#### `targets`（可选）

项目级 Targets 定义。

目标启停由插件或手动注释 / 取消注释完整目标块完成，CLI 不提供启停命令或公开启停 API。主程序识别并保留注释目标，排除它们的自动探测和默认兜底；全部目标停用时拉取正常结束且不创建链接。

```yaml
targets: {}
  # codex:
  #   skills: [handoff]
```

目标块恢复时只移除外层注释，内部独立清单和单项技能的注释状态保留。
目标配置没有 `enable` / `enabled` 启停字段；不读取、不校验、不迁移旧字段，启停只依据注释。
`target list`、`show`、`status` 仍标注停用目标；`target remove` 只删除显式配置，停止后续拉取应在插件停用或注释该目标。

| 字段 | 类型 | 必需 | 说明 |
|------|------|------|------|
| `<name>` | string | - | Target 名称（键） |
| `path` | string | 否 | 自定义路径（不指定则使用全局预定义） |
| `description` | string | 否 | Target 描述 |
| `skills` | string[] | 否 | Target 独立技能列表；省略则继承项目列表，`[]` 表示不拉取 |

**继承规则**：
- 如果不指定 `path`，使用全局预定义
- 如果指定 `path`，覆盖全局预定义
- 启用的 Target 如果全局不存在，必须指定 `path`；停用记录可不含路径
- 各字段独立继承；只覆盖 `skills` 或 `description` 时仍保留预设路径

---

#### `skills`（必需）

项目默认的 Skills，供没有独立列表的 Target 使用。

| 字段 | 类型 | 必需 | 说明 |
|------|------|------|------|
| `<name>` | string | - | Skill 名称 |

**关键点**：
- ✅ Skills 只需声明名称
- ❌ 不支持 `targets` 字段
- ✅ Target 默认继承项目 Skills，可通过 `targets.<name>.skills` 完整覆盖

---

## 三、配置继承逻辑

### Target 解析优先级

```
项目显式 Targets ∪ 自动探测的全局预设 Targets
    ↓
同名 Target 的项目字段覆盖全局预设字段
    ↓
并集为空时，使用全局 settings.default_target
    ↓
排除注释目标；全部停用时不重新兜底
    ↓
每个 Target 使用自己的 skills；未配置时使用项目 skills
```

全部停用时 `pull` 显示没有启用目标，成功结束且不写入任何目标目录。
启停不会删除已有链接；重新启用会继续使用保留的路径与技能列表。

---

### Target 路径解析

```
项目 targets 配置
    ↓
检查是否有 path 字段
    ↓
┌────────────────┬────────────────┐
│ 有 path        │ 无 path        │
├────────────────┼────────────────┤
│ 使用项目的     │ 使用全局       │
│ 自定义路径     │ 预定义路径     │
└────────────────┴────────────────┘
```

---

### 示例解析

**项目配置**：
```yaml
targets:
  claude-code: {}
  cursor:
    path: .cursor/rules-custom
  my-agent:
    path: .my-agent/skills
```

**解析结果**：
```yaml
claude-code:
  path: .claude/skills  # 来自全局预定义

cursor:
  path: .cursor/rules-custom  # 来自项目自定义

my-agent:
  path: .my-agent/skills  # 来自项目自定义
```

---

## 四、完整示例

### 示例 1：家目录项目

```yaml
# ~/.skill-registry/config.yaml

# 家目录使用特殊的 target
targets:
  claude-code-home: {}

# 全局 Skills
skills:
  - pua
  - handoff
  - research
```

---

### 示例 2：简单项目

```yaml
# ~/my-simple-project/.skill-registry/config.yaml

# 不定义 targets，使用全局默认
skills:
  - drawio
  - pua
```

**行为**：自动使用 `claude-code` target

---

### 示例 3：多智能体项目

```yaml
# ~/my-multi-agent-project/.skill-registry/config.yaml

targets:
  claude-code: {}
  cursor: {}
  codex: {}

skills:
  - drawio
  - theme-factory
  - pua
```

**行为**：同步到 3 个 targets

---

### 示例 4：自定义项目

```yaml
# ~/my-custom-project/.skill-registry/config.yaml

targets:
  # 全局预定义
  claude-code: {}
  
  # 自定义路径
  cursor:
    path: .cursor/rules-special
  
  # 自定义智能体
  my-agent:
    path: .my-agent/skills

skills:
  - drawio
  - theme-factory
  - pua
```

---

## 五、配置操作命令

### 全局配置操作

```bash
# 查看全局配置
skill-registry global show

# 添加全局 Target
skill-registry target add windsurf --path .windsurf/rules

# 删除全局 Target
skill-registry target remove windsurf

# 编辑全局配置
skill-registry global edit
```

---

### 项目配置操作

```bash
# 查看项目配置
skill-registry project show

# 添加 Skill
skill-registry project add drawio

# 移除 Skill
skill-registry project remove drawio

# 添加 Target
skill-registry project target add cursor

# 移除 Target
skill-registry project target remove cursor
```

---

## 六、配置验证

### 必需字段检查

**global.yaml**:
- ✅ `defaults.targets` 必需
- ✅ `settings.default_target` 必需

**config.yaml**:
- ✅ `skills` 必需
- ⚠️ `targets` 可选

---

### 一致性检查

- Target 名称在全局预定义中存在（如果项目未指定 path）
- Skill 名称在注册表中存在
- 路径格式正确

---

## 七、配置迁移

### 从旧版本迁移

如果存在旧版本的配置文件，提供迁移工具：

```bash
skill-registry config migrate
```

---

## 八、配置最佳实践

### 1. 全局配置

- ✅ 预定义所有可能使用的智能体
- ✅ 设置合理的 default_target
- ✅ 创建常用的 Skill Groups

---

### 2. 项目配置

- ✅ 简单项目使用默认 target
- ✅ 多智能体项目显式声明 targets
- ✅ 只在需要时自定义路径

---

### 3. 管理建议

- ✅ 使用版本控制管理项目配置
- ✅ 定期更新全局 Targets
- ✅ 合理组织 Skill Groups

---

最后更新：2026-09-08
