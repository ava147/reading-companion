/**
 * api.js - 后端 API 通信模块
 * 负责健康检查、配置管理、AI 聊天 SSE 流等
 */
const Api = (() => {
  /** 健康检查 */
  async function healthCheck() {
    try {
      const res = await fetch('/api/health');
      return res.ok;
    } catch {
      return false;
    }
  }

  /** 获取后端配置 */
  async function getConfig() {
    try {
      const res = await fetch('/api/config');
      return await res.json();
    } catch {
      return null;
    }
  }

  /** 保存后端配置 */
  async function saveConfig(config) {
    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * AI 聊天 SSE 流式接口
   * @param {Array} messages - 消息历史
   * @param {Object} companion - 当前伴侣配置
   * @param {Function} onDelta - 每收到一段文本的回调
   * @param {Function} onError - 错误回调
   * @param {Function} onDone - 完成回调
   * @param {AbortSignal} signal - 用于取消请求
   */
  async function chatStream({ messages, companion, onDelta, onError, onDone, signal }) {
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages, companion }),
        signal,
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        onError(errData.error || `请求失败 (${res.status})`);
        onDone();
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6).trim();

          if (data === '[DONE]') {
            onDone();
            return;
          }

          try {
            const parsed = JSON.parse(data);
            if (parsed.error) {
              onError(parsed.error);
              onDone();
              return;
            }
            if (parsed.delta) {
              onDelta(parsed.delta);
            }
          } catch {
            // 跳过解析失败的 chunk
          }
        }
      }

      onDone();
    } catch (err) {
      if (err.name === 'AbortError') {
        onDone();
        return;
      }
      onError('网络连接失败: ' + err.message);
      onDone();
    }
  }

  return { healthCheck, getConfig, saveConfig, chatStream };
})();

export default Api;
