"""
小Q读书馆 (Reading Companion Hub)
本地运行、单用户、以PDF阅读和AI陪读为核心的Web应用。
"""
import json
import os
import asyncio
import uuid
import time
from pathlib import Path
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Request, HTTPException
from fastapi.responses import FileResponse, StreamingResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

# ── 路径常量 ──
BASE_DIR = Path(__file__).parent
FRONTEND_DIR = BASE_DIR / "frontend"
CONFIG_DIR = BASE_DIR / "config"
DATA_DIR = BASE_DIR / "data"
SETTINGS_PATH = CONFIG_DIR / "settings.json"
BOOKS_PATH = DATA_DIR / "books.json"
COMPANIONS_PATH = DATA_DIR / "companions.json"
NOTES_PATH = DATA_DIR / "notes.json"
STATS_PATH = DATA_DIR / "stats.json"


# ── 文件读写工具 ──
def _read_json(path: Path):
    """读取JSON文件，若损坏则返回空值"""
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return {} if "stats" in path.name else []


def _write_json(path: Path, data):
    """写入JSON文件，自动创建目录"""
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


# ── 应用生命周期 ──
@asynccontextmanager
async def lifespan(app: FastAPI):
    """启动时确保数据文件存在，关闭时不做特殊处理"""
    for p in [CONFIG_DIR, DATA_DIR]:
        p.mkdir(parents=True, exist_ok=True)
    for p in [SETTINGS_PATH, BOOKS_PATH, COMPANIONS_PATH, NOTES_PATH, STATS_PATH]:
        if not p.exists():
            _write_json(p, [] if "stats" not in p.name and p != STATS_PATH else {})
    yield


app = FastAPI(title="小Q读书馆", version="0.1.0", lifespan=lifespan)


# ── 静态文件服务（开发阶段禁用缓存） ──
from fastapi.responses import Response

class NoCacheStaticFiles(StaticFiles):
    """静态文件不带缓存，开发阶段使用"""
    async def get_response(self, path: str, scope):
        response = await super().get_response(path, scope)
        if isinstance(response, Response):
            response.headers["Cache-Control"] = "no-store, max-age=0"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
        return response

if FRONTEND_DIR.exists():
    app.mount("/static", NoCacheStaticFiles(directory=str(FRONTEND_DIR)), name="static")


# ── OpenClaw Embed 支持 ──
@app.get("/api/settings")
async def get_settings():
    """返回当前配置（不含敏感信息）"""
    cfg = _read_json(SETTINGS_PATH)
    return {
        "provider": {
            "base_url": cfg.get("provider", {}).get("base_url", ""),
            "model": cfg.get("provider", {}).get("model", ""),
        }
    }


# ── 健康检查 ──
@app.get("/api/health")
async def health_check():
    return {"status": "ok"}


# ── 配置管理 ──
@app.get("/api/config")
async def get_config():
    """获取完整配置（API Key不可逆显示）"""
    cfg = _read_json(SETTINGS_PATH)
    provider = cfg.get("provider", {})
    return {
        "provider": {
            "base_url": provider.get("base_url", ""),
            "api_key": "已设置" if provider.get("api_key") else "",
            "model": provider.get("model", ""),
        },
        "server": cfg.get("server", {"host": "127.0.0.1", "port": 8888}),
    }


@app.post("/api/config")
async def save_config(request: Request):
    """保存配置"""
    body = await request.json()
    cfg = _read_json(SETTINGS_PATH)
    cfg["provider"] = body.get("provider", cfg.get("provider", {}))
    _write_json(SETTINGS_PATH, cfg)
    return {"status": "ok"}


# ── 书籍接口 ──
@app.get("/api/books")
async def get_books():
    return _read_json(BOOKS_PATH)


@app.post("/api/books")
async def save_books(request: Request):
    body = await request.json()
    if not isinstance(body, list):
        raise HTTPException(status_code=400, detail="数据格式错误，需要数组")
    _write_json(BOOKS_PATH, body)
    return {"status": "ok"}


# ── 伴侣接口 ──
@app.get("/api/companions")
async def get_companions():
    return _read_json(COMPANIONS_PATH)


@app.post("/api/companions")
async def save_companions(request: Request):
    body = await request.json()
    if not isinstance(body, list):
        raise HTTPException(status_code=400, detail="数据格式错误，需要数组")
    _write_json(COMPANIONS_PATH, body)
    return {"status": "ok"}


# ── 笔记接口 ──
@app.get("/api/notes")
async def get_notes():
    return _read_json(NOTES_PATH)


@app.post("/api/notes")
async def save_notes(request: Request):
    body = await request.json()
    if not isinstance(body, list):
        raise HTTPException(status_code=400, detail="数据格式错误，需要数组")
    _write_json(NOTES_PATH, body)
    return {"status": "ok"}


# ── 统计接口 ──
# ── 文件存储（持久化阅读文件） ──
FILE_DATA_DIR = DATA_DIR / "files"

@app.post("/api/file/{book_id}")
async def save_file(book_id: str, request: Request):
    """保存上传的文件到服务器"""
    FILE_DATA_DIR.mkdir(parents=True, exist_ok=True)
    body = await request.body()
    file_path = FILE_DATA_DIR / f"{book_id}.dat"
    with open(file_path, "wb") as f:
        f.write(body)
    return {"status": "ok"}


