import { createServer, request as httpRequest } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile, rename, unlink, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  computePlanHash,
  renderCleanupApprovalHtml,
  validateCleanupPlan,
  validateDecisionSubmission,
} from "./render-cleanup-plan.mjs";

const SERVICE_NAME = "session-cleanup-approval";
const MAX_BODY_BYTES = 1024 * 1024;
const digest = (value) => createHash("sha256").update(value).digest("hex");

const readState = async (statePath) => {
  const state = JSON.parse(await readFile(statePath, "utf8"));
  if (
    state.service !== SERVICE_NAME ||
    !/^http:\/\/127\.0\.0\.1:\d+\/$/.test(state.url) ||
    typeof state.token !== "string" ||
    !/^[\da-f-]{36}$/.test(state.token)
  ) {
    throw new Error("Invalid cleanup approval service state");
  }
  return state;
};

const writeAtomic = async (targetPath, content) => {
  const tempPath = `${targetPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await rename(tempPath, targetPath);
  } catch (error) {
    await unlink(tempPath).catch(() => {});
    throw error;
  }
};

const readJsonBody = (request) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413 }));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });
    request.on("error", reject);
  });

const buildReceiptCommand = (language, mode, decisionPath) =>
  language === "en"
    ? mode === "revise"
      ? `Cleanup approval feedback submitted (revise). Read ${decisionPath} and update the cleanup plan.`
      : `Cleanup plan approved. Read ${decisionPath}, revalidate state, and execute the approved plan.`
    : mode === "revise"
      ? `已提交会话清理调整意见，请读取 ${decisionPath} 并重新整理清理方案。`
      : `已批准会话清理方案，请读取 ${decisionPath} 复核状态后执行清理。`;

export const controlApprovalService = async (action, statePath) => {
  if (!["status", "stop"].includes(action) || typeof statePath !== "string" || !path.isAbsolute(statePath)) {
    throw new Error("Use status or stop with an absolute --state path");
  }
  const state = await readState(statePath);
  const response = await fetch(`${state.url}${action}`, {
    method: action === "stop" ? "POST" : "GET",
    headers: { authorization: `Bearer ${state.token}` },
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error(`Approval service ${action} failed: HTTP ${response.status}`);
  const result = await response.json();
  if (result.service !== SERVICE_NAME || result.instance !== state.instance) {
    throw new Error("Approval service identity mismatch");
  }
  return result;
};

export const waitForApprovalDecision = async ({ statePath, timeoutMs = 600000 }) => {
  if (typeof statePath !== "string" || !path.isAbsolute(statePath)) {
    throw new Error("wait requires an absolute --state path");
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 3600000) {
    throw new Error("Invalid wait timeout");
  }
  const state = await readState(statePath);
  const waitUrl = new URL(`wait?timeoutMs=${Math.floor(timeoutMs)}`, state.url);

  // Use node:http directly instead of fetch() so waits longer than 5 minutes do not hit undici's default headersTimeout.
  const { statusCode, body } = await new Promise((resolve, reject) => {
    const req = httpRequest(
      waitUrl,
      {
        method: "GET",
        headers: { authorization: `Bearer ${state.token}` },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({ statusCode: res.statusCode || 0, body: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      },
    );
    const guardTimer = setTimeout(() => {
      req.destroy(new Error("Approval wait request timed out"));
    }, Math.floor(timeoutMs) + 10000);
    req.setTimeout(0);
    req.on("close", () => clearTimeout(guardTimer));
    req.on("error", (err) => {
      clearTimeout(guardTimer);
      reject(err);
    });
    req.end();
  });

  if (statusCode < 200 || statusCode >= 300) throw new Error(`Approval wait failed: HTTP ${statusCode}`);
  const result = JSON.parse(body);
  if (result.service !== SERVICE_NAME || result.instance !== state.instance) {
    throw new Error("Approval service identity mismatch");
  }
  return result;
};

export const startApprovalService = async ({
  planPath,
  outputPath,
  decisionPath,
  statePath,
  port = 0,
  interval = 300,
}) => {
  const files = { planPath, outputPath, decisionPath, statePath };
  for (const value of Object.values(files)) {
    if (typeof value !== "string" || !path.isAbsolute(value)) {
      throw new Error("All four absolute file paths (--plan, --output, --decision, --state) are required");
    }
  }
  if (!planPath.endsWith(".json") || !outputPath.endsWith(".html") || !decisionPath.endsWith(".json") || !statePath.endsWith(".json")) {
    throw new Error("Use .json for plan/decision/state and .html for output");
  }

  for (const [key, value] of Object.entries(files)) {
    try {
      files[key] = await realpath(value);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      files[key] = path.join(await realpath(path.dirname(value)), path.basename(value));
    }
  }
  if (new Set(Object.values(files)).size !== 4) {
    throw new Error("Plan, output, decision, and state must be separate files");
  }
  if (new Set(Object.values(files).map((value) => path.dirname(value))).size !== 1) {
    throw new Error("Keep cleanup approval service files in the same private directory");
  }
  ({ planPath, outputPath, decisionPath, statePath } = files);

  if (!Number.isInteger(port) || port < 0 || port > 65535 || !Number.isFinite(interval) || interval < 25) {
    throw new Error("Invalid port or refresh interval");
  }

  let existing;
  try {
    existing = await readState(statePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (existing) {
    if (Object.entries(files).some(([key, value]) => existing[key] !== value)) {
      throw new Error("State belongs to a different cleanup approval session");
    }
    try {
      return { receipt: { ...(await controlApprovalService("status", statePath)), reused: true } };
    } catch {
      throw new Error("Existing approval state is unreachable; verify its process and remove only the stale state file before restarting");
    }
  }

  let current;
  let sourceDigest;
  let errorMessage = "";
  let busy = false;
  let closing = false;
  let closePromise;
  let timer;
  let heartbeat;
  let undeliveredDecision = null;
  let lastDecision = null;

  const clients = new Set();
  const waiters = new Set();
  const token = randomUUID();
  const instance = randomUUID();

  const buildEvent = () =>
    `data: ${JSON.stringify({
      revision: current.plan.revision,
      planHash: current.planHash,
      error: errorMessage,
      decisionMode: lastDecision?.planHash === current.planHash ? lastDecision.mode : "",
    })}\n\n`;

  const broadcast = () => {
    const payload = buildEvent();
    for (const client of clients) client.write(payload);
  };

  const refresh = async () => {
    if (busy || closing) return;
    busy = true;
    try {
      const planRaw = await readFile(planPath, "utf8");
      const nextDigest = digest(planRaw);
      if (nextDigest === sourceDigest) {
        if (errorMessage) {
          errorMessage = "";
          broadcast();
        }
        return;
      }
      const plan = JSON.parse(planRaw);
      validateCleanupPlan(plan);
      const planHash = computePlanHash(plan);
      const snapshotHtml = renderCleanupApprovalHtml(plan, { live: false, planHash });
      const liveHtml = renderCleanupApprovalHtml(plan, { live: true, planHash });
      await writeAtomic(outputPath, snapshotHtml);

      const hashChanged = !current || current.planHash !== planHash;
      current = { plan, planRaw, planHash, liveHtml, updatedAt: new Date().toISOString() };
      sourceDigest = nextDigest;
      errorMessage = "";
      if (hashChanged) undeliveredDecision = null;
      broadcast();
    } catch (error) {
      if (!current) throw error;
      const msg = error instanceof Error ? error.message : String(error);
      if (errorMessage !== msg) {
        errorMessage = msg;
        broadcast();
      }
    } finally {
      busy = false;
    }
  };

  let receipt;
  const statusPayload = () => ({
    service: SERVICE_NAME,
    instance,
    pid: process.pid,
    url: receipt.url,
    ...files,
    revision: current.plan.revision,
    planHash: current.planHash,
    updatedAt: current.updatedAt,
    waiting: waiters.size,
    lastDecision: lastDecision
      ? {
          mode: lastDecision.mode,
          revision: lastDecision.revision,
          planHash: lastDecision.planHash,
          submittedAt: lastDecision.submittedAt,
          changedCount: lastDecision.changedCount,
          commentCount: lastDecision.commentCount,
        }
      : null,
    error: errorMessage,
  });

  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");

    const boundPort = server.address()?.port;
    const allowedHosts = [`127.0.0.1:${boundPort}`, `localhost:${boundPort}`];
    if (!allowedHosts.includes(request.headers.host)) {
      response.writeHead(403).end();
      return;
    }

    const parsedUrl = new URL(request.url || "/", `http://${request.headers.host}`);
    const route = parsedUrl.pathname;
    const sendJson = (code, value) => {
      response.writeHead(code, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(value));
    };

    // Bearer-authenticated control routes for agent automation
    if (route === "/status" || route === "/stop" || route === "/wait") {
      if (request.headers.authorization !== `Bearer ${token}` || request.headers.origin) {
        sendJson(403, { error: "Forbidden" });
        return;
      }
      const expectedMethod = route === "/stop" ? "POST" : "GET";
      if (request.method !== expectedMethod) {
        sendJson(405, { error: "Method not allowed" });
        return;
      }
      if (route === "/status") {
        sendJson(200, statusPayload());
        return;
      }
      if (route === "/stop") {
        sendJson(200, { service: SERVICE_NAME, instance, stopping: true });
        void close();
        return;
      }
      // /wait long-poll endpoint
      const timeoutMs = Number(parsedUrl.searchParams.get("timeoutMs") || "600000");
      if (!Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 3600000) {
        sendJson(400, { error: "Invalid timeoutMs" });
        return;
      }
      if (undeliveredDecision && undeliveredDecision.planHash === current.planHash) {
        const decision = undeliveredDecision;
        undeliveredDecision = null;
        sendJson(200, { service: SERVICE_NAME, instance, status: "decided", decision, decisionPath });
        return;
      }
      const waiter = {
        resolve(decision) {
          clearTimeout(waiter.timer);
          waiters.delete(waiter);
          sendJson(200, { service: SERVICE_NAME, instance, status: "decided", decision, decisionPath });
        },
        close() {
          clearTimeout(waiter.timer);
          waiters.delete(waiter);
          if (!response.writableEnded) {
            sendJson(503, { service: SERVICE_NAME, instance, status: "stopped", decisionPath });
          }
        },
        timer: setTimeout(() => {
          waiters.delete(waiter);
          if (!response.writableEnded) {
            sendJson(200, {
              service: SERVICE_NAME,
              instance,
              status: "timeout",
              revision: current.plan.revision,
              planHash: current.planHash,
              decisionPath,
            });
          }
        }, Math.floor(timeoutMs)),
      };
      waiters.add(waiter);
      request.on("close", () => {
        clearTimeout(waiter.timer);
        waiters.delete(waiter);
      });
      return;
    }

    // Browser submission endpoint (strictly same-origin)
    if (route === "/api/decision") {
      if (request.method !== "POST") {
        sendJson(405, { error: "Method not allowed" });
        return;
      }
      const allowedOrigins = [`http://127.0.0.1:${boundPort}`, `http://localhost:${boundPort}`];
      if (request.headers.origin && !allowedOrigins.includes(request.headers.origin)) {
        sendJson(403, { error: "Cross-origin decision rejected" });
        return;
      }
      try {
        const body = await readJsonBody(request);
        const decision = validateDecisionSubmission(current.plan, body, current.planHash);
        await writeAtomic(decisionPath, JSON.stringify(decision, null, 2));
        lastDecision = decision;

        const activeWaiters = Array.from(waiters);
        const agentListening = activeWaiters.length > 0;
        if (agentListening) {
          undeliveredDecision = null;
          for (const waiter of activeWaiters) waiter.resolve(decision);
        } else {
          undeliveredDecision = decision;
        }

        broadcast();
        sendJson(200, {
          ok: true,
          mode: decision.mode,
          revision: decision.revision,
          planHash: decision.planHash,
          decisionPath,
          agentListening,
          receiptCommand: buildReceiptCommand(current.plan.language, decision.mode, decisionPath),
        });
      } catch (error) {
        const code = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
        sendJson(code, { ok: false, error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (request.method !== "GET") {
      response.writeHead(405).end();
      return;
    }
    if (route === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(current.liveHtml);
      return;
    }
    if (route === "/plan.json") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }).end(current.planRaw);
      return;
    }
    if (route === "/events") {
      response.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", Connection: "keep-alive" });
      response.write(buildEvent());
      clients.add(response);
      request.on("close", () => clients.delete(response));
      return;
    }
    response.writeHead(404).end();
  });

  // Allow /wait long-poll connections beyond Node's 5-minute default requestTimeout; per-waiter timers enforce bounds.
  server.requestTimeout = 0;

  const close = () => {
    if (closePromise) return closePromise;
    closing = true;
    clearInterval(timer);
    clearInterval(heartbeat);
    for (const waiter of Array.from(waiters)) waiter.close();
    for (const client of clients) client.end();
    closePromise = (async () => {
      const forceClose = setTimeout(() => server.closeAllConnections(), 1000);
      await new Promise((resolve) => server.close(resolve));
      clearTimeout(forceClose);
      while (busy) await new Promise((resolve) => setTimeout(resolve, 10));
      try {
        if ((await readState(statePath)).instance === instance) await unlink(statePath);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    })();
    return closePromise;
  };

  await refresh();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });

  receipt = {
    service: SERVICE_NAME,
    instance,
    pid: process.pid,
    url: `http://127.0.0.1:${server.address().port}/`,
    ...files,
  };

  try {
    await writeFile(statePath, JSON.stringify({ ...receipt, token }, null, 2), { mode: 0o600, flag: "wx" });
  } catch (error) {
    await new Promise((resolve) => server.close(resolve));
    throw error;
  }

  timer = setInterval(() => {
    void refresh();
  }, interval);
  heartbeat = setInterval(() => {
    for (const client of clients) client.write(": keepalive\n\n");
  }, 15000);

  return { receipt, close };
};

