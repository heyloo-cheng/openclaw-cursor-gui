/**
 * OpenClaw Cursor Scheduler v2.0
 * 
 * 使用 Cursor CLI (agent) 进行任务调度的实现
 * 
 * 架构：
 * 1. HTTP API - 接收 OpenClaw 任务
 * 2. 任务队列 - 管理待执行任务
 * 3. Agent 执行器 - 调用 `agent` CLI 执行任务
 * 4. 通知模块 - 飞书通知 + 结果保存
 */

import express from "express";
import { spawn, exec } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";
import os from "os";

const execAsync = promisify(exec);

// ============================================
// 配置
// ============================================

const CONFIG = {
  // 结果目录
  RESULT_DIR: path.join(os.homedir(), ".openclaw/workspace/data/cursor-results"),
  
  // Agent CLI 路径
  AGENT_PATH: process.env.AGENT_PATH || "/Users/boton/.local/bin/agent",
  
  // 默认工作目录
  DEFAULT_WORKDIR: process.env.DEFAULT_WORKDIR || "/Users/boton/.openclaw/workspace",
  
  // 默认超时（秒）
  DEFAULT_TIMEOUT: 300,
  
  // 最大并发任务数
  MAX_CONCURRENT_TASKS: 3,
};

// ============================================
// 类型定义
// ============================================

interface TaskPayload {
  description?: string;
  prompt?: string;
  files?: string[];
  focus?: string;
  workdir?: string;
  callbackUrl?: string;
  [key: string]: any;
}

interface Task {
  id: string;
  type: string;
  payload: TaskPayload;
  status: "pending" | "processing" | "completed" | "failed";
  result?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  feishuTarget?: string;
  workdir?: string;
  source?: "feishu" | "cli" | "api";
  timeout?: number;
}

interface TaskResult {
  taskId: string;
  success: boolean;
  result?: string;
  error?: string;
  timestamp: string;
  duration?: number;
}

// ============================================
// 任务队列
// ============================================

class TaskQueue {
  private queue: Task[] = [];
  private processing: Set<string> = new Set();
  private maxConcurrent: number;

  constructor(maxConcurrent: number = CONFIG.MAX_CONCURRENT_TASKS) {
    this.maxConcurrent = maxConcurrent;
  }

  add(task: Task): void {
    this.queue.push(task);
  }

  getPending(): Task[] {
    return this.queue.filter((t) => t.status === "pending");
  }

  getProcessing(): Task[] {
    return this.queue.filter((t) => t.status === "processing");
  }

  canProcess(): boolean {
    return this.processing.size < this.maxConcurrent;
  }

  markProcessing(taskId: string): void {
    this.processing.add(taskId);
  }

  markDone(taskId: string): void {
    this.processing.delete(taskId);
  }

  find(taskId: string): Task | undefined {
    return this.queue.find((t) => t.id === taskId);
  }

  update(taskId: string, updates: Partial<Task>): void {
    const task = this.find(taskId);
    if (task) {
      Object.assign(task, updates);
    }
  }

  getAll(): Task[] {
    return [...this.queue];
  }

  remove(taskId: string): boolean {
    const index = this.queue.findIndex((t) => t.id === taskId);
    if (index !== -1) {
      this.queue.splice(index, 1);
      return true;
    }
    return false;
  }
}

// ============================================
// Agent 执行器
// ============================================

class AgentExecutor {
  private agentPath: string;
  private workdir: string;

  constructor(agentPath?: string, workdir?: string) {
    this.agentPath = agentPath || CONFIG.AGENT_PATH;
    this.workdir = workdir || CONFIG.DEFAULT_WORKDIR;
  }

  /**
   * 执行任务
   */
  async execute(task: Task): Promise<string> {
    const workdir = task.workdir || this.workdir;
    const timeout = task.timeout || CONFIG.DEFAULT_TIMEOUT;

    // 构建 prompt
    let prompt = "";
    
    switch (task.type) {
      case "code":
        prompt = this.buildCodePrompt(task.payload);
        break;
      case "review":
        prompt = this.buildReviewPrompt(task.payload);
        break;
      case "refactor":
        prompt = this.buildRefactorPrompt(task.payload);
        break;
      case "general":
      default:
        prompt = task.payload.prompt || task.payload.description || JSON.stringify(task.payload);
    }

    console.log(`🤖 Executing task ${task.id} with prompt: ${prompt.substring(0, 100)}...`);

    // 获取模型参数
    const model = task.payload.model as string | undefined;
    const useGui = task.payload.useGui as boolean | undefined;
    
    console.log(`🖥️  GUI Mode: ${useGui ? "ON (打开 Cursor 窗口)" : "OFF (后台执行)"}`);

    // 使用 agent CLI 执行
    const result = await this.runAgent(prompt, workdir, timeout, model, useGui);
    
    return result;
  }

