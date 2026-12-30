const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');
const context = new AsyncLocalStorage();
const directory = path.resolve(__dirname, '../../logs');
const day = 86400000;
const enabled = !process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== 'test';

// Limit diagnostics to stable codes and source positions inside the backend.
function diagnostic(error) {
  const code = String(error?.code ?? '');
  const frames = String(error?.stack ?? '').replaceAll('\\', '/').split('\n').slice(1);
  const source = frames.map(frame => frame.match(/\/(src\/[\w./-]+\.js:\d+:\d+)\)?$/)?.[1]).find(Boolean);
  return {
    error: /^[A-Za-z]+Error$/.test(error?.name) ? error.name : 'Error',
    code: /^[A-Z][A-Z0-9_]{1,60}$|^\d{1,6}$/.test(code) ? code : undefined,
    source,
  };
}

// Keep seven UTC calendar dates. Never touch other files in the directory.
async function prune(folder, now = Date.now()) {
  const cutoff = new Date(now - 6 * day).toISOString().slice(0, 10);
  for (const file of await fs.promises.readdir(folder, { withFileTypes: true })) {
    const date = /^backend-(\d{4}-\d{2}-\d{2})\.log$/.exec(file.name)?.[1];
    if (file.isFile() && date && date < cutoff) {
      await fs.promises.rm(path.join(folder, file.name), { force: true });
    }
  }
}

// Keep logging failures separate from application error handling.
function unavailable() {
  console.error('Backend log storage unavailable. Check disk space and permissions.');
}

// Serialize writes so concurrent requests cannot interleave JSON records.
function createLog(folder) {
  let writes = Promise.resolve();
  let ready = false;
  // Use one line per event and restrict new files to the service account.
  function write(event, fields = {}, now = new Date()) {
    const timestamp = now.toISOString();
    const file = path.join(folder, 'backend-' + timestamp.slice(0, 10) + '.log');
    const line = JSON.stringify({ timestamp, event, requestId: context.getStore(), ...fields }) + '\n';
    writes = writes.then(async () => {
      if (!ready) {
        await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 });
        ready = true;
      }
      await fs.promises.appendFile(file, line, { mode: 0o600 });
    }).catch(() => { ready = false; unavailable(); });
    return writes;
  }
  return write;
}

const log = enabled ? createLog(directory) : () => Promise.resolve();

// Record the failing stage without logging arbitrary exception messages.
function failure(event, error) {
  return log(event, { level: 'error', ...diagnostic(error) });
}

// Capture rejected, successful and disconnected requests without raw URLs or payloads.
function requestLogger(write = log) {
  // Assign a server-generated identifier for troubleshooting a specific response.
  return function trackRequest(request, response, next) {
    const requestId = randomUUID();
    const start = performance.now();
    const mount = request.path.match(/^\/api\/v1(?:\/(?:admin\/analytics\/earnings|admin\/analytics|admin|health|auth|episodes|analytics))?(?=\/|$)/i)?.[0];

    response.setHeader('X-Request-Id', requestId);
    response.once('close', () => {
      const status = response.writableFinished ? response.statusCode : 499;
      const template = request.route?.path;
      const prefix = mount && template?.startsWith?.('/' + mount.split('/').at(-1) + '/') ? '/api/v1' : mount;
      const route = template ? (prefix || '') + (template === '/' && prefix ? '' : template) : '[unmatched]';
      const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
      void write('http', { requestId, level, method: request.method, route, status,
        durationMs: Math.round(performance.now() - start), ...response.locals.diagnostic });
    });
    context.run(requestId, next);
  };
}

// Flush fatal diagnostics synchronously without intercepting the normal process exit.
function fatal(error) {
  const timestamp = new Date().toISOString();
  try {
    const file = path.join(directory, 'backend-' + timestamp.slice(0, 10) + '.log');
    fs.appendFileSync(file, JSON.stringify({ timestamp, event: 'process.crash', ...diagnostic(error) }) + '\n', { mode: 0o600 });
  } catch { unavailable(); }
}

// Clean up on boot and at each UTC midnight, even on idle days.
function startLogging() {
  if (!enabled) return;
  process.on('uncaughtExceptionMonitor', fatal);
  void log('server.starting').then(() => prune(directory)).catch(unavailable);
  require('node-cron').schedule('0 0 * * *', () => prune(directory).catch(unavailable), { timezone: 'UTC' });
}

module.exports = { log, failure, diagnostic, requestLogger, startLogging, createLog, prune };
