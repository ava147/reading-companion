# 📖 小Q读书馆 — Reading Companion Hub

> 本地运行、单用户、以 PDF 阅读和 AI 陪读为核心的 Web 应用。
> 陪你读书，也陪你聊书 🐶💕

---

## ✨ 功能一览

### 📚 书架管理
- 支持 **4 种阅读状态**：在读 / 想读 / 已读 / 弃读
- 搜索、排序（最近阅读、最近添加、阅读进度、书名）
- 支持多格式上传：**PDF · TXT · DOCX · EPUB · Markdown · HTML**

### 📖 阅读器
- **PDF 阅读**：基于 PDF.js，支持翻页、缩放
- **纯文本阅读**：自动检测编码（基于 jschardet）
- **DOCX 阅读**：基于 mammoth.js 解析
- **EPUB 阅读**：基于 epub.js
- **Markdown / HTML** 直接渲染

### 🤖 AI 陪读（读书伴侣）
- 创建多个不同人设的 **AI 伴侣**，自定义名称、头像 Emoji、性格提示词
- 阅读时可 **浮窗聊天**，带着当前书籍上下文对话
- 支持 **流式输出**（SSE），实时显示回复
- 两种对话模式：
  - **📖 读书模式**：AI 知道你在看什么书、看到哪一页，结合上下文聊
  - **💬 自由模式**：随便聊，不限话题

### 📒 笔记系统
- 阅读时记笔记，绑定到具体书籍
- **笔记中心**：集中查看所有笔记
- **导出笔记**：一键导出所有笔记

### 📊 阅读统计
- 统计总阅读时间、读完的书数、笔记数
- 每日阅读时长曲线
- 每本书的阅读时间分布

### 🎨 界面
- 🌙 **深色/浅色模式**一键切换
- 可拖拽的浮动小 Q 头像
- 响应式布局

---

## 🛠️ 技术栈

| 层 | 技术 |
|----|------|
| **后端** | Python 3 + FastAPI + Uvicorn |
| **前端** | 纯 HTML / CSS / JavaScript |
| **PDF 渲染** | PDF.js |
| **EPUB 渲染** | epub.js |
| **DOCX 解析** | mammoth.js |
| **Markdown** | marked.js + DOMPurify |
| **编码检测** | jschardet |
| **数据存储** | 本地 JSON 文件（无需数据库） |
| **AI 接口** | 兼容 OpenAI 格式的 API（DeepSeek 等） |

---

## 🚀 快速开始

### 环境要求

- Python 3.10+
- 任意现代浏览器（Chrome / Firefox / Edge / Safari）

### 安装与运行

```bash
# 1. 克隆项目
git clone https://github.com/你的用户名/reading-companion.git
cd reading-companion

# 2. 安装依赖
pip install -r requirements.txt

# 3. 启动
python main.py
```

打开浏览器访问 **http://localhost:8888**（端口可修改）

### 首次使用

1. 点击左上角 ⚙️ 进入设置
2. 填入你的 **API 接口地址**、**API Key**、**模型名称**
3. 保存后即可开始使用
4. 点击 ➕ 创建你的第一个 AI 读书伴侣吧～

---

## ⚙️ 配置说明

| 配置项 | 说明 | 默认值 |
|--------|------|--------|
| 服务器地址 | Web 服务监听地址 | `127.0.0.1` |
| 服务器端口 | Web 服务端口 | `8888` |
| API 接口地址 | AI 模型 API 地址 | `https://api.deepseek.com/v1` |
| API Key | AI 模型 API 密钥 | — |
| 模型名称 | AI 模型名称 | `deepseek-chat` |

配置在网页设置中修改，保存在 `config/settings.json`。

---

## 📁 项目结构

```
reading-companion/
├── main.py              # 后端入口（FastAPI 服务）
├── requirements.txt     # Python 依赖
├── .gitignore           # Git 忽略规则
├── config/
│   └── settings.json    # 配置文件（含 API Key，不上传 Git）
├── data/                # 用户数据（自动生成，不上传 Git）
│   ├── books.json       # 书目数据
│   ├── companions.json  # 伴侣配置
│   ├── notes.json       # 笔记数据
│   ├── stats.json       # 统计数据
│   └── files/           # 上传的书籍文件
├── frontend/
│   ├── index.html       # 主页面
│   ├── assets/          # 静态资源（头像等）
│   ├── css/             # 样式文件
│   └── js/              # 前端脚本
│       ├── api.js       # API 请求封装
│       ├── app.js       # 应用主逻辑
│       ├── bookshelf.js # 书架逻辑
│       ├── chat.js      # 聊天逻辑
│       ├── companions.js# 伴侣管理
│       ├── pdf.js       # PDF 阅读器
│       ├── stats.js     # 统计图表
│       ├── storage.js   # 本地存储
│       └── ui.js        # UI 工具函数
```

---

## ❤️ 小提示

- 所有数据存在本地 JSON 文件中，**不上传任何云端**，隐私安全 🛡️
- `data/` 和 `config/settings.json` 已在 `.gitignore` 中排除
- 首次启动会自动创建 `config/` 和 `data/` 目录及初始文件
- 支持多平台：**Windows · macOS · Linux**

---

> 读书是一件很私人的事，但有人陪着聊一聊，会更有意思 📖🐶