  /**
   * 运行 agent CLI
   * @param prompt 任务提示
   * @param workdir 工作目录
   * @param timeout 超时时间（秒）
   * @param model 模型选择
   * @param useGui 是否在 Cursor 窗口中执行（默认 false）
   */
  private async runAgent(prompt: string, workdir: string, timeout: number, model?: string, useGui?: boolean): Promise<string> {
    // 不传递模型参数，让 Cursor GUI 使用用户选择的模型
    const args = [
      "-p", prompt,
      "--force",
      "--trust",
      "--output-format", "text"
    ];
    
    // 如果指定了模型且不是 auto，则传递模型参数
    if (model && model !== "auto") {
      args.push("--model", model);
    }
    
    // 如果 useGui 为 true，使用 cloud 模式打开 Cursor 窗口
    if (useGui) {
      args.push("-c");
    }

    console.log(`📂 Running: ${this.agentPath} ${args.join(" ")}`);
    console.log(`📂 Workdir: ${workdir}`);
    console.log(`⏱️  Timeout: ${timeout}s`);

    try {
      const { stdout, stderr } = await execAsync(
        `${this.agentPath} ${args.map(a => `"${a}"`).join(" ")}`,
        {
          cwd: workdir,
          timeout: timeout * 1000,
          maxBuffer: 10 * 1024 * 1024, // 10MB buffer
        }
      );

      if (stderr) {
        console.error(`⚠️ stderr: ${stderr}`);
      }

      return stdout;
    } catch (error: any) {
      if (error.killed) {
        throw new Error(`Task timed out after ${timeout}s`);
      }
      throw error;
    }
  }

  private buildCodePrompt(payload: TaskPayload): string {
    let prompt = "📝 Task: " + (payload.description || "Implement the following task") + "\n\n";
    
    if (payload.files && payload.files.length > 0) {
      prompt += "Files to modify:\n" + payload.files.join("\n") + "\n\n";
    }
    
    if (payload.focus) {
      prompt += "Focus on: " + payload.focus + "\n\n";
    }
    
    prompt += "Please implement this task and report the result.";
    
    return prompt;
  }

  private buildReviewPrompt(payload: TaskPayload): string {
    let prompt = "🔍 Please review the following files:\n";
    
    if (payload.files) {
      prompt += payload.files.join("\n") + "\n";
    }
    
    if (payload.focus) {
      prompt += "\nFocus on: " + payload.focus + "\n";
    }
    
    prompt += "\nPlease provide a detailed review.";
    
    return prompt;
  }

  private buildRefactorPrompt(payload: TaskPayload): string {
    let prompt = "♻️ Refactor task: " + (payload.description || "Refactor the following") + "\n\n";
    
    if (payload.files) {
      prompt += "Files: " + payload.files.join(", ") + "\n";
    }
    
    if (payload.focus) {
      prompt += "\nFocus on: " + payload.focus + "\n";
    }
    
    prompt += "\nPlease refactor and report the changes.";
    
    return prompt;
  }
}

// ============================================
// 通知模块
// ============================================

class NotificationService {
  private resultDir: string;

  constructor(resultDir?: string) {
    this.resultDir = resultDir || CONFIG.RESULT_DIR;
  }

  async init(): Promise<void> {
    await fs.mkdir(this.resultDir, { recursive: true });
  }

  async saveTaskMeta(task: Task): Promise<void> {
    const meta = {
      task_name: task.id,
      feishu_target: task.feishuTarget || "",
      prompt: task.payload.description || task.payload.prompt || "",
      workdir: task.workdir || "",
      output_file: "TASK_REPORT.md",
      started_at: task.createdAt,
      completed_at: task.completedAt || null,
      status: task.status,
    };

    await fs.writeFile(
      path.join(this.resultDir, "task-meta.json"),
      JSON.stringify(meta, null, 2)
    );
  }

  async saveLatestResult(task: Task): Promise<void> {
    const result = {
      timestamp: task.updatedAt,
      task_name: task.id,
      feishu_target: task.feishuTarget || "",
      workdir: task.workdir || "",
      output: task.result || "",
      source: "cursor-scheduler-v2",
      status: task.status,
    };

    await fs.writeFile(
      path.join(this.resultDir, "latest.json"),
      JSON.stringify(result, null, 2)
    );
  }

