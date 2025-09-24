# Treaminal Pro

## 项目目标
- 面向 Windows 11 桌面环境，提供多终端工作台体验。
- 前端支持自定义命令模板，针对 cmd、PowerShell、Git Bash 三种终端类型一键运行。
- 窗口内支持标签切换与可视化分屏布局，可同时查看多个终端输出。
- 保留终端会话管理、命令历史与预设配置的持久化能力。

## 可行性分析
- **Windows 11 + ConPTY**：Windows 11 原生提供 ConPTY API，借助 `portable-pty` 等 Rust crate 可稳定创建伪终端并与系统 Shell 交互。
- **Tauri 2 架构**：允许以 Rust 作为后端执行系统级命令，React 前端通过 IPC 通道收发终端数据，满足实时性需求。
- **多终端并发**：Rust 层维护会话表，输出通过事件广播推送到前端，避免阻塞主线程；xterm.js 足以处理高频输出。
- **Shell 切换**：通过配置可执行路径与启动参数即可在同一框架内选择不同 Shell，实现统一的管道处理。
- **UI 表现**：前端借助 Zustand/Redux 管理状态，结合 CSS Grid/Flex 实现标签与分屏，组件结构清晰。

## 系统架构概览
1. **Rust 后端 (src-tauri)**
   - `SessionManager`：基于 `HashMap<Uuid, SessionHandle>` 管理所有终端会话。
   - `SessionHandle`：封装 `portable-pty` Master、子进程句柄和尺寸信息。
   - 命令接口：`list_shells`、`create_session`、`write_session`、`resize_session`、`close_session`、`load_presets`、`save_presets`。
   - 事件通道：通过 `app.emit_all("terminal://session-output", payload)` 将实时输出广播给前端。
2. **前端 (React + Vite)**
   - 状态层：Zustand store 记录会话、布局、命令预设。
   - UI 组件：`CommandDrawer`、`WorkspaceTabs`、`TerminalGrid`、`TerminalView`。
   - 渲染层：`@xterm/xterm` 负责 VT 序列解析与终端展示，`fit` 插件配合窗口 resize。
3. **配置存储**
   - `tauri-plugin-store` 将命令预设、Shell 路径、布局信息写入应用数据目录。

数据流：
- 用户在 `CommandDrawer` 选择或编写命令 → `invoke("create_session")` → Rust 创建会话并返回 ID → 后端开启读取线程并通过事件推送输出 → 前端监听事件写入 `Terminal` → 键盘数据经 `invoke("write_session")` 传回。

## 前端设计要点
- **布局**：
  - 顶部标签栏可增删标签，标签下绑定一个或多个分屏面板。
  - 分屏面板支持插入新的终端视图或拆分现有视图。
- **命令配置**：
  - 预设表单字段：名称、Shell 类型、命令文本、工作目录、启动参数（可选）。
  - 支持保存、覆盖、删除预设；首次加载时从 Store 读取。
- **状态同步**：
  - `useSessions` 负责管理终端生命周期，包含 `createSession`、`attachTerminal`、`detachTerminal`、`write`、`close`。
  - `useLayouts` 管理标签与分屏树结构，提供序列化能力用于持久化。
- **事件监听**：
  - `listen("terminal://session-output")` 处理输出，Base64 解码后写入对应终端。
  - window resize 或面板拖拽后触发 `invoke("resize_session")`。

## 后端设计要点
- **会话创建**：
  - 选择 Shell 可执行路径：
    - cmd：`%SystemRoot%\System32\cmd.exe`
    - PowerShell：`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`
    - Git Bash：默认 `C:\Program Files\Git\bin\bash.exe`，若不存在提示前端配置。
  - 使用 `portable-pty` 的 `openpty` 创建 master/slave，绑定子进程，并在独立线程读取输出。
- **输入输出**：
  - 输入：`write_session` 将 UTF-8 数据写入 master。
  - 输出：读取缓冲区转 Base64 后发送事件，避免 UTF-8 边界问题。
- **窗口大小**：
  - 记录最后一次 `rows/cols`，调用 `pair.master.resize`。
- **资源清理**：
  - `close_session` 终止子进程并移除会话。
  - 后端监听子进程退出事件，自动通知前端关闭终端视图。

## 配置与持久化
- 命令预设文件：`command-presets.json`，字段包含 `id`、`name`、`shell`、`command`、`cwd`、`args`。
- 布局文件：`layouts.json`，使用树结构记录标签、分屏、终端会话 ID。
- Shell 路径配置：`shell-paths.json`，保存用户自定义的 Git Bash 安装路径。
- 所有文件通过 `tauri-plugin-store` 写入应用数据目录，自动创建。

## Shell 支持细节
- cmd：`/K` 参数保持交互式会话，工作目录通过 `cmd.exe /K "cd /d <cwd> && <command>"`。
- PowerShell：使用 `-NoExit`、`-Command`，并设置 `chcp 65001` 保证 UTF-8。
- Git Bash：`--login -i` 保持交互式，前端可选是否执行命令后保持会话。
- 所有 Shell 都通过同一 IPC 通路返回输出，前端无须区分渲染逻辑。

## 安全与权限
- 默认仅执行用户配置的命令，不提供管理员提权。
- 读取/写入仅发生在应用目录，避免修改系统文件。
- 可以在后续加入命令白名单或敏感提示。

## 开发计划（建议）
1. **初始化依赖**：安装 `portable-pty`、`uuid`、`tokio`、`tauri-plugin-store`、`@xterm/xterm`、`zustand` 等。
2. **后端实现**：完善 `terminal` 模块及命令接口，完成基本会话创建与输出事件。
3. **前端状态层**：搭建 Zustand store，编写命令预设与会话管理逻辑。
4. **UI 组件**：实现命令抽屉、标签栏、分屏终端组件，并接入 xterm。
5. **持久化**：打通预设与布局的读取与保存。
6. **测试与优化**：覆盖不同 Shell、调整窗口、并发会话，收集日志并优化性能。

## 测试要点
- 各 Shell 的启动与命令执行是否成功，输出编码是否正确。
- 布局保存/恢复后终端是否正确复原。
- 多会话并发输出是否有串线或延迟。
- 终端关闭、进程崩溃等异常场景是否能正确回收资源。

## 后续可扩展方向
- SSH/WSL 会话支持。
- 终端主题与快捷键自定义。
- 命令运行结果的通知或多步骤脚本编排。
- 导入导出命令预设，支持团队共享。