const parseFlags = (args, allowed) => {
  const flags = new Map();
  for (let i = 0; i < args.length; i += 2) {
    if (!allowed.includes(args[i]) || !args[i + 1] || flags.has(args[i])) {
      throw new Error("Invalid cleanup approval service arguments");
    }
    flags.set(args[i], args[i + 1]);
  }
  return flags;
};

const main = async () => {
  const [command, ...args] = process.argv.slice(2);
  if (command === "status" || command === "stop") {
    const flags = parseFlags(args, ["--state"]);
    process.stdout.write(`${JSON.stringify(await controlApprovalService(command, flags.get("--state")))}\n`);
    return;
  }
  if (command === "wait") {
    const flags = parseFlags(args, ["--state", "--timeout"]);
    const timeoutSec = flags.has("--timeout") ? Number(flags.get("--timeout")) : 600;
    const result = await waitForApprovalDecision({
      statePath: flags.get("--state"),
      timeoutMs: timeoutSec * 1000,
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (command !== "start") {
    throw new Error("Use start, wait, status, or stop");
  }
  const flags = parseFlags(args, ["--plan", "--output", "--decision", "--state", "--port"]);
  const service = await startApprovalService({
    planPath: flags.get("--plan"),
    outputPath: flags.get("--output"),
    decisionPath: flags.get("--decision"),
    statePath: flags.get("--state"),
    port: flags.has("--port") ? Number(flags.get("--port")) : 0,
  });
  process.stdout.write(`${JSON.stringify(service.receipt)}\n`);
  if (service.close) {
    const stop = () => {
      service.close().catch((error) => {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
      });
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