  async sendFeishuNotification(task: Task): Promise<void> {
    if (task.source !== "feishu" || !task.feishuTarget) {
      console.log(`ℹ️  Skipping Feishu notification for task ${task.id} (source: ${task.source})`);
      return;
    }

    try {
      const summary = (task.result || "").substring(0, 800);
      const statusEmoji = task.status === "completed" ? "✅" : "❌";
      
      const message = `${statusEmoji} Cursor Scheduler 任务完成
📋 任务: ${task.id}
📝 类型: ${task.type}
📝 结果摘要:
${summary}`;

      // 调用 openclaw message send
      const escapedMessage = message.replace(/"/g, '\\"');
      await execAsync(
        `openclaw message send --channel feishu --target "${task.feishuTarget}" --message "${escapedMessage}"`
      );

      console.log(`✅ Sent Feishu notification to ${task.feishuTarget}`);
    } catch (error: any) {
      console.error("Failed to send Feishu notification:", error.message);
    }
  }

  async notifyCallback(task: Task): Promise<void> {
    if (!task.payload.callbackUrl) {
      return;
    }

    try {
      const response = await fetch(task.payload.callbackUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId: task.id,
          success: task.status === "completed",
          result: task.result,
          error: task.error,
          timestamp: new Date().toISOString(),
        }),
      });

      if (!response.ok) {
        console.error("Failed to notify callback:", response.statusText);
      } else {
        console.log(`✅ Callback notified for task ${task.id}`);
      }
    } catch (error: any) {
      console.error("Failed to notify callback:", error.message);
    }
  }
}

// ============================================
// 主调度器
// ============================================

class Scheduler {
  private app: express.Application;
  private queue: TaskQueue;
  private executor: AgentExecutor;
  private notifications: NotificationService;
  private isRunning: boolean = false;
  private port: number;

  constructor(port: number = 3001) {
    this.port = port;
    this.queue = new TaskQueue();
    this.executor = new AgentExecutor();
    this.notifications = new NotificationService();
    this.app = express();
    
    this.setupRoutes();
  }

  async init(): Promise<void> {
    await this.notifications.init();
    console.log("✅ Scheduler initialized");
  }

  private setupRoutes(): void {
    this.app.use(express.json());

    // 健康检查
    this.app.get("/health", (req, res) => {
      res.json({
        status: "ok",
        version: "2.0.0",
        pendingTasks: this.queue.getPending().length,
        processingTasks: this.queue.getProcessing().length,
        totalTasks: this.queue.getAll().length,
        isRunning: this.isRunning,
      });
    });

    // 创建任务
    this.app.post("/tasks", async (req, res) => {
      const { type = "general", payload, feishuTarget, workdir, source, timeout } = req.body;

      if (!payload) {
        return res.status(400).json({ error: "Missing payload" });
      }

      // 确定任务来源
      let taskSource: "feishu" | "cli" | "api" = source || "api";
      if (!taskSource || taskSource === "cli") {
        if (feishuTarget || payload?.feishuTarget) {
          taskSource = "feishu";
        }
      }

      const task: Task = {
        id: `task-${Date.now()}-${Math.random().toString(36).substring(7)}`,
        type,
        payload,
        status: "pending",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        feishuTarget: feishuTarget || payload?.feishuTarget,
        workdir: workdir || payload?.workdir || CONFIG.DEFAULT_WORKDIR,
        source: taskSource,
        timeout,
      };

      this.queue.add(task);
      await this.notifications.saveTaskMeta(task);

      console.log(`📝 Task created: ${task.id} (source: ${task.source}, type: ${task.type})`);

      // 立即尝试执行
      this.processNext();

      res.json({
        success: true,
        taskId: task.id,
        status: task.status,
        message: "Task created and queued for execution",
      });
    });

    // 创建任务并立即执行（同步模式）
    this.app.post("/tasks/execute", async (req, res) => {
      const { type = "general", payload, feishuTarget, workdir, source, timeout } = req.body;

      if (!payload) {
        return res.status(400).json({ error: "Missing payload" });
      }

      let taskSource: "feishu" | "cli" | "api" = source || "api";
      if (!taskSource || taskSource === "cli") {
        if (feishuTarget || payload?.feishuTarget) {
          taskSource = "feishu";
        }
      }

      const task: Task = {
        id: `task-${Date.now()}-${Math.random().toString(36).substring(7)}`,
        type,
        payload,
        status: "processing",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        startedAt: new Date().toISOString(),
        feishuTarget: feishuTarget || payload?.feishuTarget,
        workdir: workdir || payload?.workdir || CONFIG.DEFAULT_WORKDIR,
        source: taskSource,
        timeout,
      };

      this.queue.add(task);
      this.queue.markProcessing(task.id);

      try {
        console.log(`🚀 Executing task ${task.id}...`);
        const startTime = Date.now();
        
        const result = await this.executor.execute(task);
        
        const duration = Date.now() - startTime;
        
        task.status = "completed";
        task.result = result;
        task.completedAt = new Date().toISOString();
        task.updatedAt = new Date().toISOString();
        
        console.log(`✅ Task ${task.id} completed in ${duration}ms`);

        // 保存结果
        await this.notifications.saveTaskMeta(task);
        await this.notifications.saveLatestResult(task);
        
        // 发送通知
        await this.notifications.sendFeishuNotification(task);
        await this.notifications.notifyCallback(task);

        res.json({
          success: true,
          taskId: task.id,
          status: task.status,
          result: result.substring(0, 1000), // 限制返回大小
          duration,
        });
      } catch (error: any) {
        task.status = "failed";
        task.error = error.message;
        task.completedAt = new Date().toISOString();
        task.updatedAt = new Date().toISOString();

        console.error(`❌ Task ${task.id} failed:`, error.message);

        await this.notifications.saveTaskMeta(task);
        await this.notifications.sendFeishuNotification(task);
        await this.notifications.notifyCallback(task);

        res.status(500).json({
          success: false,
          taskId: task.id,
          status: task.status,
          error: error.message,
        });
      } finally {
        this.queue.markDone(task.id);
      }
    });

    // 获取任务状态
    this.app.get("/tasks/:taskId", (req, res) => {
      const task = this.queue.find(req.params.taskId);

      if (!task) {
        return res.status(404).json({ error: "Task not found" });
      }

      res.json(task);
    });

    // 获取所有任务
    this.app.get("/tasks", (req, res) => {
      const { status } = req.query;
      let tasks = this.queue.getAll();

      if (status) {
        tasks = tasks.filter((t) => t.status === status);
      }

      res.json({ tasks, total: tasks.length });
    });

    // 删除任务
    this.app.delete("/tasks/:taskId", (req, res) => {
      const removed = this.queue.remove(req.params.taskId);

      if (!removed) {
        return res.status(404).json({ error: "Task not found" });
      }

      res.json({ success: true, message: "Task deleted" });
    });

    // 手动触发下一个任务
    this.app.post("/process", (req, res) => {
      const processed = this.processNext();
      res.json({ triggered: processed });
    });
  }

