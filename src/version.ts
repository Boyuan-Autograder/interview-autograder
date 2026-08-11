// 跨命令的版本号解析与语义化比较。
// 各命令行工具的 `--version` 输出格式不一，统一从中提取主.次.补版本：
//   git --version   -> "git version 2.39.0"
//   python3 --version -> "Python 3.11.5"
//   node --version  -> "v20.10.0"
export type Version = [number, number, number];

// 从任意输出文本中提取第一个 x.y.z 三元组；找不到返回 null。
export function parseVersion(output: string): Version | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(output);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

// 语义化比较 actual >= minimum。null（无法解析/未安装）视为不达标。
export function versionGte(actual: Version | null, minimum: Version): boolean {
  if (!actual) return false;
  for (let i = 0; i < 3; i++) {
    if (actual[i] < minimum[i]) return false;
    if (actual[i] > minimum[i]) return true;
  }
  return true; // 相等
}