@app.get("/api/file/{book_id}")
async def get_file(book_id: str):
    """读取已保存的文件"""
    file_path = FILE_DATA_DIR / f"{book_id}.dat"
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="文件不存在")
    return FileResponse(str(file_path))


@app.get("/api/stats")
async def get_stats():
    return _read_json(STATS_PATH)


@app.post("/api/stats")
async def save_stats(request: Request):
    body = await request.json()
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="数据格式错误，需要对象")
    _write_json(STATS_PATH, body)
    return {"status": "ok"}


# ── 聊天诊断测试接口 ──
# ── AI 聊天接口（SSE 流式输出）──
@app.post("/api/chat")
async def chat_stream(request: Request):
    """调用 OpenAI 兼容接口，SSE 流式返回"""
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="请求格式错误")

    messages = body.get("messages", [])
    companion = body.get("companion", {})
    import sys
    print(f"\n========== /api/chat PAYLOAD ==========", file=sys.stderr)
    print(f"  companion keys: {list(companion.keys())}", file=sys.stderr)
    print(f"  base_url: {companion.get('base_url', '(not set)')!r}", file=sys.stderr)
    print(f"  api_key: {'***' if companion.get('api_key') else '(not set)'}", file=sys.stderr)
    print(f"  model: {companion.get('model', '(not set)')!r}", file=sys.stderr)
    print(f"  messages count: {len(messages)}", file=sys.stderr)
    print(f"  last user msg: {messages[-1].get('content', '')[:80] if messages else '(none)'!r}", file=sys.stderr)
    print(f"========================================\n", file=sys.stderr)

    # 读取配置
    cfg = _read_json(SETTINGS_PATH)
    provider = cfg.get("provider", {})

    # 优先使用伴侣的自定义配置，否则用全局配置
    base_url = companion.get("base_url", provider.get("base_url", ""))
    api_key = companion.get("api_key", provider.get("api_key", ""))
    model = companion.get("model", provider.get("model", "deepseek-chat"))
    temperature = companion.get("temperature", 0.8)
    max_tokens = companion.get("maxTokens", 2000)

    if not api_key:
        return JSONResponse(
            status_code=400,
            content={"error": "API Key 未配置，请在设置中填写后再开始聊天 📝"},
        )

    if not base_url:
        return JSONResponse(
            status_code=400,
            content={"error": "API 接口地址未配置 📝"},
        )

    # 如果有 system prompt，添加到消息开头
    system_prompt = companion.get("systemPrompt", "")
    api_messages = []
    if system_prompt:
        api_messages.append({"role": "system", "content": system_prompt})
    api_messages.extend(messages)

    # 构建 OpenAI 兼容请求
    chat_url = base_url.rstrip("/") + "/chat/completions"
    payload = {
        "model": model,
        "messages": api_messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": True,
    }

    async def event_stream():
        """SSE 事件流生成器"""
        import traceback
        import sys
        try:
            async with httpx.AsyncClient(
                timeout=60.0,
            ) as client:
                async with client.stream(
                    "POST",
                    chat_url,
                    json=payload,
                    headers={"Authorization": f"Bearer {api_key}"},
                ) as response:
                    if response.status_code != 200:
                        error_text = await response.aread()
                        try:
                            err = json.loads(error_text)
                            detail = err.get("error", {}).get("message", error_text)
                        except Exception:
                            detail = error_text.decode()[:200]
                        yield f"data: {json.dumps({'error': f'API 返回错误: {detail}'})}\n\n"
                        yield "data: [DONE]\n\n"
                        return

                    async for line in response.aiter_lines():
                        if not line.startswith("data: "):
                            continue
                        data_str = line[6:].strip()
                        if data_str == "[DONE]":
                            yield "data: [DONE]\n\n"
                            return
                        try:
                            chunk = json.loads(data_str)
                            choices = chunk.get("choices", [])
                            if not choices:
                                continue
                            delta = choices[0].get("delta", {})
                            content = delta.get("content", "")
                            if content:
                                yield f"data: {json.dumps({'delta': content})}\n\n"
                        except json.JSONDecodeError:
                            continue

        except Exception as e:
            print("\n========== REAL EXCEPTION ==========", file=sys.stderr)
            print("type:", type(e).__name__, file=sys.stderr)
            print("repr:", repr(e), file=sys.stderr)
            print("str :", str(e), file=sys.stderr)
            if hasattr(e, "__cause__"):
                print("cause:", repr(e.__cause__), file=sys.stderr)
            if hasattr(e, "__context__"):
                print("context:", repr(e.__context__), file=sys.stderr)
            print(traceback.format_exc(), file=sys.stderr)
            print("====================================\n", file=sys.stderr)
            raise

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ── 前端入口 ──
@app.get("/")
async def index():
    # 返回首页，禁用缓存
    response = FileResponse(str(FRONTEND_DIR / "index.html"))
    response.headers["Cache-Control"] = "no-store, max-age=0"
    return response


# ── 启动入口 ──
if __name__ == "__main__":
    import uvicorn
    cfg = _read_json(SETTINGS_PATH)
    host = cfg.get("server", {}).get("host", "127.0.0.1")
    port = cfg.get("server", {}).get("port", 8888)
    print(f"📖 小Q读书馆已启动 → http://{host}:{port}")
    uvicorn.run(app, host=host, port=port, log_level="info")