  /**
   * 处理下一个待执行任务
   */
  private processNext(): boolean {
    if (this.isRunning) {
      return false;
    }

    if (!this.queue.canProcess()) {
      console.log("⏳ Max concurrent tasks reached, waiting...");
      return false;
    }

    const pending = this.queue.getPending();
    if (pending.length === 0) {
      return false;
    }

    const task = pending[0];
    this.executeTask(task);
    
    return true;
  }

  /**
   * 执行任务
   */
  private async executeTask(task: Task): Promise<void> {
    this.isRunning = true;
    task.status = "processing";
    task.startedAt = new Date().toISOString();
    task.updatedAt = new Date().toISOString();
    
    this.queue.markProcessing(task.id);

    try {
      console.log(`🚀 Executing task ${task.id}...`);
      const startTime = Date.now();
      
      const result = await this.executor.execute(task);
      
      const duration = Date.now() - startTime;
      
      task.status = "completed";
      task.result = result;
      task.completedAt = new Date().toISOString();
      task.updatedAt = new Date().toISOString();
      
      console.log(`✅ Task ${task.id} completed in ${duration}ms`);

      // 保存结果
      await this.notifications.saveTaskMeta(task);
      await this.notifications.saveLatestResult(task);
      
      // 发送通知
      await this.notifications.sendFeishuNotification(task);
      await this.notifications.notifyCallback(task);

    } catch (error: any) {
      task.status = "failed";
      task.error = error.message;
      task.completedAt = new Date().toISOString();
      task.updatedAt = new Date().toISOString();

      console.error(`❌ Task ${task.id} failed:`, error.message);

      await this.notifications.saveTaskMeta(task);
      await this.notifications.sendFeishuNotification(task);
      await this.notifications.notifyCallback(task);

    } finally {
      this.queue.markDone(task.id);
      this.isRunning = false;
      
      // 尝试处理下一个任务
      this.processNext();
    }
  }

  /**
   * 启动调度器
   */
  async start(): Promise<void> {
    await this.init();
    
    return new Promise((resolve) => {
      this.app.listen(this.port, () => {
        console.error(`✅ OpenClaw Cursor Scheduler v2.0 started`);
        console.error(`📡 HTTP API listening on port ${this.port}`);
        console.error(`📡 Health check: http://localhost:${this.port}/health`);
        console.error(`📁 Result directory: ${CONFIG.RESULT_DIR}`);
        console.error(`🤖 Agent path: ${CONFIG.AGENT_PATH}`);
        console.error(`📂 Default workdir: ${CONFIG.DEFAULT_WORKDIR}`);
        resolve();
      });
    });
  }
}

// ============================================
// 主入口
// ============================================

const PORT = parseInt(process.env.PORT || "3001");

const scheduler = new Scheduler(PORT);

scheduler.start().catch(console.error);

// 优雅关闭
process.on("SIGINT", () => {
  console.error("\n🛑 Shutting down scheduler...");
  process.exit(0);
});
