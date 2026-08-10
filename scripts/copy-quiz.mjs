// 构建时把 quiz.json 数据文件复制到 dist。
// tsc 只复制被 import 的 JSON；task3.ts 改为运行时 readFileSync 后需手动拷贝。
import { cpSync } from "node:fs";

const root = new URL("../", import.meta.url);
cpSync(new URL("src/quiz.json", root), new URL("dist/quiz.json", root));