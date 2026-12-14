const WebSocket = require('ws');
const { randomUUID } = require('crypto');

const FIGLINK_URL = process.env.FIGLINK_URL || 'ws://localhost:9001';
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
const RECONNECT_DELAY_MS = 5000;

function unknownOutcome(message) {
  return Object.assign(new Error(message), { code: 'EXECUTION_OUTCOME_UNKNOWN', outcomeUnknown: true });
}

class FiglinkBridge {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.pending = new Map();
    this.connected = false;
    this._connectTimer = null;
  }

  connect() {
    if (this._connectTimer) {
      clearTimeout(this._connectTimer);
      this._connectTimer = null;
    }

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const ws = this.ws = new WebSocket(this.url);

    ws.on('open', () => {
      this.connected = true;
      console.log('[figlink-bridge] Connected to Figlink server');
    });

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        console.warn('[figlink-bridge] Unparseable message from Figlink');
        return;
      }

      if (msg.type === 'active_prompt') return;

      const entry = this.pending.get(msg.id);
      if (!entry) return;

      clearTimeout(entry.timeout);
      this.pending.delete(msg.id);

      if (msg.error) {
        const error = new Error(msg.error);
        if (msg.code) error.code = msg.code;
        if (msg.outcomeUnknown === true || msg.code === 'EXECUTION_OUTCOME_UNKNOWN') {
          error.code = 'EXECUTION_OUTCOME_UNKNOWN'; error.outcomeUnknown = true;
        }
        entry.reject(error);
      } else {
        entry.resolve(msg.result);
      }
    });

    ws.on('close', () => {
      if (this.ws !== ws) return; // replaced by a newer socket, or disconnect() was called
      this.connected = false;
      console.log('[figlink-bridge] Disconnected from Figlink server');

      for (const [id, entry] of this.pending) {
        clearTimeout(entry.timeout);
        entry.reject(unknownOutcome('Figlink connection closed before the operation result was confirmed'));
      }
      this.pending.clear();

      this._connectTimer = setTimeout(() => {
        console.log('[figlink-bridge] Reconnecting...');
        this.connect();
      }, RECONNECT_DELAY_MS);
    });

    ws.on('error', (err) => {
      console.error('[figlink-bridge] WebSocket error:', err.message);
    });
  }

  disconnect() {
    if (this._connectTimer) {
      clearTimeout(this._connectTimer);
      this._connectTimer = null;
    }
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timeout);
      entry.reject(unknownOutcome('Bridge shutting down before the operation result was confirmed'));
    }
    this.pending.clear();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
  }

  sendCommand(command, params, fileKey, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('Not connected to Figlink. Run the Figlink plugin in Figma and start the link server.'));
        return;
      }

      const id = randomUUID();
      const msg = { id, command, params: params || {} };
      if (fileKey) msg.fileKey = fileKey;

      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(unknownOutcome(`Command "${command}" timed out after ${timeoutMs || DEFAULT_TIMEOUT_MS}ms`));
      }, timeoutMs || DEFAULT_TIMEOUT_MS);

      this.pending.set(id, { resolve, reject, timeout });
      const forwardingFailed = () => {
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id); clearTimeout(entry.timeout);
        entry.reject(unknownOutcome('Figlink connection failed while sending the operation; its outcome is unknown'));
      };
      try { this.ws.send(JSON.stringify(msg), (error) => { if (error) forwardingFailed(); }); }
      catch { forwardingFailed(); }
    });
  }
}

const bridge = new FiglinkBridge(FIGLINK_URL);

module.exports = { bridge, FiglinkBridge };
