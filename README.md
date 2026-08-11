# interview-autograder

本地评测 + 报告解密工具，面试评测系统（`autograding`）的 npm 工具仓。单包双角色：

- **`autograding grade`** —— 候选人本地运行，跑五个 task 的环境检查，把得分加密成报告单 `autograding_report.json`。
- **`autograding decrypt <report>`** —— 云端 Actions 运行，解密报告单，输出 Markdown 得分面板。

配对的模板仓 [`Boyuan-Autograder/interview-autograding-template`](https://github.com/Boyuan-Autograder/interview-autograding-template) 负责分发与展示（候选人 "Use this template" 派生 → 在仓库目录内跑 grade → push 触发 Actions 解密展示）。本工具通过 `github:` 依赖被模板仓引用安装，**不发布到 npmjs.com**。

## 快速使用

候选人（在模板仓内，工具已安装）：

```bash
npx autograding grade
# 交互式逐题作答 task3 的 15 道 quiz，生成加密报告单 autograding_report.json
npx autograding grade --answers B,D,B,B,C,C,B,C,B,D,C,D,C,B,C
# 非交互：答案用逗号分隔一次性传入（同 AUTOGRADING_ANSWERS 环境变量 / quiz-answers.txt 文件）
npx autograding decrypt autograding_report.json
# 终端打印 Markdown 得分面板
```

开发者（克隆本仓）：

```bash
npm install
npm run build
npx autograding grade    # 在任意目录跑，task4 会在当前工作目录找 Makefile
```

## 命令

| 命令 | 作用 |
| --- | --- |
| `autograding grade [--answers A,B,C,...]` | 跑五个 task 的环境检查，生成加密报告单 `autograding_report.json` |
| `autograding decrypt <path>` | 解密报告单，打印 Markdown（也用于写入 `$GITHUB_STEP_SUMMARY`） |

task3 的 15 道 quiz 答案来源按优先级：`--answers` 参数 / `AUTOGRADING_ANSWERS` 环境变量 / 仓库根目录 `quiz-answers.txt`（逗号或空白分隔的 A-D，可含换行）→ 交互式终端逐题作答。非交互环境（CI/管道）且未提供外部答案时，quiz 记 0 分并打印一行提示，**不会阻塞或挂起**。

grade 始终在候选人本机运行：task1-3 检查的是候选人的机器环境（OS/git/python3/node/SSH/Docker/Compose），在云端 runner 上跑没有意义；task4 检查候选人在 `task4/` 子目录写的 Makefile；task5 检查候选人在本地派生仓内做的 git 分支/提交/合并。decrypt 只负责解密展示，不参与评测。

## 报告单结构

`autograding_report.json` 是 AES-256-GCM 加密的 JSON，解密后：

```json
{
  "author": "git config user.name 取值",
  "timestamp": "grade 运行时刻",
  "tasks": {
    "task1": {
      "score": 0,
      "max_score": 100,
      "test_results": [{ "name": "Environment Check", "passed": true, "points": 30 }]
    }
  },
  "total_score": 0
}
```

## 五个 task 与计分（满分 500）

| task | 检查内容 | 满分 |
| --- | --- | --- |
| task1 | OS/WSL 环境、Git≥2.30、Python≥3.10、Node≥20、SSH 密钥配置 | 100 |
| task2 | Docker 已装、服务运行、用户权限、hello-world、Compose 已装、候选人手动 up 后 grader 验证 nginx 可达 | 100 |
| task3 | 容器内文件操作（目录/文件/内容/复制/tar 打包）+ 15 道 quiz | 100 |
| task4 | Makefile：make 生成 zip、zip 含全部文件、make clean（工作区在 task4/） | 100 |
| task5 | Git：分支创建、提交、合并验证（task5-git 分支修 greet.sh 合回 main） | 100 |

task3 的 quiz 题目存在 `src/quiz.json`（15 题，Q1-5 各 4 分、Q6-15 各 3 分），grade 时逐题判分，作答方式见上文「命令」。

## 密钥与安全

密钥随工具分发、公开（默认值派生自旧系统 `etc/config`），凭荣誉系统生效——候选人能改模板仓 workflow 但只得假分，不影响权威收集路径（官网服务器用同一份报告单解密）。需要换密钥时用环境变量 `AUTOGRADING_SECRET`（base64）覆盖。

## 开发

```bash
npm run build      # tsc + 复制 quiz.json 到 dist
npm run typecheck  # tsc --noEmit
npm test           # build 后跑 CLI 黑盒测试
```

测试是 CLI 黑盒：跑在 `dist/` 产物上，测外部可观察行为（grade 产出 → decrypt 消费的对称性、各 task 的 pass/fail），用 mock 的 docker/make/git/node 等命令，不依赖真实环境（task5 的 git 夹具用本机真 git）。