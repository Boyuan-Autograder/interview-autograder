export interface TestResult {
  name: string;
  passed: boolean;
  points: number;
}

export interface TaskResult {
  score: number;
  max_score: number;
  test_results: TestResult[];
}

export interface Report {
  author: string;
  timestamp: string;
  tasks: Record<string, TaskResult>;
  total_score: number;
}

// 任务模块的标准接口：任务注册表约定每个 task 实现这个接口，
// grade 动态收集所有任务运行。
export interface GradingTask {
  id: string;
  maxScore: number;
  run(): TaskResult;
}

// task3 的 quiz 选择题（数据结构与旧仓库 questions.qmd 一致）。
export interface QuizQuestion {
  question: string;
  options: Record<string, string>;
  answer: string;
}