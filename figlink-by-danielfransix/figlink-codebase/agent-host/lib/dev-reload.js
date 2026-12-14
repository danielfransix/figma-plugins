'use strict';

function conversationBusyForReload(rec) {
  return !!(rec.running || rec.preparing || rec.retiringRuntime || rec.interrupting || rec.storageError ||
    rec.value?.inFlight || rec.value?.pendingSwitch || rec.value?.queue?.length || rec.requests?.size ||
    rec.pendingTools?.size || rec.gate?.activeCount || rec.gate?.uncertain ||
    [...(rec.subagents?.values() || [])].some(agent => agent.status === 'running'));
}

/** IPC is inherited only by the launcher-owned child. Never force a busy host. */
function installDevReload({ channel = process, prepareReload, close, exit = code => process.exit(code), intervalMs = 250 }) {
  let requested = false, closing = false, timer;
  async function attempt() {
    if (!requested || closing || !prepareReload()) return;
    closing = true;
    clearInterval(timer);
    try {
      await close();
      exit(75);
    } catch (error) {
      channel.send?.({ type: 'dev_reload_error', message: error.message });
      // The old host is already closed or partially closed. Report a failure;
      // never claim that the running version was retained after close failed.
      exit(1);
    }
  }
  function onMessage(message) {
    if (message?.type === 'dev_reload_cancel' && !closing) {
      requested = false;
      clearInterval(timer);
      return;
    }
    if (message?.type !== 'dev_reload') return;
    if (!requested) {
      requested = true;
      channel.send?.({ type: 'dev_reload_pending' });
      timer = setInterval(() => { void attempt(); }, intervalMs);
      timer.unref?.();
    }
    void attempt();
  }
  channel.on('message', onMessage);
  return () => { clearInterval(timer); channel.off('message', onMessage); };
}
module.exports = { conversationBusyForReload, installDevReload };
