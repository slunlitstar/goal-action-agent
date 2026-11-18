# frontend/

华为 ICT 创新赛赛题二「动态目标与行动管理」第一版 Demo 的前端工程目录。React + Vite + TypeScript 源码都在这里，`npm install` 后即可本地运行。

## 项目在做什么

面向大学生的学习目标管理应用：用户说出目标 → AI 生成初始计划（草案）→ 用户确认后落成任务 → 日常按日历/任务执行 → 反馈完成、部分完成、受阻或可用时间变化 → 后端基于最新进度生成调整方案 → 用户预览差异后确认保存。聊天、首页、目标、日历读写同一份业务记录，模型只提出候选数据，由后端做约束校验，前端不直接改事实。

第一版只打通单目标主流程，不做 IP/头像/动画，不叫「伙伴」，底部固定四栏：首页、目标、交流、设置。

## 如何运行

需要 Node.js 24（至少 20.19+）和 npm。

```bash
cd frontend
npm install        # 首次运行；提交了 package-lock.json，依赖版本可复现
npm run dev        # 启动开发服务器，浏览器打开 http://localhost:5173/
```

默认走内置 Mock 后端（`VITE_USE_MOCK` 未设置即为 true），首次进入 `/unlock` 输口令 `demo123`。此时数据只存在内存里，刷新即恢复，界面会标「模拟模式」。

接真实后端有两种方式，任选一种：

- **不改配置，直接在界面上切**：解锁页口号下面有「模拟模式 / 真实连接」两个药丸按钮，点「真实连接」就立刻改用真实后端，不用重启。选择会记在浏览器里，下次打开沿用；后端没起时会提示「连不上后端」。
- **改环境变量**：把 `.env.example` 复制成 `.env.local`，把 `VITE_USE_MOCK` 设为 `false`，并让后端跑在 `localhost:8000`，开发服务器会把 `/api/v1` 代理过去。**改完 env 必须重启 `npm run dev`**，Vite 只在启动时读环境变量。

其他命令：`npm run typecheck` 类型检查，`npm run build` 生产构建，`npm run preview` 预览构建产物。

## 接后端联调要注意的几点

前端只按契约发请求，下面几条不对就会跑不通：

1. **接口前缀**：所有请求都是 `/api/v1/...`，前端不写 host，靠 dev server 代理到 `localhost:8000`。
2. **信封格式**：成功 `{ "data": ..., "meta": {...} }`；失败 `{ "error": { "code": "...", "message": "..." }, "meta": {...} }`，用非 2xx 状态码。
3. **`meta.revision`**：每个响应都要带当前 revision；前端用最近一次拿到的值作为写请求的 `base_revision`，对不上时后端返回 `409`，前端会提示「期间有新进度」并刷新。
4. **登录态**：未解锁时 `GET /session` 返回 `{ authenticated: false }`，其余接口返回 `401`；前端见到 `401` 会跳回 `/unlock`，解锁走 `POST /session`。
5. **幂等**：`POST` / `PATCH` 会带 `Idempotency-Key` 头；初始链路后端必须去重。同一操作重试复用原键，执行中或请求内容冲突返回 409，不能靠重复点击自动重调云端。
6. **CORS 不用管**：联调用 Vite 代理，同源；真正部署时由 Nginx 之类做同样的反向代理。

改字段名之前先和前端、队长同步——类型是照着 `contracts/openapi.json` 写的。

## 技术栈（已由三人约定，不要自行更换）

- Node.js 24 LTS + npm，提交 `package-lock.json`
- React 19.3 + TypeScript + Vite 8 + React Router
- Ant Design 6 基础控件（表单、按钮）＋ CSS Modules 自建移动端组件
- 原生 `fetch`，统一走 `/api/v1`，开发期由 Vite 代理到 `localhost:8000`
- 不引入第二套完整 UI 框架；不用桌面后台模板

## 路由

| 路由 | 页面 | 底部导航 |
|---|---|---|
| `/unlock` | 访问密码解锁 | 隐藏 |
| `/` | 首页：目标入口、今日任务、当前目标、待确认 | 首页 |
| `/goals` | 目标列表 / 日历计划切换 | 目标 |
| `/goals/new` | 新建目标 + 生成初始草案 | 隐藏 |
| `/goals/:id` | 目标详情：任务 / 日历 / 变更记录 | 目标 |
| `/chat?goal_id=&task_id=` | 交流与调整预览 | 交流 |
| `/settings` | 模型服务、隐私与数据 | 设置 |

## 接口契约

字段唯一来源是 `docs/handoff/contracts/openapi.json` 与 `docs/handoff/contracts/examples.json`（原交接包现已原样纳入仓库），前端在这里只读契约、生成类型，不自行改字段名和 API 名称；新增经验契约先由 B 提案并与队长、C确认。第二轮任务和分支规则见 `docs/handoff-round2/`。

后端未就绪时，用同协议的 mock 层（照着 examples.json 造数据），界面明确标「模拟模式」，不要写成真实后端已接通。

## 建议目录

```
frontend/
  src/
    api/            # fetch 封装、类型、mock 层
    components/     # 底部导航、任务卡、日期条、草案面板等
    pages/          # 按路由拆页面
    styles/         # 设计变量、全局样式
    App.tsx / main.tsx
  public/
```

## 移动端约束

375 / 390 / 430 像素竖屏为首轮验收，320 不横向溢出；触控区不小于 44×44，正文 16px；底部导航固定并处理 `env(safe-area-inset-bottom)`；聊天输入不能被软键盘盖住。日历 7 列不许挤出页面，按钮允许换行。

## 状态约定

加载 / 生成 / 校验 / 保存分开显示；失败保留输入可重试；`409` 提示「期间有新进度」并刷新重来，不自动覆盖；`504` 不许显示成功；接受方案成功后才刷新首页、详情、日历和待确认项；密钥类内容不进 `VITE_` 变量、URL、localStorage 或日志。
