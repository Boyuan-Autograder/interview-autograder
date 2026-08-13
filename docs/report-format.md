# 报告单格式契约(跨仓库冻结版)

> 本文档是工具仓(`Boyuan-Autograder/interview-autograder`)与官网后端(Spring Boot / Java 17)之间的**跨仓库契约**。
> 官网侧**不 shell-out npm 包**,按本文档 + [测试向量](./test-vectors.json)+ [JSON Schema](./report.schema.json)用 JDK 原生 crypto 自行实现解密与解析。
> 格式变更纪律见 §6;本契约的决策背景见 [ADR-0001](./adr/0001-report-format-contract.md)。

## 1. 概览

**报告单(Report)** = 单个加密文件 `autograding_report.json`。文件内容是 AES-256-GCM 加密的 JSON 信封(密文信封),明文是 JSON 格式的得分报告。

- 加密: `grade` 命令在候选人本地生成。
- 解密展示: Actions 跑 `decrypt` 输出 Job Summary;官网后端用 Java 自行解密同一份文件,两边验同一份数据。

## 2. 密文信封

信封是 JSON 对象,四个字段:

| 字段 | 编码 | 长度/取值 | 说明 |
| --- | --- | --- | --- |
| `algorithm` | string | 固定 `"aes-256-gcm"` | 加密算法标识 |
| `iv` | base64 | 12 字节 | GCM nonce,每次加密随机生成 |
| `ciphertext` | base64 | 变长 | AES-256-GCM 密文,不含 tag |
| `tag` | base64 | 16 字节 | GCM authTag,独立字段(非密文前缀/后缀) |

- **无 AAD**、无其它包装;明文 = UTF-8 JSON 字符串。
- **IV 每次随机**:同一明文两次加密结果必然不同,因此不能用"重加密比对"做验证,验证只走**解密方向**(见 §5)。
- 解出明文后,认证失败(GCM tag 校验不过)即视为数据损坏/被篡改。

信件形状示例:

```json
{
  "algorithm": "aes-256-gcm",
  "iv": "…(12 字节 base64)…",
  "ciphertext": "…(base64)…",
  "tag": "…(16 字节 base64)…"
}
```

## 3. 密钥

- **默认密钥** = `SHA-256(base64 解码 "WW91cktleUlzMTZCeXRlcw==")`,即 `sha256("YourKeyIs16Bytes")`,得到 32 字节满足 AES-256。
- **覆盖**:环境变量 `AUTOGRADING_SECRET`(base64 值)可覆盖默认密钥;官网侧从环境变量注入同一密钥。
- 密钥随工具分发、公开,凭**荣誉系统**生效(与旧系统一致,不加强防作弊)。

## 4. 明文 schema

解密后的明文 Report,当前权威结构为 **task1–task5 / 总分 500**(task5 于 2026-08-11 上线,总分 400→500;issue #7 正文的 "4 task × 100" 是旧版,以下表为准)。

### 4.1 必填字段与类型(A 级,官网严格校验)

| 字段 | 类型 | 必填 | 范围/取值 |
| --- | --- | --- | --- |
| `author` | string | 是 | grade 时取 `git config user.name`,缺失/失败 → `"unknown"`,非空 |
| `timestamp` | string | 是 | ISO-8601 UTC(grade 生成时刻) |
| `tasks` | object | 是 | 键 `task1`–`task5` 各一个 TaskResult,全部必含 |
| `tasks[*].score` | number | 是 | 0–100 |
| `tasks[*].max_score` | number | 是 | 固定 100 |
| `tasks[*].test_results` | array | 是 | 非空;元素 `{ name: string, passed: boolean, points: number }`,`points` ≥ 0 |
| `total_score` | number | 是 | 0–500 |

机器可读版本见 [`report.schema.json`](./report.schema.json)(JSON Schema draft-07)。注意 draft-07 的 `format` 仅作注解,Java 侧应自行解析 `timestamp` 做合法校验。

**校验失败语义(建议默认,最终由官网侧定夺)**:拒绝入库 + 记录日志,不让异常数据静默污染榜单。

### 4.2 不变量(B 级,grade 保证,不建议校验)

以下由 grade 逻辑保证,官网**不必**校验(避免把工具仓的 bug 变成官网的拒绝率):

- `total_score = Σ tasks[*].score`
- 各 task `max_score` 均为 100
- `timestamp` 为 ISO-8601 UTC(`new Date().toISOString()` 格式)
- `author` 语义 = **报告作者**,即候选人的 `git config user.name`

## 5. 测试向量

文件 [`test-vectors.json`](./test-vectors.json) 冻结两组向量,供 Java 实现做字节级交叉验证:

| 向量 | 密钥路径 | 明文 | 用途 |
| --- | --- | --- | --- |
| `default-key-full-report-v1` | 默认(§3) | 完整 5-task 报告(总分 500) | 信封 + 解析器端到端验证 |
| `env-key-minimal-v1` | `AUTOGRADING_SECRET`(`secret_b64` 字段) | 最小明文 | env 覆盖密钥路径两端一致 |

**冻结语义**:向量由当前实现**一次性生成后锁定**;因 IV 随机,重加密结果不会与向量一致(设计如此,不是 bug)。验证方式只有一个方向:**读向量的 `payload` + 对应密钥 → 解密 → 断言明文与 `plaintext` 严格相等**。工具仓侧的同款回归测试在 `test/crypto.test.js`(防漂移测试,ADR-0001 配套):信封格式任何改动都会令它变红。

## 6. 变更纪律

本契约是跨仓库的:报告单格式、密钥派生、明文结构任一变更,必须**同步**:

1. 更新本文档;
2. 更新 `report.schema.json`(如涉明文结构);
3. 重新生成/更新 `test-vectors.json` 并更新防漂移测试的保护范围;
4. 在 [issue #7](https://github.com/Boyuan-Autograder/interview-autograder/issues/7) 留痕,通知官网侧同步(破坏性变更会使历史报告单无法解密,需跨仓协调上线)。

## 7. 术语

- **提交身份** — GitHub 登录名(`github.actor`),候选人改不了的账号身份;官网 POST 载荷中的 `github_username` 即提交身份,榜单按它归属。
- **报告作者** — 报告单明文 `author`(`git config user.name`,候选人自填,可为真名/昵称)。
- 两者都会入库,不得混用。