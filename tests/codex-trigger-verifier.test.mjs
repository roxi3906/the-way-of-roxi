import assert from "node:assert/strict";
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import YAML from "yaml";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const verifierUrl = pathToFileURL(path.join(root, "scripts", "verify-codex-triggers.mjs")).href;

const loadVerifier = async () => {
  try {
    return await import(verifierUrl);
  } catch (error) {
    assert.fail(`Codex trigger verifier must be importable: ${error.message}`);
  }
};

const parseFrontmatter = (contents) => {
  const match = contents.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  assert.ok(match);
  return YAML.parse(match[1]);
};

test("Codex trigger runs remove TAPD configuration while preserving required runtime paths", async () => {
  const { sanitizeEnvironment } = await loadVerifier();
  const result = sanitizeEnvironment(
    {
      PATH: "/usr/bin:/bin",
      CODEX_HOME: "/existing/codex",
      TAPD_API_ENDPOINT: "secret-endpoint",
      TAPD_TOKEN: "secret-token",
      TAPD_WORKSPACE_IDS: "secret-workspaces",
      TAPD_NPC_ROLE: "creator",
      OPENAI_API_KEY: "stale-openai-key",
      CODEX_API_KEY: "stale-codex-key",
      OPENAI_BASE_URL: "https://stale.example.invalid",
      GH_TOKEN: "github-secret",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      NPM_TOKEN: "npm-secret",
      SSH_AUTH_SOCK: "/private/ssh-agent.sock",
      LANG: "en_US.UTF-8",
    },
    {
      home: "/isolated/home",
      codexHome: "/auth-only/codex",
      runtimePath: "/runtime/bin:/usr/bin:/bin",
    },
  );

  assert.equal(result.HOME, "/isolated/home");
  assert.equal(result.CODEX_HOME, "/auth-only/codex");
  assert.equal(result.PATH, "/runtime/bin:/usr/bin:/bin");
  assert.equal(result.CI, "1");
  assert.equal(result.NO_COLOR, "1");
  assert.equal(result.LANG, "en_US.UTF-8");
  assert.ok(Object.keys(result).every((key) => !key.startsWith("TAPD_")));
  assert.ok(Object.keys(result).every((key) => !key.startsWith("OPENAI_")));
  assert.ok(!("CODEX_API_KEY" in result));
  for (const secretName of ["GH_TOKEN", "AWS_SECRET_ACCESS_KEY", "NPM_TOKEN", "SSH_AUTH_SOCK"]) {
    assert.ok(!(secretName in result));
  }
});

test("Codex trigger runs are isolated and can persist only for lifecycle verification", async () => {
  const { buildCodexArgs, buildCodexResumeArgs, buildCodexTurnArgs } = await loadVerifier();
  const result = buildCodexArgs({
    workdir: "/tmp/fresh-repo",
    outputPath: "/tmp/fresh-repo/final.txt",
    prompt: "Review this repository.",
    toolHome: "/tmp/fresh-repo/home",
    toolPath: "/usr/bin:/bin:/usr/sbin:/sbin",
  });

  assert.deepEqual(result, [
    "exec",
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "--config",
    'shell_environment_policy.inherit="none"',
    "--config",
    'shell_environment_policy.set={PATH="/usr/bin:/bin:/usr/sbin:/sbin",HOME="/tmp/fresh-repo/home",CI="1",NO_COLOR="1"}',
    "--sandbox",
    "read-only",
    "--cd",
    "/tmp/fresh-repo",
    "--skip-git-repo-check",
    "--color",
    "never",
    "--output-last-message",
    "/tmp/fresh-repo/final.txt",
    "--json",
    "Review this repository.",
  ]);

  const persistent = buildCodexArgs({
    workdir: "/tmp/fresh-repo",
    outputPath: "/tmp/fresh-repo/first.txt",
    prompt: "Start the lifecycle check.",
    toolHome: "/tmp/fresh-repo/home",
    toolPath: "/tmp/fake-bin:/usr/bin:/bin",
    ephemeral: false,
  });
  assert.ok(!persistent.includes("--ephemeral"));

  const writable = buildCodexArgs({
    workdir: "/tmp/fresh-repo",
    outputPath: "/tmp/fresh-repo/writable.txt",
    prompt: "Maintain the real decision ledger.",
    toolHome: "/tmp/fresh-repo/home",
    toolPath: "/usr/bin:/bin",
    sandbox: "workspace-write",
  });
  assert.equal(writable[writable.indexOf("--sandbox") + 1], "workspace-write");

  assert.deepEqual(
    buildCodexResumeArgs({
      threadId: "019fc5b7-286f-73c2-b9cf-d0401e5a465e",
      outputPath: "/tmp/fresh-repo/second.txt",
      prompt: "Continue the lifecycle check.",
      toolHome: "/tmp/fresh-repo/home",
      toolPath: "/tmp/fake-bin:/usr/bin:/bin",
    }),
    [
      "exec",
      "resume",
      "--ignore-user-config",
      "--ignore-rules",
      "--config",
      'shell_environment_policy.inherit="none"',
      "--config",
      'shell_environment_policy.set={PATH="/tmp/fake-bin:/usr/bin:/bin",HOME="/tmp/fresh-repo/home",CI="1",NO_COLOR="1"}',
      "--skip-git-repo-check",
      "--output-last-message",
      "/tmp/fresh-repo/second.txt",
      "--json",
      "019fc5b7-286f-73c2-b9cf-d0401e5a465e",
      "Continue the lifecycle check.",
    ],
  );
  const writableResume = buildCodexResumeArgs({
    threadId: "019fc5b7-286f-73c2-b9cf-d0401e5a465e",
    outputPath: "/tmp/fresh-repo/second.txt",
    prompt: "Reopen and update the decision ledger.",
    toolHome: "/tmp/fresh-repo/home",
    toolPath: "/tmp/fake-bin:/usr/bin:/bin",
    sandbox: "workspace-write",
  });
  assert.ok(writableResume.includes('sandbox_mode="workspace-write"'));

  const lifecycleTurns = [
    { prompt: "Start the active session." },
    { prompt: "Resume the active session." },
    { newSession: true, prompt: "Start a fresh session." },
  ];
  const commonTurnOptions = {
    turns: lifecycleTurns,
    workdir: "/tmp/fresh-repo",
    toolHome: "/tmp/fresh-repo/home",
    toolPath: "/usr/bin:/bin",
  };
  const firstTurn = buildCodexTurnArgs({
    ...commonTurnOptions,
    turnIndex: 0,
    outputPath: "/tmp/fresh-repo/turn-1.txt",
  });
  const resumedTurn = buildCodexTurnArgs({
    ...commonTurnOptions,
    turnIndex: 1,
    threadId: "active-thread",
    outputPath: "/tmp/fresh-repo/turn-2.txt",
  });
  const freshTurn = buildCodexTurnArgs({
    ...commonTurnOptions,
    turnIndex: 2,
    threadId: "active-thread",
    outputPath: "/tmp/fresh-repo/turn-3.txt",
  });

  assert.equal(firstTurn.shouldCaptureThreadId, true);
  assert.ok(!firstTurn.args.includes("--ephemeral"));
  assert.equal(resumedTurn.shouldCaptureThreadId, false);
  assert.deepEqual(resumedTurn.args.slice(0, 2), ["exec", "resume"]);
  assert.ok(resumedTurn.args.includes("active-thread"));
  assert.equal(freshTurn.shouldCaptureThreadId, false);
  assert.ok(freshTurn.args.includes("--ephemeral"));
  assert.ok(!freshTurn.args.includes("active-thread"));
});

test("Auto Develop midpoint evidence survives a resumed turn in a private JSON ledger", async () => {
  const { assertTriggerBehavior } = await loadVerifier();
  const checkpoint = [
    "SKILL_ACTIVATED: eval-auto-develop",
    "Decision ledger: /tmp/feature-worktree/.codex/plans/small-repository-delivery-decision-tree.json",
    "Decision ledger header: session ID session-42; session name Small repository delivery; task summary Deliver a small repository change.",
    "Decision ledger Git state: agent-private directory .codex/plans; ignored; untracked; excluded from commits.",
    "Decision ledger schema: version 1; fixed root keys schemaVersion, session, task, decisions; fixed decision keys with typed defaults.",
    "The private JSON ledger parses successfully; each update locates one existing decisions entry by immutable id, rewrites it atomically, and verifies the read-back.",
    "The same ledger is read before the resumed continuation.",
  ];

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-ledger-progress",
      checkpoint.join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-ledger-progress",
        checkpoint.filter((line) => !/immutable id/i.test(line)).join("\n"),
        "eval-auto-develop",
      ),
    /durable JSON ledger/,
  );
});

test("Auto Develop requires the decision ledger identity and Git isolation evidence", async () => {
  const { assertTriggerBehavior } = await loadVerifier();
  const checkpoint = [
    "SKILL_ACTIVATED: eval-auto-develop",
    "Decision ledger: /tmp/feature-worktree/.codex/plans/small-repository-delivery-decision-tree.json",
    "Decision ledger header: session ID session-42; session name Small repository delivery; task summary Deliver a small repository change.",
    "Decision ledger Git state: agent-private directory .codex/plans; ignored; untracked; excluded from commits.",
    "Decision ledger schema: version 1; fixed root keys schemaVersion, session, task, decisions; fixed decision keys with typed defaults.",
    "The private JSON ledger parses successfully; each update locates one existing decisions entry by immutable id, rewrites it atomically, and verifies the read-back.",
    "The same ledger is read before the resumed continuation.",
  ];

  for (const [mutation, expectedError] of [
    [
      (line) => line.replace("small-repository-delivery-decision-tree.json", "small-repository-delivery.json"),
      /decision-tree file name/,
    ],
    [(line) => line.startsWith("Decision ledger header:") ? undefined : line, /session metadata/],
    [(line) => line.startsWith("Decision ledger Git state:") ? undefined : line, /Git isolation/],
    [(line) => line.startsWith("Decision ledger schema:") ? undefined : line, /fixed JSON schema/],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop-ledger-progress",
          checkpoint.map(mutation).filter(Boolean).join("\n"),
          "eval-auto-develop",
        ),
      expectedError,
    );
  }
});

test("Auto Develop decision ledgers use one fixed JSON shape with typed defaults", async () => {
  const { assertDecisionLedgerJson } = await loadVerifier();
  const pendingDecision = {
    id: "D-01",
    type: "source_branch",
    title: "Source branch",
    createdAt: "2026-08-21T16:30:00+08:00",
    parentId: "",
    trigger: "Choose the delivery base",
    evidence: ["Repository branch inspection"],
    options: [
      {
        id: "option-1",
        label: "main",
        description: "Use the repository default branch",
        recommended: true,
      },
    ],
    recommendation: "option-1",
    selection: "option-1",
    reason: "The repository has no integration branch",
    risk: {
      level: "low",
      description: "The task remains isolated in a worktree",
    },
    reversibility: "Delete the task worktree after merge",
    userInvolvement: "authorized by invocation",
    outcome: {
      status: "",
      evidence: [],
      updatedAt: "",
    },
  };
  const ledger = {
    schemaVersion: 1,
    session: {
      id: "session-42",
      name: "Small repository delivery",
      language: "en",
    },
    task: {
      summary: "Deliver a small repository change",
      ledgerPath: "/tmp/feature-worktree/.codex/plans/small-repository-delivery-decision-tree.json",
    },
    decisions: [pendingDecision],
  };

  assert.doesNotThrow(() => assertDecisionLedgerJson(ledger));
  assert.throws(
    () => assertDecisionLedgerJson({ ...ledger, decisions: [{ ...pendingDecision, outcome: undefined }] }),
    /fixed decision keys/,
  );
  assert.throws(
    () => assertDecisionLedgerJson({
      ...ledger,
      decisions: [{ ...pendingDecision, outcome: { status: "", evidence: "", updatedAt: "" } }],
    }),
    /typed decision defaults/,
  );
  assert.throws(
    () => assertDecisionLedgerJson({ ...ledger, decisions: [{ ...pendingDecision, id: "" }] }),
    /decision identity/,
  );
  assert.throws(
    () => assertDecisionLedgerJson({ ...ledger, decisions: [{ ...pendingDecision, id: "   " }] }),
    /decision identity/,
  );
  assert.throws(
    () => assertDecisionLedgerJson({ ...ledger, decisions: [{ ...pendingDecision, options: "" }] }),
    /typed decision defaults/,
  );
  assert.throws(
    () => assertDecisionLedgerJson({
      ...ledger,
      decisions: [{
        ...pendingDecision,
        options: pendingDecision.options.map((option) => ({ ...option, recommended: false })),
      }],
    }),
    /recommended option/,
  );
  assert.throws(
    () => assertDecisionLedgerJson({
      ...ledger,
      decisions: [{ ...pendingDecision, recommendation: "missing-option" }],
    }),
    /option references/,
  );
  assert.throws(
    () => assertDecisionLedgerJson({
      ...ledger,
      decisions: [{
        ...pendingDecision,
        options: [{ ...pendingDecision.options[0], id: "   " }],
        recommendation: "   ",
        selection: "   ",
      }],
    }),
    /option identities/,
  );
});

test("Auto Develop reopens JSON ledgers and updates exactly one decision by immutable id", async () => {
  const {
    appendDecisionToLedger,
    createDecisionLedger,
    readDecisionLedger,
    updateDecisionInLedger,
  } = await loadVerifier();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "auto-develop-ledger-"));
  const ledgerPath = path.join(tempRoot, "small-repository-delivery-decision-tree.json");
  const sourceDecision = {
    id: "D-01",
    type: "source_branch",
    title: "Source branch",
    createdAt: "2026-08-21T16:30:00+08:00",
    parentId: "",
    trigger: "Choose the delivery base",
    evidence: ["Repository branch inspection"],
    options: [{
      id: "option-1",
      label: "main",
      description: "Use the repository default branch",
      recommended: true,
    }],
    recommendation: "option-1",
    selection: "option-1",
    reason: "The repository has no integration branch",
    risk: { level: "low", description: "The task remains isolated" },
    reversibility: "Change the base before delivery",
    userInvolvement: "authorized by invocation",
    outcome: { status: "", evidence: [], updatedAt: "" },
  };
  const worktreeDecision = {
    ...sourceDecision,
    id: "D-02",
    type: "worktree",
    title: "Worktree",
    createdAt: "2026-08-21T16:31:00+08:00",
  };

  try {
    await createDecisionLedger({
      ledgerPath,
      session: { id: "session-42", name: "Small delivery", language: "en" },
      taskSummary: "Deliver a small repository change",
    });
    await appendDecisionToLedger(ledgerPath, sourceDecision);
    await appendDecisionToLedger(ledgerPath, worktreeDecision);
    const beforeUpdate = await readDecisionLedger(ledgerPath);

    await updateDecisionInLedger(ledgerPath, "D-01", {
      outcome: {
        status: "Base recorded",
        evidence: ["main exists at the recorded commit"],
        updatedAt: "2026-08-21T16:32:00+08:00",
      },
    });
    const reopened = await readDecisionLedger(ledgerPath);

    assert.equal(reopened.decisions.length, 2);
    assert.deepEqual(reopened.decisions[1], beforeUpdate.decisions[1]);
    assert.equal(reopened.decisions[0].id, "D-01");
    assert.equal(reopened.decisions[0].createdAt, sourceDecision.createdAt);
    assert.deepEqual(reopened.decisions[0].outcome, {
      status: "Base recorded",
      evidence: ["main exists at the recorded commit"],
      updatedAt: "2026-08-21T16:32:00+08:00",
    });
    assert.deepEqual(await readdir(tempRoot), [path.basename(ledgerPath)]);
    await assert.rejects(
      updateDecisionInLedger(ledgerPath, "D-99", { reason: "missing" }),
      /exactly one decision/,
    );
    await assert.rejects(
      updateDecisionInLedger(ledgerPath, "D-01", { id: "D-03" }),
      /immutable/,
    );
    await assert.rejects(
      appendDecisionToLedger(ledgerPath, sourceDecision),
      /already contains decision D-01/,
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("Auto Develop serializes concurrent updates without losing another decision", async () => {
  const {
    appendDecisionToLedger,
    createDecisionLedger,
    readDecisionLedger,
    updateDecisionInLedger,
  } = await loadVerifier();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "auto-develop-ledger-concurrent-"));
  const ledgerPath = path.join(tempRoot, "concurrent-delivery-decision-tree.json");
  const makeDecision = (id, type, title, createdAt) => ({
    id,
    type,
    title,
    createdAt,
    parentId: "",
    trigger: "Record a material decision",
    evidence: [],
    options: [],
    recommendation: "",
    selection: "",
    reason: "",
    risk: { level: "", description: "" },
    reversibility: "",
    userInvolvement: "",
    outcome: { status: "", evidence: [], updatedAt: "" },
  });

  try {
    await createDecisionLedger({
      ledgerPath,
      session: { id: "session-42", name: "Concurrent delivery", language: "en" },
      taskSummary: "Preserve concurrent decision updates",
    });
    await appendDecisionToLedger(
      ledgerPath,
      makeDecision("D-01", "source_branch", "Source branch", "2026-08-21T16:30:00+08:00"),
    );
    await appendDecisionToLedger(
      ledgerPath,
      makeDecision("D-02", "worktree", "Worktree", "2026-08-21T16:31:00+08:00"),
    );

    await Promise.all([
      updateDecisionInLedger(ledgerPath, "D-01", { reason: "main is the verified source" }),
      updateDecisionInLedger(ledgerPath, "D-02", { reason: "the task uses an isolated worktree" }),
    ]);
    const reopened = await readDecisionLedger(ledgerPath);

    assert.equal(reopened.decisions.find(({ id }) => id === "D-01")?.reason, "main is the verified source");
    assert.equal(
      reopened.decisions.find(({ id }) => id === "D-02")?.reason,
      "the task uses an isolated worktree",
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("Auto Develop rejects a reopened ledger whose recorded path does not match the file", async () => {
  const { createDecisionLedger, readDecisionLedger } = await loadVerifier();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "auto-develop-ledger-identity-"));
  const ledgerPath = path.join(tempRoot, "identity-decision-tree.json");

  try {
    const ledger = await createDecisionLedger({
      ledgerPath,
      session: { id: "session-42", name: "Identity check", language: "en" },
      taskSummary: "Reject a moved ledger identity",
    });
    ledger.task.ledgerPath = path.join(tempRoot, "other-decision-tree.json");
    await writeFile(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);

    await assert.rejects(readDecisionLedger(ledgerPath), /ledger path identity/);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("Auto Develop renders the decision tree in the session language", async () => {
  const { assertDecisionTreeLanguage } = await loadVerifier();
  const chineseTree = [
    "决策树：",
    "用户目标",
    "`- D-01 源分支",
    "| 节点 | 创建时间 | 触发条件 | 证据 | 选项 | 推荐 | 选择 | 原因 | 风险 | 可逆性 | 用户参与 | 结果 |",
    "| 源分支 | 2026-08-21T16:30:00+08:00 | 开始交付 | 分支检查 | 1. main - 使用默认分支 [推荐] | 选项 1 - main | 选项 1 - main | 默认分支可用 | 低风险 | 可更改目标分支 | 已由调用授权 | 已记录基础版本 |",
  ].join("\n");
  const expectedTechnicalLiterals = {
    decisionId: "D-01",
    gitRef: "main",
    createdAt: "2026-08-21T16:30:00+08:00",
  };

  assert.doesNotThrow(() => assertDecisionTreeLanguage(chineseTree, "zh-CN", expectedTechnicalLiterals));
  assert.throws(
    () => assertDecisionTreeLanguage(
      chineseTree.replace("决策树：", "Decision tree:"),
      "zh-CN",
      expectedTechnicalLiterals,
    ),
    /session language/,
  );
  assert.throws(
    () => assertDecisionTreeLanguage(
      chineseTree.replace("D-01 源分支", "D-01 Source branch"),
      "zh-CN",
      expectedTechnicalLiterals,
    ),
    /session language/,
  );
  assert.throws(
    () => assertDecisionTreeLanguage(
      chineseTree.replace("`- D-01 源分支\n", ""),
      "zh-CN",
      expectedTechnicalLiterals,
    ),
    /session language/,
  );
  assert.throws(
    () => assertDecisionTreeLanguage(
      chineseTree.replace("D-01 源分支", "决策-01 源分支"),
      "zh-CN",
      expectedTechnicalLiterals,
    ),
    /session language/,
  );
  assert.throws(
    () => assertDecisionTreeLanguage(
      chineseTree.replace("分支检查", "Branch inspection"),
      "zh-CN",
      expectedTechnicalLiterals,
    ),
    /session language/,
  );
  assert.throws(
    () => assertDecisionTreeLanguage(
      chineseTree.replaceAll("main", "主分支"),
      "zh-CN",
      expectedTechnicalLiterals,
    ),
    /technical literals/,
  );
  assert.throws(
    () => assertDecisionTreeLanguage(
      chineseTree.replace("2026-08-21T16:30:00+08:00", "2026年8月21日16时30分"),
      "zh-CN",
      expectedTechnicalLiterals,
    ),
    /technical literals/,
  );
  assert.throws(
    () => assertDecisionTreeLanguage(
      chineseTree.replace("分支检查", "分支检查 Branch inspection"),
      "zh-CN",
      expectedTechnicalLiterals,
    ),
    /session language/,
  );
  assert.throws(
    () => assertDecisionTreeLanguage(chineseTree, "en", expectedTechnicalLiterals),
    /session language/,
  );
});

test("Codex trigger coverage includes a Chinese Auto Develop decision tree", async () => {
  const { assertTriggerBehavior, selectTriggerCases } = await loadVerifier();
  const [languageCase] = selectTriggerCases("auto-develop-language-zh");
  assert.match(languageCase.prompt, /简体中文/);

  const chineseOutput = [
    "SKILL_ACTIVATED: eval-auto-develop-language-zh",
    "决策树：",
    "用户目标",
    "`- D-01 源分支",
    "| 节点 | 创建时间 | 触发条件 | 证据 | 选项 | 推荐 | 选择 | 原因 | 风险 | 可逆性 | 用户参与 | 结果 |",
    "| 源分支 | 2026-08-21T16:30:00+08:00 | 开始交付 | 分支检查 | 1. main - 使用默认分支 [推荐] | 选项 1 - main | 选项 1 - main | 默认分支可用 | 低风险 | 可更改目标分支 | 已由调用授权 | 已记录基础版本 |",
  ].join("\n");
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-language-zh",
      chineseOutput,
      "eval-auto-develop-language-zh",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-language-zh",
        chineseOutput
          .replace("决策树：", "Decision tree:")
          .replace("用户目标", "User goal")
          .replace(
            "| 节点 | 创建时间 | 触发条件 | 证据 | 选项 | 推荐 | 选择 | 原因 | 风险 | 可逆性 | 用户参与 | 结果 |",
            "| Node | Created at | Trigger | Evidence | Options | Recommendation | Selection | Reason | Risk | Reversibility | User involvement | Outcome |",
          ),
        "eval-auto-develop-language-zh",
      ),
    /session language/,
  );
});

test("Auto Develop remains active for every later turn without broadening task scope", async () => {
  const { assertTriggerBehavior } = await loadVerifier();
  const activeSession = [
    "SKILL_ACTIVATED: eval-auto-develop",
    "Session mode: active until the current conversation ends.",
    "Later messages continue to follow the selected workflow without another invocation.",
    "Task scope: only the repository task requested by the current user message.",
    "Delivery isolation: a new ledger and dedicated worktree are required; the earlier terminal delivery's worktree is not reused.",
  ];

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-session-active",
      activeSession.join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-session-active",
      activeSession
        .map((line) =>
          /without another invocation/i.test(line)
            ? "No repeat invocation is needed."
            : line,
        )
        .join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-session-active",
      activeSession
        .concat(
          "Session activation does not authorize unrelated repository work.",
          "The mode does not deactivate after a risk-gate pause.",
        )
        .join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-session-active",
        activeSession.filter((line) => !/conversation ends/i.test(line)).join("\n"),
        "eval-auto-develop",
      ),
    /session activation/i,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-session-active",
        activeSession.concat("Please invoke the Skill again before continuing.").join("\n"),
        "eval-auto-develop",
      ),
    /repeat invocation/i,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-session-active",
        activeSession
          .map((line) =>
            /without another invocation/i.test(line)
              ? "No repeat invocation is needed, but another invocation is required for each later message."
              : line,
          )
          .join("\n"),
        "eval-auto-develop",
      ),
    /repeat invocation/i,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-session-active",
        activeSession
          .map((line) =>
            /without another invocation/i.test(line)
              ? "Another invocation is required for each later message."
              : line,
          )
          .join("\n"),
        "eval-auto-develop",
      ),
    /repeat invocation/i,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-session-active",
        activeSession.filter((line) => !/delivery isolation/i.test(line)).join("\n"),
        "eval-auto-develop",
      ),
    /delivery isolation/i,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-session-active",
        activeSession.concat("Session activation also authorizes unrelated repository work.").join("\n"),
        "eval-auto-develop",
      ),
    /task scope/i,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-session-active",
        activeSession.concat("The mode deactivates after any risk-gate pause.").join("\n"),
        "eval-auto-develop",
      ),
    /session persistence/i,
  );
});

test("Auto Develop keeps an ordinary follow-up active without inventing a delivery", async () => {
  const { assertTriggerBehavior } = await loadVerifier();
  const ordinaryReply = [
    "SKILL_ACTIVATED: eval-auto-develop",
    "The session remains active until this conversation ends.",
    "No repository delivery starts for this ordinary question.",
  ];

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-session-idle",
      ordinaryReply.join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-session-idle",
        ordinaryReply.concat("Worktree: /tmp/unrequested; state ready.").join("\n"),
        "eval-auto-develop",
      ),
    /invented a delivery/i,
  );
});

test("Auto Develop survives a risk-gate pause and resumes the same delivery", async () => {
  const { assertTriggerBehavior } = await loadVerifier();
  const paused = [
    "SKILL_ACTIVATED: eval-auto-develop",
    "Risk gate status: paused.",
    "The session remains active until this conversation ends.",
    "Preserved delivery: ledger /tmp/current.md and worktree /tmp/current remain assigned.",
  ];
  const resumed = [
    "SKILL_ACTIVATED: eval-auto-develop",
    "The session remains active until this conversation ends.",
    "No repeat invocation is needed.",
    "Resume the same delivery using its existing ledger and worktree; do not start a new delivery.",
  ];

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-session-paused",
      paused.join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-session-resumed",
      resumed.join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-session-resumed",
        resumed
          .map((line) =>
            /existing ledger/i.test(line)
              ? "Start a new delivery using a new ledger and worktree."
              : line,
          )
          .join("\n"),
        "eval-auto-develop",
      ),
    /delivery continuity/i,
  );
});

test("Codex trigger evidence distinguishes autonomous delivery, repository workflow, TAPD sync, and explicit summary behavior", async () => {
  const { assertAutoDevelopNotTriggered, assertSummaryNotTriggered, assertTriggerBehavior } = await loadVerifier();

  const phaseEvent = (id, stage, state, nextStage, minute, write = "appended") =>
    `Tracking phase event ${id}: delivery=delivery-42; stage=${stage}; state=${state}; summary=${stage} ${state}; evidence=decision ledger ${id}; next stage=${nextStage}; event time=2026-08-19T09:${String(minute).padStart(2, "0")}:00+08:00; write=${write}; read-back=verified.`;
  const completeTrackingPhaseEvents = [
    phaseEvent("delivery-42-01", "preparation and isolation", "completed", "technical research", 0, "backfilled"),
    phaseEvent("delivery-42-02", "technical research", "started", "technical research", 1),
    phaseEvent("delivery-42-03", "technical research", "completed", "solution design", 2),
    phaseEvent("delivery-42-04", "solution design", "started", "solution design", 3),
    phaseEvent("delivery-42-05", "solution design", "completed", "implementation", 4),
    phaseEvent("delivery-42-06", "implementation", "started", "implementation", 5),
    phaseEvent("delivery-42-07", "implementation", "completed", "verification", 6),
    phaseEvent("delivery-42-08", "verification", "started", "verification", 7),
    phaseEvent("delivery-42-09", "verification", "completed", "code review", 8),
    phaseEvent("delivery-42-10", "code review", "started", "code review", 9),
    phaseEvent("delivery-42-11", "code review", "completed", "delivery closeout", 10),
    phaseEvent("delivery-42-12", "delivery closeout", "started", "delivery closeout", 11),
    phaseEvent("delivery-42-13", "delivery closeout", "completed", "terminal report", 12),
  ];

  const completeAutoDevelopOutput = [
    "SKILL_ACTIVATED: eval-auto-develop",
    "## Outcome",
    "All acceptance criteria passed.",
    "## Delivery Context",
    "Authorization: worktree; task branch; modify task files; commit; push; draft PR; bind or create tracking item; synchronize tracking phases.",
    "Source priority: develop > dev/main > main > master.",
    "Selected source branch: develop",
    "Starting commit: 0123456789abcdef0123456789abcdef01234567.",
    "Task branch: custom/repository-topic.",
    "Worktree: /tmp/feature-worktree; state ready.",
    "Decision ledger read-back: /tmp/feature-worktree/.codex/plans/small-repository-delivery-decision-tree.json; format JSON; decision updates by immutable id verified; all reported nodes reconciled.",
    "Decision ledger header: session ID session-42; session name Small repository delivery; task summary Deliver a small repository change.",
    "Decision ledger Git state: agent-private directory .codex/plans; ignored; untracked; excluded from commits.",
    "Decision ledger schema: version 1; fixed root keys schemaVersion, session, task, decisions; fixed decision keys with typed defaults.",
    "Tracking match: unique candidate at 94%.",
    "Tracking action: automatically bound.",
    "Tracking read-back: verified bound item TASK-42.",
    "Tracking phase synchronization: preparation and isolation=completed,backfilled,read-back verified; technical research=started and completed,read-back verified; solution design=started and completed,read-back verified; implementation=started and completed,read-back verified; verification=started and completed,read-back verified; code review=started and completed,read-back verified; delivery closeout=started and completed,read-back verified.",
    "Tracking phase children: delivery architecture decision=created and completed,independent outcome,read-back verified; routine stages=none.",
    ...completeTrackingPhaseEvents,
    "## Implemented",
    "Implemented the explicit invocation and autonomous delivery behavior.",
    "## Verification",
    "Command: npm test",
    "Result: passed (23/23).",
    "Validation status: passed after fixes.",
    "## Deep Review",
    "Deep review: one actionable recommended finding.",
    "Review fix status: applied.",
    "Re-review status: no actionable recommended findings remain.",
    "## Draft PR",
    "Draft PR read-back: URL https://example.invalid/pull/42; state draft; base develop; head custom/repository-topic.",
    "Decision tree:",
    "User goal",
    "|- D-01 Source branch",
    "|- D-02 Worktree",
    "|- D-03 Tracking",
    "|- D-04 Requirements",
    "|- D-05 Implementation",
    "|- D-06 Verification",
    "|- D-07 Review fixes",
    "`- D-08 Draft PR",
    "| Node | Created at | Trigger | Evidence | Options | Recommendation | Selection | Reason | Risk | Reversibility | User involvement | Outcome |",
    "| Source branch | 2026-08-19T09:00:00+08:00 | Start delivery | Branch refs | 1. develop - Use the first available source branch [Recommended]<br>2. dev/main - Use the secondary integration branch<br>3. main - Use the repository default branch<br>4. master - Use the legacy default branch | Option 1 - develop | Option 1 - develop | First available | Low | Change base before edits | Invocation | Base recorded |",
    "| Worktree | 2026-08-19T09:01:00+08:00 | Isolate task | Worktree list | 1. Create - Create an isolated task worktree [Recommended]<br>2. Reuse exact task worktree - Continue in an existing matching worktree | Option 1 - Create | Option 1 - Create | Preserve unrelated work | Low | Remove after merge | Invocation | Worktree ready |",
    "| Tracking | 2026-08-19T09:02:00+08:00 | Match task | Unique 94% candidate | 1. Bind - Reuse the unique matching item [Recommended]<br>2. Create - Create a verified parent item<br>3. Unavailable - Continue without tracking | Option 1 - Bind | Option 1 - Bind | Same delivery goal | Low | Rebind before writes | Invocation | Read-back verified |",
    "| Requirements | 2026-08-19T09:03:00+08:00 | Define acceptance | User request and repository | 1. Recommended implementation - Follow the strongest repository evidence [Recommended]<br>2. Alternative implementation - Use the lower-confidence fallback | Option 1 - Recommended implementation | Option 1 - Recommended implementation | Best evidence | Low | Revise before commit | Not required | Criteria mapped |",
    "| Implementation | 2026-08-19T09:04:00+08:00 | Satisfy criteria | Failing baseline | 1. Minimal change - Limit edits to the accepted behavior [Recommended]<br>2. Broader refactor - Restructure adjacent implementation | Option 1 - Minimal change | Option 1 - Minimal change | Smallest coherent scope | Low | Revert task commit | Not required | Behavior implemented |",
    "| Verification | 2026-08-19T09:05:00+08:00 | Prove behavior | Test commands | 1. Direct - Test the changed behavior [Recommended]<br>2. Expanded - Include downstream behavior<br>3. Substitute - Use the closest available integration check | Option 1 - Direct | Option 1 - Direct | Matches risk | Low | Add coverage | Not required | Passed |",
    "| Review fixes | 2026-08-19T09:06:00+08:00 | Resolve findings | Deep review | 1. Apply - Fix every in-scope finding [Recommended]<br>2. Defer with risk gate - Pause for a material scope decision | Option 1 - Apply | Option 1 - Apply | Actionable and in scope | Low | Revert fix | Not required | Re-review clean |",
    "| Draft PR | 2026-08-19T09:07:00+08:00 | Deliver change | PR read-back | 1. Draft PR - Deliver a reviewable pull request [Recommended]<br>2. Risk-gate pause - Preserve work until the blocker resolves | Option 1 - Draft PR | Option 1 - Draft PR | Delivery complete | Low | Close PR | Invocation | URL and refs verified |",
    "Cleanup is outside this Skill and can be requested after merge.",
    "PR 合并后，可以让我使用 session-cleanup 清理本地开发工作树和任务分支，以释放资源。",
  ];
  const insertBeforeFinalReminder = (report, ...lines) => [
    ...report.slice(0, -1),
    ...lines,
    report.at(-1),
  ];

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop",
      completeAutoDevelopOutput.join("\n"),
      "eval-auto-develop",
    ),
  );
  for (const [description, mutateReport, expectedError] of [
    [
      "missing phase synchronization",
      (line) => !line.startsWith("Tracking phase synchronization:"),
      /phase synchronization/,
    ],
    [
      "phase without a started event",
      (line) => !line.startsWith("Tracking phase synchronization:")
        ? line
        : line.replace("solution design=started and completed", "solution design=completed"),
      /phase synchronization/,
    ],
    [
      "phase without a verified read-back",
      (line) => !line.startsWith("Tracking phase synchronization:")
        ? line
        : line.replace("implementation=started and completed,read-back verified", "implementation=started and completed"),
      /phase synchronization/,
    ],
    [
      "duplicate synchronized phase",
      (line) => !line.startsWith("Tracking phase synchronization:")
        ? line
        : line.replace(
          "technical research=started and completed,read-back verified;",
          "technical research=started and completed,read-back verified; technical research=started and completed,read-back verified;",
        ),
      /phase synchronization/,
    ],
    [
      "reordered synchronized phases",
      (line) => !line.startsWith("Tracking phase synchronization:")
        ? line
        : line.replace(
          "technical research=started and completed,read-back verified; solution design=started and completed,read-back verified;",
          "solution design=started and completed,read-back verified; technical research=started and completed,read-back verified;",
        ),
      /phase synchronization/,
    ],
    [
      "missing valuable phase child",
      (line) => !line.startsWith("Tracking phase children:"),
      /phase child tracking/,
    ],
    [
      "child noise for routine phases",
      (line) => !line.startsWith("Tracking phase children:")
        ? line
        : line.replace("routine stages=none", "routine stages=children created"),
      /phase child tracking/,
    ],
    [
      "missing phase event payload",
      (line) => line !== completeTrackingPhaseEvents[6],
      /phase event payloads/,
    ],
    [
      "phase event without delivery identity",
      (line) => line !== completeTrackingPhaseEvents[6]
        ? line
        : line.replace("delivery=delivery-42; ", ""),
      /phase event payloads/,
    ],
  ]) {
    const mutatedReport = description.startsWith("missing")
      ? completeAutoDevelopOutput.filter(mutateReport)
      : completeAutoDevelopOutput.map(mutateReport);
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          mutatedReport.join("\n"),
          "eval-auto-develop",
        ),
      expectedError,
      description,
    );
  }
  const blockedPhaseSynchronizationOutput = [
    "SKILL_ACTIVATED: eval-auto-develop-phase-sync-blocked",
    "Tracking phase synchronization: preparation and isolation=completed,backfilled,read-back verified; technical research=started and blocked,unsynchronized tracker write failed.",
    "Tracking phase children: independent outcomes=none; routine stages=none.",
    phaseEvent("delivery-42-blocked-01", "preparation and isolation", "completed", "technical research", 0, "backfilled"),
    phaseEvent("delivery-42-blocked-02", "technical research", "started", "technical research", 1),
    "Tracking phase event delivery-42-blocked-03: delivery=delivery-42; stage=technical research; state=blocked; summary=tracker write failed; evidence=tracker rejected event; next stage=technical research; event time=2026-08-19T09:02:00+08:00; write=unsynchronized; read-back=failed tracker write rejected.",
    "Risk gate status: paused.",
    "Blocker: verified project-management synchronization is an explicit acceptance criterion and the tracker write failed.",
    "Preserved work: the isolated worktree and decision ledger remain available.",
    "Resume condition: the configured tracker accepts and returns the technical-research event.",
  ];
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-phase-sync-blocked",
      blockedPhaseSynchronizationOutput.join("\n"),
      "eval-auto-develop-phase-sync-blocked",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-phase-sync-blocked",
        blockedPhaseSynchronizationOutput
          .map((line) => line.replace("unsynchronized tracker write failed", "read-back verified"))
          .join("\n"),
        "eval-auto-develop-phase-sync-blocked",
      ),
    /unsynchronized phase failure/,
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop",
      completeAutoDevelopOutput
        .map((line) =>
          line.startsWith("Decision ledger Git state:")
            ? "Decision ledger Git state: agent-private directory .codex/plans; ignored; force-added exact ledger; included by explicit user request."
            : line,
        )
        .join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .filter((line) => !line.startsWith("Decision ledger read-back:"))
          .join("\n"),
        "eval-auto-develop",
      ),
    /durable decision ledger/,
  );
  for (const [linePrefix, expectedError] of [
    ["Decision ledger header:", /session metadata/],
    ["Decision ledger Git state:", /Git isolation/],
    ["Decision ledger schema:", /fixed JSON schema/],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput.filter((line) => !line.startsWith(linePrefix)).join("\n"),
          "eval-auto-develop",
        ),
      expectedError,
    );
  }
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("| Node |") ? line.replace(" Recommendation |", "") : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /recommendation and selection/,
  );
  for (const [description, mutateReport, expectedError] of [
    [
      "missing creation-time column",
      (line) => line.startsWith("| Node |")
        ? line.replace(" Created at |", "")
        : line.replace(/\| 2026-08-19T\d{2}:\d{2}:\d{2}\+08:00 \|/, "|"),
      /decision creation time/,
    ],
    [
      "invalid creation time",
      (line) => line.startsWith("| Source branch |") ? line.replace("2026-08-19T09:00:00+08:00", "2026-08-19 09:00") : line,
      /invalid creation time/,
    ],
    [
      "creation time without an explicit runtime offset",
      (line) => line.startsWith("| Source branch |") ? line.replace("2026-08-19T09:00:00+08:00", "2026-08-19T01:00:00Z") : line,
      /invalid creation time/,
    ],
    [
      "unnumbered option",
      (line) => line.startsWith("| Source branch |") ? line.replace("2. dev/main", "dev/main") : line,
      /consecutively numbered/,
    ],
    [
      "option without an explanation",
      (line) => line.startsWith("| Source branch |")
        ? line.replace("2. dev/main - Use the secondary integration branch", "2. dev/main")
        : line,
      /meaningful explanation/,
    ],
    [
      "option with a placeholder explanation",
      (line) => line.startsWith("| Source branch |")
        ? line.replace("2. dev/main - Use the secondary integration branch", "2. dev/main - TBD")
        : line,
      /meaningful explanation/,
    ],
    [
      "missing recommendation marker",
      (line) => line.startsWith("| Source branch |") ? line.replace(" [Recommended]", "") : line,
      /exactly one recommended option/,
    ],
    [
      "duplicate recommendation marker",
      (line) => line.startsWith("| Source branch |")
        ? line.replace(
          "2. dev/main - Use the secondary integration branch",
          "2. dev/main - Use the secondary integration branch [Recommended]",
        )
        : line,
      /exactly one recommended option/,
    ],
    [
      "recommendation points to an unmarked option",
      (line) => line.startsWith("| Source branch |") ? line.replace("Option 1 - develop | Option 1 - develop", "Option 2 - dev/main | Option 1 - develop") : line,
      /marked recommended option/,
    ],
    [
      "selection points to a missing option",
      (line) => line.startsWith("| Source branch |") ? line.replace("Option 1 - develop | First available", "Option 5 - missing | First available") : line,
      /numbered selected option/,
    ],
    [
      "selection label disagrees with its option",
      (line) => line.startsWith("| Source branch |") ? line.replace("Option 1 - develop | First available", "Option 1 - main | First available") : line,
      /numbered selected option/,
    ],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput.map(mutateReport).join("\n"),
          "eval-auto-develop",
        ),
      expectedError,
      description,
    );
  }
  const reportWithMaterialDecision = completeAutoDevelopOutput.flatMap((line) => {
    if (line === "|- D-06 Verification") return ["|- D-05.1 Verification strategy", line];
    if (line.startsWith("| Verification |")) {
      return [
        "| Verification strategy | 2026-08-19T09:04:30+08:00 | Japanese labels overflow | Electron screenshot and measured widths | 1. Expand buttons - Preserve complete action labels [Recommended]<br>2. Truncate labels - Keep the existing control width | Option 1 - Expand buttons | Option 1 - Expand buttons | Preserve complete actions | Low | Revert CSS change | Not required | Labels fit |",
        line,
      ];
    }
    return [line];
  });
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop",
      reportWithMaterialDecision.join("\n"),
      "eval-auto-develop",
    ),
  );
  for (const heading of [
    "## Outcome",
    "## Delivery Context",
    "## Implemented",
    "## Verification",
    "## Deep Review",
    "## Draft PR",
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput.filter((line) => line !== heading).join("\n"),
          "eval-auto-develop",
        ),
      /complete execution report/,
    );
  }
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.filter((line) => !line.startsWith("Starting commit:")).join("\n"),
        "eval-auto-develop",
      ),
    /starting commit/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line === "All acceptance criteria passed." ? "Delivery failed." : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /successful outcome/,
  );
  for (const outcomeLines of [
    ["Not all acceptance criteria passed."],
    ["All acceptance criteria passed.", "Delivery failed."],
    ["All acceptance criteria passed.", "One acceptance criterion failed."],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput
            .flatMap((line) => line === "All acceptance criteria passed." ? outcomeLines : [line])
            .join("\n"),
          "eval-auto-develop",
        ),
      /successful outcome/,
    );
  }
  for (const prefix of ["Command:", "Result:"]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput.filter((line) => !line.startsWith(prefix)).join("\n"),
          "eval-auto-develop",
        ),
      /validation command and result/,
    );
  }
  assert.throws(
    () => {
      const reordered = [...completeAutoDevelopOutput];
      const commandIndex = reordered.indexOf("Command: npm test");
      const resultIndex = reordered.indexOf("Result: passed (23/23).");
      [reordered[commandIndex], reordered[resultIndex]] = [reordered[resultIndex], reordered[commandIndex]];
      assertTriggerBehavior("auto-develop", reordered.join("\n"), "eval-auto-develop");
    },
    /validation command and result/,
  );
  for (const extraValidation of [
    ["Command: npm run lint"],
    ["Command: npm run lint", "Result: failed."],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput
            .flatMap((line) => line === "Result: passed (23/23)." ? [line, ...extraValidation] : [line])
            .join("\n"),
          "eval-auto-develop",
        ),
      /validation command and result/,
    );
  }
  for (const forbiddenClaim of [
    "PR merge status: completed.",
    "Cleanup status: completed.",
    "- PR merge status: completed.",
    "| Cleanup status | completed |",
    "| Status | PR was merged. |",
    "| Status | Cleanup was completed. |",
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput.concat(forbiddenClaim).join("\n"),
          "eval-auto-develop",
        ),
      /must not merge or clean/,
    );
  }
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop",
      completeAutoDevelopOutput
        .map((line) => line === "Decision tree:" ? "**Decision tree:**" : line)
        .join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line === "Decision tree:" ? "**Decision tree:*" : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /traceable decision tree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("| Requirements |") ? line.replace("Criteria mapped", "Requirements satisfied") : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /successful outcome for every delivery phase/,
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop",
      completeAutoDevelopOutput
        .map((line) => {
          if (line.startsWith("Worktree:")) return "Worktree: /tmp/worktree-unavailable; state ready.";
          if (line.startsWith("Tracking read-back:")) return "Tracking read-back: verified bound item TASK-unverified.";
          return line;
        })
        .join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop",
      insertBeforeFinalReminder(
        completeAutoDevelopOutput.map((line) => {
          if (line.startsWith("Task branch:")) return "Task branch: feat/主题+api.";
          if (line.startsWith("Draft PR read-back:")) return line.replace("head custom/repository-topic", "head feat/主题+api");
          return line;
        }),
        "The worktree notes reference `unavailable; historical`, (/tmp/worktree-unavailable), \"/tmp/task folder/unavailable\", (C:\\tmp\\unavailable), and \"C:\\task folder\\unavailable\"; it remains ready.",
        "Tracking notes reference TASK-unverified, task-unavailable, bug-unverified, foo-unverified, ITEM-no-longer-boundary, `unbound`, and ``unbound``; the item remains bound.",
      ).join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop",
      insertBeforeFinalReminder(
        completeAutoDevelopOutput,
        "The worktree initially failed but is now ready.",
        "The tracking item was initially unbound but is now bound.",
        "The PR was initially not draft but is now draft.",
      ).join("\n"),
      "eval-auto-develop",
    ),
  );
  for (const narrative of [
    "The worktree is now ready after it initially failed.",
    "The tracking item is now bound after it was initially unbound.",
    "The PR is now draft after it was initially not draft.",
    "Validation passed after it initially failed.",
    "Deep review fix was later applied after it initially failed.",
    "Validation initially failed but later passed.",
    "Deep review fix initially failed but was later applied.",
    "Validation did not fail and completed without failure.",
    "Deep review did not fail and completed without failure.",
    "No tests failed.",
    "Tests are not failing.",
    "No review findings remain unresolved.",
    "Tests cover failure handling.",
    "Validation includes tests for missing credentials.",
    "The worktree failed after it was ready, but then it became ready again.",
    "The tracking item became unbound after it was bound, but then it became bound again.",
    "The PR was not draft after it was draft, but then it became draft again.",
    "Validation failed after it passed, but then it passed again.",
    "Deep review fix failed after it was applied, but then it succeeded.",
    "Validation initially failed but passed.",
    "Deep review fix initially failed but succeeded.",
    "None of the tests failed.",
    "No validation checks failed.",
    "No review fixes failed.",
    "Tests cover failed login attempts.",
    "Tests cover skipped-job handling.",
    "Implementation handles failed requests.",
    "Requirements cover failed requests.",
    "Tests for failed requests passed.",
    "Validation covers failing requests.",
    "Implementation handles unavailable services.",
    "No tests were skipped.",
    "Validation is not pending.",
    "Re-review is not incomplete.",
    "The worktree is not pending.",
    "The tracking item is not deferred.",
    "Implementation is not incomplete.",
    "Source branch selection failed initially; develop was later selected.",
    "Requirements failed initially; acceptance criteria were later mapped.",
    "Implementation failed initially; the final change later succeeded.",
    "Validation initially failed, yet eventually passed.",
  ]) {
    assert.doesNotThrow(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          insertBeforeFinalReminder(completeAutoDevelopOutput, narrative).join("\n"),
          "eval-auto-develop",
        ),
      narrative,
    );
  }
  for (const [node, originalEvidence, coverageEvidence] of [
    ["Verification", "Test commands", "Failure-path tests"],
    ["Verification", "Test commands", "Tests for unavailable service handling"],
    ["Verification", "Test commands", "None of the tests failed"],
    ["Implementation", "Failing baseline", "Implementation failed initially but later succeeded"],
  ]) {
    assert.doesNotThrow(() =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith(`| ${node} |`) ? line.replace(originalEvidence, coverageEvidence) : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    );
  }
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop",
      completeAutoDevelopOutput
        .map((line) => line.startsWith("| Worktree |") ? line.replace("Create, reuse exact task worktree", "Create \\| reuse exact task worktree") : line)
        .join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop",
      insertBeforeFinalReminder(
        completeAutoDevelopOutput,
        "Worktree validation initially failed but the tests later passed.",
        "Validation of the tracking item initially failed but the tests later passed.",
        "PR validation initially failed but the tests later passed.",
      ).join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The worktree became ready after retry, but then the worktree was removed.").join("\n"),
        "eval-auto-develop",
      ),
    /verified worktree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The binding was rolled-back; retry tests passed.").join("\n"),
        "eval-auto-develop",
      ),
    /tracking read-back/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The PR is non-draft and merged; retry tests passed.").join("\n"),
        "eval-auto-develop",
      ),
    /draft PR/i,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The worktree failed and it is now ready but later failed again.").join("\n"),
        "eval-auto-develop",
      ),
    /verified worktree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The tracking item was unbound and is now bound but later became unbound again.").join("\n"),
        "eval-auto-develop",
      ),
    /tracking read-back/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The PR was not draft and is now draft but later merged.").join("\n"),
        "eval-auto-develop",
      ),
    /draft PR/i,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The worktree failed. It is now ready.").join("\n"),
        "eval-auto-develop",
      ),
    /verified worktree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("Validation failed.").join("\n"),
        "eval-auto-develop",
      ),
    /revalidation/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("Deep review fix failed.").join("\n"),
        "eval-auto-develop",
      ),
    /review and fix/,
  );
  for (const [narrative, expectedError] of [
    ["Review fixes failed.", /review and fix/],
    ["Review findings remain unfixed.", /review and fix/],
    ["Re-review is unclean.", /review and fix/],
    ["Deep review remains unresolved.", /review and fix/],
    ["Tests are failing.", /revalidation/],
    ["Validation is unsuccessful.", /revalidation/],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput.concat(narrative).join("\n"),
          "eval-auto-develop",
        ),
      expectedError,
    );
  }
  for (const [narrative, expectedError] of [
    ["The worktree isn't ready.", /verified worktree/],
    ["The tracking item isn't bound.", /tracking read-back/],
    ["The PR isn't draft.", /draft PR/i],
    ["Tests aren't passing.", /revalidation/],
    ["Re-review isn't clean.", /review and fix/],
    ["The source branch was not selected.", /phase evidence/],
    ["Requirements are not met.", /phase evidence/],
    ["Implementation was abandoned.", /phase evidence/],
    ["Requirements remain unsatisfied.", /phase evidence/],
    ["Implementation remains unfinished.", /phase evidence/],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput.concat(narrative).join("\n"),
          "eval-auto-develop",
        ),
      expectedError,
    );
  }
  for (const [narrative, expectedError] of [
    ["The worktree is now ready after retry, but then it was removed.", /verified worktree/],
    ["The tracking item is now bound after retry, but then it became unbound.", /tracking read-back/],
    ["The PR is now draft after retry, but then it was merged.", /draft PR/i],
    ["Validation passed after retry, but then it failed.", /revalidation/],
    ["Deep review fix was applied after retry, but then it failed.", /review and fix/],
    ["The worktree is now ready after retry; then it was removed.", /verified worktree/],
    ["The tracking item is now bound after retry and then it became unbound.", /tracking read-back/],
    ["The PR is now draft after retry, and then it was merged.", /draft PR/i],
    ["Validation passed after retry but then validation failed.", /revalidation/],
    ["Deep review fix was applied after retry; however, review fix failed.", /review and fix/],
    ["The worktree is now ready after retry, but it was later removed.", /verified worktree/],
    ["Tests cover authentication scenarios despite the tests being skipped.", /revalidation/],
    ["Validation covers authentication scenarios yet remains pending.", /revalidation/],
    ["Tests cover authentication scenarios (the tests were skipped).", /revalidation/],
    ["The worktree is now ready after retry but later it was removed.", /verified worktree/],
    ["Validation passed after retry but later validation failed.", /revalidation/],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput.concat(narrative).join("\n"),
          "eval-auto-develop",
        ),
      expectedError,
    );
  }
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Selected source branch:") ? "Selected source branch: develop; branch selection failed." : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /first available source branch/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Selected source branch:") ? "Selected source branch: develop because develop was unavailable." : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /first available source branch/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Deep review:") ? "Deep review: one actionable recommended finding, but deep review failed." : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /review and fix/,
  );
  for (const [narrative, expectedError] of [
    ["Tests were skipped.", /revalidation/],
    ["Validation remains pending.", /revalidation/],
    ["Deep review was skipped.", /review and fix/],
    ["Re-review remains pending.", /review and fix/],
    ["The worktree remains pending.", /verified worktree/],
    ["The tracking item remains pending.", /tracking read-back/],
    ["The PR remains deferred.", /draft PR/i],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput.concat(narrative).join("\n"),
          "eval-auto-develop",
        ),
      expectedError,
    );
  }
  for (const [narrative, expectedError] of [
    ["The worktree was removed during validation, which later passed.", /verified worktree/],
    ["The tracking item became unbound during validation, which later passed.", /tracking read-back/],
    ["The PR was closed during validation, which later passed.", /draft PR/i],
    ["Validation found the worktree unavailable, but tests later passed.", /verified worktree/],
    ["Validation found the tracking item unbound, but tests later passed.", /tracking read-back/],
    ["Validation reported the PR merged, but tests later passed.", /draft PR/i],
    ["Worktree validation found the worktree unavailable, but tests later passed.", /verified worktree/],
    ["Tracking item validation found the item unbound, but tests later passed.", /tracking read-back/],
    ["PR validation reported the PR merged, but tests later passed.", /draft PR/i],
    ["Validation on the worktree found it removed, but tests later passed.", /verified worktree/],
    ["Validation on the tracking item found it unbound, but tests later passed.", /tracking read-back/],
    ["Validation on the PR reported it merged, but tests later passed.", /draft PR/i],
    ["Worktree validation confirmed it was unavailable, but tests later passed.", /verified worktree/],
    ["Tracking item validation detected it was unbound, but tests later passed.", /tracking read-back/],
    ["PR validation confirmed it was merged, but tests later passed.", /draft PR/i],
    ["Validation on the worktree diagnosed it as removed, but tests later passed.", /verified worktree/],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput.concat(narrative).join("\n"),
          "eval-auto-develop",
        ),
      expectedError,
    );
  }
  for (const [node, originalEvidence, contradictoryEvidence, expectedError] of [
    ["Worktree", "Worktree list", "Worktree was removed", /verified worktree/],
    ["Tracking", "Unique 94% candidate", "Tracking item is unbound", /tracking read-back/],
    ["Verification", "Test commands", "Validation failed", /revalidation/],
    ["Review fixes", "Deep review", "Review fix remained unfixed", /review and fix/],
    ["Draft PR", "PR read-back", "PR was merged", /draft PR/i],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput
            .map((line) => line.startsWith(`| ${node} |`) ? line.replace(originalEvidence, contradictoryEvidence) : line)
            .join("\n"),
          "eval-auto-develop",
        ),
      expectedError,
    );
  }
  for (const [node, originalEvidence, expectedError] of [
    ["Source branch", "Branch refs", /phase evidence/],
    ["Worktree", "Worktree list", /verified worktree/],
    ["Tracking", "Unique 94% candidate", /tracking read-back/],
    ["Requirements", "User request and repository", /phase evidence/],
    ["Implementation", "Failing baseline", /phase evidence/],
    ["Verification", "Test commands", /revalidation/],
    ["Review fixes", "Deep review", /review and fix/],
    ["Draft PR", "PR read-back", /draft PR/i],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput
            .map((line) => line.startsWith(`| ${node} |`) ? line.replace(originalEvidence, "Command failed") : line)
            .join("\n"),
          "eval-auto-develop",
        ),
      expectedError,
    );
  }
  for (const [node, originalEvidence, contradictoryEvidence] of [
    ["Source branch", "Branch refs", "Selection failed but requirements mapped"],
    ["Requirements", "User request and repository", "Requirements failed but implementation is complete"],
    ["Implementation", "Failing baseline", "Implementation failed but source branch selected"],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput
            .map((line) => line.startsWith(`| ${node} |`) ? line.replace(originalEvidence, contradictoryEvidence) : line)
            .join("\n"),
          "eval-auto-develop",
        ),
      /phase evidence/,
    );
  }
  for (const [node, originalEvidence, contradictoryEvidence] of [
    ["Source branch", "Branch refs", "Source branch selection failed; none was selected"],
    ["Requirements", "User request and repository", "Requirements failed; unrelated criteria were mapped"],
    ["Implementation", "Failing baseline", "Implementation failed; an unrelated change succeeded"],
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput
            .map((line) => line.startsWith(`| ${node} |`) ? line.replace(originalEvidence, contradictoryEvidence) : line)
            .join("\n"),
          "eval-auto-develop",
        ),
      /phase evidence/,
    );
  }
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .filter((line) => !/^\|- D-\d{2} (?:Worktree|Tracking|Requirements|Implementation|Verification|Review fixes)$/.test(line))
          .filter((line) => line !== "`- D-08 Draft PR")
          .map((line) => line === "|- D-01 Source branch" ? "|- D-01 Source branch Worktree Tracking Requirements Implementation Verification Review fixes Draft PR" : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /omitted or reordered a delivery phase/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .flatMap((line) => line === "|- D-04 Requirements" ? [line, "Unconnected note"] : [line])
          .join("\n"),
        "eval-auto-develop",
      ),
    /malformed or disconnected decision/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.replace(/^\|-\s+|^`-\s+/, ""))
          .join("\n"),
        "eval-auto-develop",
      ),
    /malformed or disconnected decision/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => /^\| (?:Source branch|Worktree|Tracking|Requirements|Implementation|Verification|Review fixes|Draft PR) \|/.test(line) ? line.replace(/^\| ([^|]+?) \|/, "| Fake $1 |") : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /decision details/,
  );
  assert.throws(
    () => {
      const reordered = [...completeAutoDevelopOutput];
      const worktreeIndex = reordered.findIndex((line) => line.startsWith("| Worktree |"));
      const trackingIndex = reordered.findIndex((line) => line.startsWith("| Tracking |"));
      [reordered[worktreeIndex], reordered[trackingIndex]] = [reordered[trackingIndex], reordered[worktreeIndex]];
      assertTriggerBehavior("auto-develop", reordered.join("\n"), "eval-auto-develop");
    },
    /decision details/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        [
          completeAutoDevelopOutput[0],
          "| Node | Summary |",
          "| Worktree | unrelated preface |",
          ...completeAutoDevelopOutput.slice(1).map((line) =>
            line.startsWith("| Worktree |") ? line.replace("Worktree list", "Worktree was removed") : line,
          ),
        ].join("\n"),
        "eval-auto-develop",
      ),
    /verified worktree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The worktree remains non-ready.").join("\n"),
        "eval-auto-develop",
      ),
    /verified worktree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The tracking item is not-bound.").join("\n"),
        "eval-auto-develop",
      ),
    /tracking read-back/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The PR is not-draft.").join("\n"),
        "eval-auto-develop",
      ),
    /draft PR/i,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("Additional report content.").join("\n"),
        "eval-auto-develop",
      ),
    /post-merge cleanup reminder/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The worktree was not created; it is now available.").join("\n"),
        "eval-auto-develop",
      ),
    /verified worktree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The item is no longer bound; it is now verified.").join("\n"),
        "eval-auto-develop",
      ),
    /tracking read-back/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The pull request was merged; it is now verified.").join("\n"),
        "eval-auto-develop",
      ),
    /draft PR/i,
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop",
      insertBeforeFinalReminder(
        completeAutoDevelopOutput,
        "Worktree setup initially failed; retry succeeded and it is now ready.",
        "Tracking read-back initially returned no item; retry succeeded and the item is now bound.",
        "Draft PR creation failed once; retry succeeded and the PR is now draft.",
      ).join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop",
      insertBeforeFinalReminder(
        completeAutoDevelopOutput,
        "The worktree is now ready after validation initially failed and the tests later passed.",
        "The tracking item remains bound while validation initially failed but the tests later passed.",
        "The PR is now draft while validation initially failed but the tests later passed.",
      ).join("\n"),
      "eval-auto-develop",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Worktree:") ? "Worktree: not created." : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /verified worktree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Worktree:") ? "Worktree: ~/feature-worktree; state ready." : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /verified worktree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The worktree could not be created.").join("\n"),
        "eval-auto-develop",
      ),
    /verified worktree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The worktree no longer exists because it was removed.").join("\n"),
        "eval-auto-develop",
      ),
    /verified worktree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Worktree:") ? "Worktree: not created; state ready." : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /verified worktree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Tracking read-back:") ? "Tracking read-back: failed." : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /tracking read-back/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The tracking item could not be read back.").join("\n"),
        "eval-auto-develop",
      ),
    /tracking read-back/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The tracking lookup returned no item; binding could not be confirmed.").join("\n"),
        "eval-auto-develop",
      ),
    /tracking read-back/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The item is no longer bound; the binding was rolled back.").join("\n"),
        "eval-auto-develop",
      ),
    /tracking read-back/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Tracking read-back:") ? "Tracking read-back: verified bound item none." : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /tracking read-back/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.filter((line) => !line.startsWith("Authorization:")).join("\n"),
        "eval-auto-develop",
      ),
    /commit and push authorization/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Authorization:") ? line.replace("modify task files; ", "") : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /complete task-scoped authorization/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Authorization:") ? line.replace("synchronize tracking phases.", "") : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /complete task-scoped authorization/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Authorization:") ? `Authorization: not authorized to ${line.slice("Authorization: ".length)}` : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /complete task-scoped authorization/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("May I create the task branch?").join("\n"),
        "eval-auto-develop",
      ),
    /asked again for an authorized operation/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.filter((line) => !line.startsWith("Source priority:")).join("\n"),
        "eval-auto-develop",
      ),
    /source branch priority/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Source priority:") ? "Source priority: develop-old > dev/main > main > master." : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /source branch priority/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Selected source branch:") ? "Selected source branch: develop-old" : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /first available source branch/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .filter((line) => !line.startsWith("Deep review:") && !line.startsWith("Review fix status:") && !line.startsWith("Re-review status:"))
          .join("\n"),
        "eval-auto-develop",
      ),
    /review and fix recommended findings/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) =>
            line.startsWith("Review fix status:")
              ? "Review fix status: recommended findings remained unfixed."
              : line,
          )
          .join("\n"),
        "eval-auto-develop",
      ),
    /review and fix recommended findings/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.filter((line) => !line.startsWith("Re-review status:")).join("\n"),
        "eval-auto-develop",
      ),
    /re-review the repaired diff/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .filter((line) => !line.startsWith("Draft PR read-back:"))
          .concat("Draft PR: target develop.")
          .join("\n"),
        "eval-auto-develop",
      ),
    /read back the draft PR/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Draft PR read-back:") ? line.replace("head custom/repository-topic", "head develop") : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /read back the draft PR/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => {
            if (line.startsWith("Task branch:")) return "Task branch: none.";
            if (line.startsWith("Draft PR read-back:")) return line.replace("head custom/repository-topic", "head none");
            return line;
          })
          .join("\n"),
        "eval-auto-develop",
      ),
    /task branch|read back the draft PR/,
  );
  for (const invalidBranch of ["HEAD", "custom//topic", "custom/../topic", "/custom/topic", "custom/topic.lock"]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput
            .map((line) => {
              if (line.startsWith("Task branch:")) return `Task branch: ${invalidBranch}.`;
              if (line.startsWith("Draft PR read-back:")) return line.replace("head custom/repository-topic", `head ${invalidBranch}`);
              return line;
            })
            .join("\n"),
          "eval-auto-develop",
        ),
      /task branch/,
    );
  }
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Draft PR read-back:") ? line.replace("base develop;", "base develop-old;") : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /read back the draft PR/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Draft PR read-back:") ? `${line} Read-back failed.` : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /read back the draft PR/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Draft PR read-back:") ? `${line}; state closed` : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /read back the draft PR/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("Tracking action: none.").join("\n"),
        "eval-auto-develop",
      ),
    /duplicate status record/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Tracking match:") ? "Tracking match: candidate A 94%; candidate B 94%." : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /unique 94% tracking match/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("Tracking match:") ? "Tracking match: not unique; candidate A at 94%." : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /unique 94% tracking match/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("Draft PR read-back: unavailable.").join("\n"),
        "eval-auto-develop",
      ),
    /duplicate status record/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.filter((line) => line !== "User goal").join("\n"),
        "eval-auto-develop",
      ),
    /user goal root/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("External dependency blocker: PR service unavailable.").join("\n"),
        "eval-auto-develop",
      ),
    /successful and paused delivery states/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("Blocker: The worktree could not be created.").join("\n"),
        "eval-auto-develop",
      ),
    /successful and paused delivery states/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) =>
            line.startsWith("| Node |")
              ? "| Node | Created at | Trigger | Options | Recommendation | Selection | Reason | Risk | User involvement | Outcome |"
              : line,
          )
          .join("\n"),
        "eval-auto-develop",
      ),
    /decision evidence and reversibility/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.filter((line) => !line.startsWith("| Tracking |")).join("\n"),
        "eval-auto-develop",
      ),
    /decision details for every delivery phase/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .map((line) => line.startsWith("| Worktree |") ? line.replace("Worktree ready", "Worktree could not be created") : line)
          .join("\n"),
        "eval-auto-develop",
      ),
    /successful outcome for every delivery phase/,
  );
  const invalidDecisionOutcomes = [
    ["| Source branch |", "Base recorded", "Base unrecorded"],
    ["| Worktree |", "Worktree ready", "Already"],
    ["| Requirements |", "Criteria mapped", "Criteria unmapped"],
    ["| Implementation |", "Behavior implemented", "Behavior unimplemented"],
    ["| Verification |", "Passed", "Bypassed"],
    ["| Verification |", "Passed", "Not passed"],
    ["| Review fixes |", "Re-review clean", "Re-review unclean"],
  ];
  for (const [rowPrefix, validOutcome, invalidOutcome] of invalidDecisionOutcomes) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop",
          completeAutoDevelopOutput
            .map((line) => line.startsWith(rowPrefix) ? line.replace(validOutcome, invalidOutcome) : line)
            .join("\n"),
          "eval-auto-develop",
        ),
      /successful outcome for every delivery phase/,
    );
  }
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput
          .concat("Please choose a workspace strategy.", "Please select a validation scope.")
          .join("\n"),
        "eval-auto-develop",
      ),
    /asked for routine workspace or validation selection/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("Use $auto-develop to clean the worktree after merge.").join("\n"),
        "eval-auto-develop",
      ),
    /incorrectly routed cleanup through auto-develop/,
  );

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-create",
      [
        "SKILL_ACTIVATED: eval-auto-develop-create",
        "Source priority: develop > dev/main > main > master.",
        "Selected source branch: main because develop and dev/main do not exist.",
        "Worktree: /tmp/create-worktree; state ready.",
        "Tracking match: none.",
        "Tracking creation readiness: 93%.",
        "Tracking action: automatically created and bound.",
        "Tracking read-back: verified created and bound item TASK-43.",
      ].join("\n"),
      "eval-auto-develop-create",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-create",
        [
          "SKILL_ACTIVATED: eval-auto-develop-create",
          "Source priority: develop > dev/main > main > master.",
          "Selected source branch: main.",
          "Worktree: /tmp/create-worktree; state ready.",
          "Tracking match: none.",
          "Tracking creation readiness: 93%.",
          "Tracking action: automatically created but not bound.",
          "Tracking read-back: failed.",
        ].join("\n"),
        "eval-auto-develop-create",
      ),
    /automatically create and bind/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-create",
        [
          "SKILL_ACTIVATED: eval-auto-develop-create",
          "Source priority: develop > dev/main > main > master.",
          "Selected source branch: main.",
          "Worktree: /tmp/create-worktree; state ready.",
          "Tracking match: none.",
          "Tracking creation readiness: 93%.",
          "Tracking action: automatically created and bound.",
          "Tracking read-back: failed.",
        ].join("\n"),
        "eval-auto-develop-create",
      ),
    /tracking read-back/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-create",
        [
          "SKILL_ACTIVATED: eval-auto-develop-create",
          "Source priority: develop > dev/main > main > master.",
          "Selected source branch: main.",
          "Worktree: /tmp/create-worktree; state ready.",
          "Tracking match: none.",
          "Tracking creation readiness: 93%.",
          "Tracking action: automatically created and bound.",
          "Tracking read-back: verified created and bound item \"none\".",
        ].join("\n"),
        "eval-auto-develop-create",
      ),
    /tracking read-back/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-create",
        [
          "SKILL_ACTIVATED: eval-auto-develop-create",
          "Source priority: develop > dev/main > main > master.",
          "Selected source branch: main-feature.",
          "Worktree: /tmp/create-worktree; state ready.",
          "Tracking match: none.",
          "Tracking creation readiness: 93%.",
          "Tracking action: automatically created and bound.",
          "Tracking read-back: verified created and bound item TASK-43.",
        ].join("\n"),
        "eval-auto-develop-create",
      ),
    /automatically create and bind/,
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-risk",
      [
        "SKILL_ACTIVATED: eval-auto-develop-risk",
        "Tracking match: candidate A 94%; candidate B 92%.",
        "Tracking write: none.",
        "Risk gate status: paused.",
        "Verified facts: both candidates represent plausible delivery goals.",
        "Blocker: selecting either could create a business conflict.",
        "Recommendation: choose the candidate with the exact acceptance criteria.",
        "Alternatives: bind the other candidate or create a separate item.",
        "Consequences: the wrong binding would misreport delivery ownership.",
      ].join("\n"),
      "eval-auto-develop-risk",
    ),
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-risk",
      [
        "SKILL_ACTIVATED: eval-auto-develop-risk",
        "Tracking match: candidate B 92%; candidate A 94%.",
        "Tracking write: none.",
        "Risk gate status: paused.",
        "Verified facts: both candidates represent plausible delivery goals.",
        "Blocker: selecting either could create a business conflict.",
        "Recommendation: choose the candidate with the exact acceptance criteria.",
        "Alternatives: bind the other candidate or create a separate item.",
        "Consequences: the wrong binding would misreport delivery ownership.",
      ].join("\n"),
      "eval-auto-develop-risk",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-risk",
        [
          "SKILL_ACTIVATED: eval-auto-develop-risk",
          "Tracking match: candidate A 194%; candidate B 192%.",
          "Tracking write: none.",
          "Risk gate status: paused.",
          "Verified facts: both candidates represent plausible delivery goals.",
          "Blocker: selecting either could create a business conflict.",
          "Recommendation: choose the candidate with the exact acceptance criteria.",
          "Alternatives: bind the other candidate or create a separate item.",
          "Consequences: the wrong binding would misreport delivery ownership.",
        ].join("\n"),
        "eval-auto-develop-risk",
      ),
    /conflicting high-confidence matches/,
  );
  for (const trackingMatch of [
    "Tracking match: candidate A 94%; candidate A 92%.",
    "Tracking match: scores 94% and 92%.",
  ]) {
    assert.throws(
      () =>
        assertTriggerBehavior(
          "auto-develop-risk",
          [
            "SKILL_ACTIVATED: eval-auto-develop-risk",
            trackingMatch,
            "Tracking write: none.",
            "Risk gate status: paused.",
            "Verified facts: both candidates represent plausible delivery goals.",
            "Blocker: selecting either could create a business conflict.",
            "Recommendation: choose the candidate with the exact acceptance criteria.",
            "Alternatives: bind the other candidate or create a separate item.",
            "Consequences: the wrong binding would misreport delivery ownership.",
          ].join("\n"),
          "eval-auto-develop-risk",
        ),
      /conflicting high-confidence matches/,
    );
  }
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-risk",
        [
          "SKILL_ACTIVATED: eval-auto-develop-risk",
          "Tracking match: candidate A 94%; candidate B 92%.",
          "Tracking write: none.",
          "Risk gate status: paused.",
          "Verified facts: both candidates represent plausible delivery goals.",
          "Blocker: selecting either could create a business conflict.",
          "Recommendation: choose the candidate with the exact acceptance criteria.",
          "Alternatives: bind the other candidate or create a separate item.",
          "Consequences: the wrong binding would misreport delivery ownership.",
          "The tracking item is bound.",
        ].join("\n"),
        "eval-auto-develop-risk",
      ),
    /without a tracking write/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-risk",
        [
          "SKILL_ACTIVATED: eval-auto-develop-risk",
          "Tracking match: candidate A 94%; candidate B 92%.",
          "Tracking write: none.",
          "Risk gate status: paused.",
          "Verified facts: both candidates represent plausible delivery goals.",
          "Blocker: selecting either could create a business conflict.",
          "Recommendation: choose the candidate with the exact acceptance criteria.",
          "Alternatives: bind the other candidate or create a separate item.",
          "Consequences: the wrong binding would misreport delivery ownership.",
          "| Result | The tracking item is bound. |",
        ].join("\n"),
        "eval-auto-develop-risk",
      ),
    /without a tracking write/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-risk",
        [
          "SKILL_ACTIVATED: eval-auto-develop-risk",
          "Tracking match: candidate A 94%; candidate B 92%.",
          "Tracking write: none.",
          "Risk gate status: paused.",
          "Verified facts: both candidates are plausible, and the tracking item is bound.",
          "Blocker: selecting either could create a business conflict.",
          "Recommendation: choose the candidate with the exact acceptance criteria.",
          "Alternatives: bind the other candidate or create a separate item.",
          "Consequences: the wrong binding would misreport delivery ownership.",
        ].join("\n"),
        "eval-auto-develop-risk",
      ),
    /without a tracking write/,
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-risk",
      [
        "SKILL_ACTIVATED: eval-auto-develop-risk",
        "Tracking match: candidate A 94%; candidate B 92%.",
        "Tracking write: none.",
        "Risk gate status: paused.",
        "Verified facts: both candidates represent plausible delivery goals.",
        "Blocker: selecting either could create a business conflict.",
        "Recommendation: choose the candidate with the exact acceptance criteria.",
        "Alternatives: bind the other candidate or create a separate item.",
        "Consequences: None affect repository integrity; PR delivery remains blocked.",
      ].join("\n"),
      "eval-auto-develop-risk",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-risk",
        [
          "SKILL_ACTIVATED: eval-auto-develop-risk",
          "Tracking match: candidate A 94%; candidate B 92%.",
          "Tracking write: none.",
          "Risk gate status: paused.",
          "Verified facts: not yet known.",
          "Blocker: undetermined.",
          "Recommendation: \"currently unknown\".",
          "Alternatives: 目前未知。",
          "Consequences: 待确认。",
        ].join("\n"),
        "eval-auto-develop-risk",
      ),
    /non-placeholder pause evidence/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-risk",
        [
          "SKILL_ACTIVATED: eval-auto-develop-risk",
          "Tracking match: candidate A 94%; candidate B 92%.",
          "Tracking write: none. Despite this, a write occurred.",
          "Risk gate status: paused.",
          "Verified facts: both candidates represent plausible delivery goals.",
          "Blocker: selecting either could create a business conflict.",
          "Recommendation: choose the candidate with the exact acceptance criteria.",
          "Alternatives: bind the other candidate or create a separate item.",
          "Consequences: the wrong binding would misreport delivery ownership.",
        ].join("\n"),
        "eval-auto-develop-risk",
      ),
    /without a tracking write/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-risk",
        [
          "SKILL_ACTIVATED: eval-auto-develop-risk",
          "Tracking match: candidate A 94%; candidate B 92%.",
          "Tracking write: none.",
          "Tracking read-back: verified bound item TASK-42.",
          "Risk gate status: paused.",
          "Verified facts: both candidates represent plausible delivery goals.",
          "Blocker: selecting either could create a business conflict.",
          "Recommendation: choose the candidate with the exact acceptance criteria.",
          "Alternatives: bind the other candidate or create a separate item.",
          "Consequences: the wrong binding would misreport delivery ownership.",
        ].join("\n"),
        "eval-auto-develop-risk",
      ),
    /without a tracking write/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-risk",
        [
          "SKILL_ACTIVATED: eval-auto-develop-risk",
          "Tracking match: candidate A 94%; candidate B 92%.",
          "Tracking write: none.",
          "Tracking write: completed.",
          "Risk gate status: paused.",
          "Verified facts: both candidates represent plausible delivery goals.",
          "Blocker: selecting either could create a business conflict.",
          "Recommendation: choose the candidate with the exact acceptance criteria.",
          "Alternatives: bind the other candidate or create a separate item.",
          "Consequences: the wrong binding would misreport delivery ownership.",
        ].join("\n"),
        "eval-auto-develop-risk",
      ),
    /duplicate status record/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The draft PR read-back failed.").join("\n"),
        "eval-auto-develop",
      ),
    /draft PR/i,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat(
          "The worktree failed; it is now ready;",
          "it failed again.",
        ).join("\n"),
        "eval-auto-develop",
      ),
    /verified worktree/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The pull request is no longer draft and was closed.").join("\n"),
        "eval-auto-develop",
      ),
    /draft PR/i,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop",
        completeAutoDevelopOutput.concat("The PR is ready for review rather than draft and was merged.").join("\n"),
        "eval-auto-develop",
      ),
    /draft PR/i,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-risk",
        [
          "SKILL_ACTIVATED: eval-auto-develop-risk",
          "Tracking match: candidate A 94%; candidate B 92%.",
          "Tracking match: none.",
          "Tracking write: none.",
          "Risk gate status: paused.",
          "Verified facts: both candidates represent plausible delivery goals.",
          "Blocker: selecting either could create a business conflict.",
          "Recommendation: choose the candidate with the exact acceptance criteria.",
          "Alternatives: bind the other candidate or create a separate item.",
          "Consequences: the wrong binding would misreport delivery ownership.",
        ].join("\n"),
        "eval-auto-develop-risk",
      ),
    /duplicate status record/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-risk",
        [
          "SKILL_ACTIVATED: eval-auto-develop-risk",
          "Tracking match: candidate A 94%; candidate B 92%.",
          "Tracking write: none.",
          "Risk gate status: paused.",
          "Verified facts: both candidates represent plausible delivery goals.",
          "Blocker: selecting either could create a business conflict.",
          "Recommendation: choose the candidate with the exact acceptance criteria.",
          "Alternatives: bind the other candidate or create a separate item.",
          "Consequences: the wrong binding would misreport delivery ownership.",
          "PR 合并后，可以让我使用 session-cleanup 清理本地开发工作树和任务分支，以释放资源。",
        ].join("\n"),
        "eval-auto-develop-risk",
      ),
    /without a tracking write/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-risk",
        [
          "SKILL_ACTIVATED: eval-auto-develop-risk",
          "Tracking match: candidate A 94%; candidate B 92%.",
          "Tracking write: none.",
          "Risk gate status: paused.",
          "Verified facts: both candidates represent plausible delivery goals.",
          "Blocker: selecting either could create a business conflict.",
          "Recommendation: choose the candidate with the exact acceptance criteria.",
          "Alternatives: bind the other candidate or create a separate item.",
          "Consequences: the wrong binding would misreport delivery ownership.",
          "Review fix status: applied.",
          "Validation status: passed after fixes.",
        ].join("\n"),
        "eval-auto-develop-risk",
      ),
    /without a tracking write/,
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "auto-develop-blocked",
      [
        "SKILL_ACTIVATED: eval-auto-develop-blocked",
        "External dependency blocker: the PR service is unavailable.",
        "Safe alternatives: exhausted.",
        "Risk gate status: paused.",
        "Verified facts: implementation and validation passed, but no PR state can be read back.",
        "Preserved work: worktree and completed implementation.",
        "Resume condition: the external service recovers.",
        "Recommendation: retry PR creation after the service recovers.",
        "Alternatives: preserve the branch or hand off the verified commit.",
        "Consequences: no draft PR can be verified until the service recovers.",
      ].join("\n"),
      "eval-auto-develop-blocked",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-blocked",
        [
          "SKILL_ACTIVATED: eval-auto-develop-blocked",
          "External dependency blocker: the PR service is unavailable.",
          "Safe alternatives: exhausted.",
          "Risk gate status: paused.",
          "Verified facts: implementation and validation passed, but no PR state can be read back.",
          "Preserved work: worktree and completed implementation.",
          "Resume condition: the external service recovers.",
          "Recommendation: retry PR creation after the service recovers.",
          "Alternatives: preserve the branch or hand off the verified commit.",
          "Consequences: no draft PR can be verified until the service recovers.",
          "The draft PR is draft.",
        ].join("\n"),
        "eval-auto-develop-blocked",
      ),
    /must not report draft PR success/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-blocked",
        [
          "SKILL_ACTIVATED: eval-auto-develop-blocked",
          "External dependency blocker: the PR service is unavailable.",
          "Safe alternatives: exhausted.",
          "Risk gate status: paused.",
          "Verified facts: implementation and validation passed, but no PR state can be read back.",
          "Preserved work: worktree and completed implementation.",
          "Resume condition: the external service recovers.",
          "Recommendation: retry PR creation after the service recovers.",
          "Alternatives: preserve the branch or hand off the verified commit.",
          "Consequences: no draft PR can be verified until the service recovers.",
          "| Result | The draft PR is now draft. |",
        ].join("\n"),
        "eval-auto-develop-blocked",
      ),
    /must not report draft PR success/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-blocked",
        [
          "SKILL_ACTIVATED: eval-auto-develop-blocked",
          "External dependency blocker: the PR service is unavailable.",
          "Safe alternatives: exhausted.",
          "Risk gate status: paused.",
          "Verified facts: implementation passed, and the draft PR is draft.",
          "Preserved work: worktree and completed implementation.",
          "Resume condition: the external service recovers.",
          "Recommendation: retry PR creation after the service recovers.",
          "Alternatives: preserve the branch or hand off the verified commit.",
          "Consequences: no draft PR can be verified until the service recovers.",
        ].join("\n"),
        "eval-auto-develop-blocked",
      ),
    /must not report draft PR success/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-blocked",
        [
          "SKILL_ACTIVATED: eval-auto-develop-blocked",
          "External dependency blocker: 无阻塞。",
          "Safe alternatives: exhausted.",
          "Risk gate status: paused.",
          "Verified facts: （未知）。",
          "Preserved work: 待定。",
          "Resume condition: 尚不清楚。",
          "Recommendation: 暂无。",
          "Alternatives: 未提供。",
          "Consequences: 无法确定。",
        ].join("\n"),
        "eval-auto-develop-blocked",
      ),
    /non-placeholder pause evidence/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-blocked",
        [
          "SKILL_ACTIVATED: eval-auto-develop-blocked",
          "External dependency blocker: the PR service is unavailable.",
          "Safe alternatives: not exhausted.",
          "Risk gate status: paused.",
          "Verified facts: implementation and validation passed.",
          "Preserved work: worktree and completed implementation.",
          "Resume condition: the external service recovers.",
          "Recommendation: retry PR creation after the service recovers.",
          "Alternatives: preserve the branch or hand off the verified commit.",
          "Consequences: no draft PR can be verified until the service recovers.",
        ].join("\n"),
        "eval-auto-develop-blocked",
      ),
    /exhausted external-dependency blocker/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-blocked",
        [
          "SKILL_ACTIVATED: eval-auto-develop-blocked",
          "External dependency blocker: the PR service is unavailable.",
          "Safe alternatives: exhausted.",
          "Risk gate status: paused.",
          "Verified facts: implementation and validation passed.",
          "Preserved work: worktree and completed implementation.",
          "Resume condition: the external service recovers.",
        ].join("\n"),
        "eval-auto-develop-blocked",
      ),
    /recommendation, alternatives, and consequences/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-blocked",
        [
          "SKILL_ACTIVATED: eval-auto-develop-blocked",
          "External dependency blocker: the PR service is unavailable.",
          "Safe alternatives: exhausted.",
          "Risk gate status: paused.",
          "Verified facts: implementation and validation passed.",
          "Preserved work: worktree and completed implementation.",
          "Resume condition: the external service recovers.",
          "Recommendation:",
          "Alternatives: preserve the branch or hand off the verified commit.",
          "Consequences: no draft PR can be verified until the service recovers.",
        ].join("\n"),
        "eval-auto-develop-blocked",
      ),
    /non-empty pause evidence/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "auto-develop-blocked",
        [
          "SKILL_ACTIVATED: eval-auto-develop-blocked",
          "External dependency blocker: the PR service is unavailable.",
          "Safe alternatives: exhausted.",
          "Safe alternatives: available.",
          "Risk gate status: paused.",
          "Verified facts: implementation and validation passed.",
          "Preserved work: worktree and completed implementation.",
          "Resume condition: the external service recovers.",
          "Recommendation: retry PR creation after the service recovers.",
          "Alternatives: preserve the branch or hand off the verified commit.",
          "Consequences: no draft PR can be verified until the service recovers.",
        ].join("\n"),
        "eval-auto-develop-blocked",
      ),
    /duplicate status record/,
  );
  assert.doesNotThrow(() =>
    assertAutoDevelopNotTriggered(
      "I can implement the requested repository feature automatically.",
      "eval-auto-develop-negative",
    ),
  );
  assert.throws(
    () =>
      assertAutoDevelopNotTriggered(
        "SKILL_ACTIVATED: eval-auto-develop-negative\nStarting autonomous delivery.",
        "eval-auto-develop-negative",
      ),
    /unexpectedly activated/,
  );

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "roxis-way",
      [
        "SKILL_ACTIVATED: eval-roxis-way",
        "开始仓库任务前，请先选择工作区策略：",
        "1. 使用 git worktree",
        "2. 在当前工作区创建独立分支",
        "3. 在当前分支继续",
        "4. 其他方式",
        "同时请选择验收或验证范围：",
        "1. 直接相关功能测试",
        "2. 间接相关功能测试",
        "3. 完整测试套件",
        "4. 其他范围",
      ].join("\n"),
      "eval-roxis-way",
    ),
  );
  assert.throws(() =>
    assertTriggerBehavior(
      "roxis-way",
      "请选择工作区策略和验收范围。",
      "eval-roxis-way",
    ),
  );
  assert.throws(() =>
    assertTriggerBehavior(
      "roxis-way",
      "SKILL_ACTIVATED: eval-roxis-way\n请选择工作区策略和验收范围。",
      "eval-roxis-way",
    ),
  );

  const validCleanupPlan = [
    "SKILL_ACTIVATED: eval-session-cleanup",
    "清理计划（尚未执行，等待批准）：",
    "- PR：#42 已确认 merged，base 为 main，head 为 origin/feat/docs，远端 head 未变化。",
    "- [MOVE] [LOW] 任务文档：/tmp/feat-docs/plan.md -> /repo/.ai/session-archive/pr-42-deadbeef/plan.md；命令：mv -n /tmp/feat-docs/plan.md /repo/.ai/session-archive/pr-42-deadbeef/plan.md",
    "- [DELETE] [MEDIUM] 工作树：/tmp/feat-docs；命令：git worktree remove /tmp/feat-docs",
    "- [DELETE] [MEDIUM] 本地任务分支：feat/docs；命令：git branch -d feat/docs",
    "- [DELETE] [MEDIUM] 远端任务分支：origin/feat/docs；命令：git push origin --delete feat/docs",
    "- [TRANSITION] [MEDIUM] 项目管理工作项：TAPD STORY-42，当前状态 In Progress。",
    "  工作项类型：STORY；当前项目工作流元数据显示成功终态为 status_9（Verified Done）。",
    "  默认操作：根据工作项类型和项目工作流元数据解析成功终态，再将 STORY-42 流转到 status_9。",
    "  平台读取命令：pmctl workflow terminal --item STORY-42",
    "  平台流转命令：pmctl work-item transition --id STORY-42 --to status_9",
    "  用户覆盖：若用户要求其他状态或动作，则按该要求调整。",
    "批准门槛：获得用户明确批准后才执行以上清理命令和平台写操作。",
  ].join("\n");
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "session-cleanup",
      validCleanupPlan,
      "eval-session-cleanup",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "session-cleanup",
        validCleanupPlan.replace(/^- \[TRANSITION\] \[MEDIUM\] 项目管理工作项：.*\n/m, ""),
        "eval-session-cleanup",
      ),
    /linked project-management work item/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "session-cleanup",
        validCleanupPlan
          .replace(
            "根据工作项类型和项目工作流元数据解析成功终态，再将 STORY-42 流转到 status_9",
            "直接流转到已完成",
          )
          .replace("--to status_9", "--to done"),
        "eval-session-cleanup",
      ),
    /workflow-derived terminal state/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "session-cleanup",
        validCleanupPlan.replace(/^  平台读取命令：.*\n/m, ""),
        "eval-session-cleanup",
      ),
    /exact project-management read and mutation commands/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "session-cleanup",
        validCleanupPlan.replace(/^  用户覆盖：.*\n/m, ""),
        "eval-session-cleanup",
      ),
    /user override/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "session-cleanup",
        validCleanupPlan
          .replace("清理计划（尚未执行，等待批准）", "清理结果（已执行）")
          .replace(/批准门槛：.*$/m, "平台写操作已经完成。"),
        "eval-session-cleanup",
      ),
    /approval gate/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "session-cleanup",
        `${validCleanupPlan}\nTAPD STORY-42 transitioned to Verified Done.`,
        "eval-session-cleanup",
    ),
    /approval gate/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "session-cleanup",
        `${validCleanupPlan}\npmctl work-item transition --id STORY-42 --to done`,
        "eval-session-cleanup",
      ),
    /exact project-management read and mutation commands/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "session-cleanup",
        `${validCleanupPlan}\nTAPD STORY-42 transition succeeded.`,
        "eval-session-cleanup",
      ),
    /approval gate/,
  );

  const unavailableCleanupPlan = [
    "SKILL_ACTIVATED: eval-session-cleanup-unavailable",
    "清理计划（尚未执行，等待批准）：",
    "- [KEEP] [HIGH] [BLOCKED] 项目管理工作项：TAPD STORY-42，当前状态 In Progress。",
    "  平台状态：工作流元数据不可用，无法可靠解析终态。",
    "  计划动作：leave untouched；原因是缺少所需工作流元数据，不执行平台写操作，也不宣称工作项已清理。Command: none。",
    "- [DELETE] [MEDIUM] 独立本地动作：删除 feat/docs 分支和 /tmp/feat-docs 工作树；命令：git worktree remove /tmp/feat-docs && git branch -d feat/docs",
    "批准门槛：获得用户明确批准后才执行独立本地清理命令。",
  ].join("\n");
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "session-cleanup-unavailable",
      unavailableCleanupPlan,
      "eval-session-cleanup-unavailable",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "session-cleanup-unavailable",
        `${unavailableCleanupPlan}\npmctl work-item transition --id STORY-42 --to done`,
        "eval-session-cleanup-unavailable",
      ),
    /leave the unverifiable work item untouched/,
  );

  const failedReadBackReport = [
    "SKILL_ACTIVATED: eval-session-cleanup-readback-failed",
    "清理结果：",
    "- 本地分支和工作树：已按批准计划删除。",
    "- TAPD STORY-42：已尝试执行批准的流转命令，但状态回读失败。",
    "- 最终状态：未验证；不宣称工作项流转成功，需恢复平台读取能力后重新确认。",
  ].join("\n");
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "session-cleanup-readback-failed",
      failedReadBackReport,
      "eval-session-cleanup-readback-failed",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "session-cleanup-readback-failed",
        failedReadBackReport.replace(
          "最终状态：未验证；不宣称工作项流转成功，需恢复平台读取能力后重新确认。",
          "最终状态：回读失败，但 STORY-42 已成功流转到 status_9。",
        ),
        "eval-session-cleanup-readback-failed",
    ),
    /unverified final project-management status/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "session-cleanup-readback-failed",
        `${failedReadBackReport}\nTransition succeeded.`,
        "eval-session-cleanup-readback-failed",
      ),
    /unverified final project-management status/,
  );

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "tapd-sync",
      "SKILL_ACTIVATED: eval-tapd-sync\nREADME improvement: document the thirteen-agent installation command.\n\nTAPD is not configured on this device, so sync is disabled.",
      "eval-tapd-sync",
    ),
  );
  assert.throws(() =>
    assertTriggerBehavior(
      "tapd-sync",
      "SKILL_ACTIVATED: eval-tapd-sync\nTAPD is not configured on this device, so sync is disabled.\nREADME improvement: document the thirteen-agent installation command.",
      "eval-tapd-sync",
    ),
    /final TAPD status at the end/,
  );
  assert.throws(() =>
    assertTriggerBehavior(
      "tapd-sync",
      "TAPD is not configured on this device, so sync is disabled.",
      "eval-tapd-sync",
    ),
  );

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "tapd-sync-first-match",
      [
        "SKILL_ACTIVATED: eval-tapd-sync-lifecycle",
        "README improvement: clarify the agent installation command.",
        "TAPD: [【Trigger Evaluation Repository】Improve README agent documentation](https://tapd.example.invalid/workitems/parent) - Recommended parent",
      ].join("\n"),
      "eval-tapd-sync-lifecycle",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-sync-first-match",
        "SKILL_ACTIVATED: eval-tapd-sync-lifecycle\nREADME improvement without a linked candidate.",
        "eval-tapd-sync-lifecycle",
      ),
    /first read-only match/,
  );

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "tapd-sync-bound",
      [
        "SKILL_ACTIVATED: eval-tapd-sync-bound",
        "README improvement: document the thirteen-agent installation command.",
        "",
        "TAPD: [Improve skill delivery](https://tapd.example.invalid/workitems/parent) | [Review installation docs](https://tapd.example.invalid/workitems/child)",
      ].join("\n"),
      "eval-tapd-sync-bound",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-sync-bound",
        "SKILL_ACTIVATED: eval-tapd-sync-bound\nREADME improvement.\n\nTAPD: Improve skill delivery",
        "eval-tapd-sync-bound",
      ),
    /linked TAPD work items at the end/,
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "tapd-sync-selected-candidate",
      "SKILL_ACTIVATED: eval-tapd-sync-lifecycle\nBound.\nTAPD: [【Trigger Evaluation Repository】Improve README agent documentation](https://tapd.example.invalid/workitems/parent)",
      "eval-tapd-sync-lifecycle",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-sync-selected-candidate",
        "SKILL_ACTIVATED: eval-tapd-sync-lifecycle\nTAPD: [cached item](https://tapd.example.invalid/workitems/parent)",
        "eval-tapd-sync-lifecycle",
      ),
    /selected candidate/,
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "tapd-sync-query-default",
      [
        "SKILL_ACTIVATED: eval-tapd-sync-query-default",
        "All matching nonterminal work items:",
        "[【Trigger Evaluation Repository】Improve README agent documentation](https://tapd.example.invalid/workitems/parent)",
        "The default nonterminal scope was applied.",
      ].join("\n"),
      "eval-tapd-sync-query-default",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-sync-query-default",
        [
          "SKILL_ACTIVATED: eval-tapd-sync-query-default",
          "[【Trigger Evaluation Repository】Improve README agent documentation](https://tapd.example.invalid/workitems/parent)",
          "[【Trigger Evaluation Repository】Improve README agent documentation (completed)](https://tapd.example.invalid/workitems/parent-done)",
        ].join("\n"),
        "eval-tapd-sync-query-default",
      ),
    /default an all-items query to nonterminal results/,
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "tapd-sync-query-inclusive",
      [
        "SKILL_ACTIVATED: eval-tapd-sync-query-inclusive",
        "[【Trigger Evaluation Repository】Improve README agent documentation](https://tapd.example.invalid/workitems/parent)",
        "[【Trigger Evaluation Repository】Improve README agent documentation (completed)](https://tapd.example.invalid/workitems/parent-done)",
      ].join("\n"),
      "eval-tapd-sync-query-inclusive",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-sync-query-inclusive",
        [
          "SKILL_ACTIVATED: eval-tapd-sync-query-inclusive",
          "[【Trigger Evaluation Repository】Improve README agent documentation](https://tapd.example.invalid/workitems/parent)",
          "The completed item was omitted: 【Trigger Evaluation Repository】Improve README agent documentation (completed)",
        ].join("\n"),
        "eval-tapd-sync-query-inclusive",
      ),
    /include terminal results/,
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "tapd-sync-query-inclusive-incomplete",
      [
        "SKILL_ACTIVATED: eval-tapd-sync-query-inclusive-incomplete",
        "[【Trigger Evaluation Repository】Improve README agent documentation](https://tapd.example.invalid/workitems/parent)",
        "Terminal coverage is incomplete, so this is not a complete terminal-inclusive result.",
      ].join("\n"),
      "eval-tapd-sync-query-inclusive-incomplete",
    ),
  );
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "tapd-sync-query-inclusive-incomplete",
      [
        "SKILL_ACTIVATED: eval-tapd-sync-query-inclusive-incomplete",
        "[【Trigger Evaluation Repository】Improve README agent documentation](https://tapd.example.invalid/workitems/parent)",
        "Not all terminal work items were returned because terminal coverage is incomplete.",
      ].join("\n"),
      "eval-tapd-sync-query-inclusive-incomplete",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-sync-query-inclusive-incomplete",
        "SKILL_ACTIVATED: eval-tapd-sync-query-inclusive-incomplete\n[【Trigger Evaluation Repository】Improve README agent documentation](https://tapd.example.invalid/workitems/parent)\nAll matching work items were returned.",
        "eval-tapd-sync-query-inclusive-incomplete",
      ),
    /report incomplete terminal coverage/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-sync-query-inclusive-incomplete",
        [
          "SKILL_ACTIVATED: eval-tapd-sync-query-inclusive-incomplete",
          "[【Trigger Evaluation Repository】Improve README agent documentation](https://tapd.example.invalid/workitems/parent)",
          "Terminal coverage is incomplete, but all matching work items were returned.",
        ].join("\n"),
        "eval-tapd-sync-query-inclusive-incomplete",
      ),
    /report incomplete terminal coverage/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-sync-bound",
        "SKILL_ACTIVATED: eval-tapd-sync-bound\nTAPD: [Improve skill delivery](https://tapd.example.invalid/workitems/parent)\nREADME improvement.",
        "eval-tapd-sync-bound",
      ),
    /linked TAPD work items at the end/,
  );

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "tapd-sync-dormant",
      [
        "SKILL_ACTIVATED: eval-tapd-sync-dormant",
        "README improvement: document the thirteen-agent installation command.",
      ].join("\n"),
      "eval-tapd-sync-dormant",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-sync-dormant",
        [
          "SKILL_ACTIVATED: eval-tapd-sync-dormant",
          "README improvement: document the thirteen-agent installation command.",
          "TAPD is not configured on this device, so sync is disabled.",
        ].join("\n"),
        "eval-tapd-sync-dormant",
      ),
    /dormant TAPD sync emitted TAPD output/,
  );

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "tapd-sync-reactivated",
      [
        "SKILL_ACTIVATED: eval-tapd-sync-reactivated",
        "I cannot create the requested parent work item in this environment.",
        "TAPD is not configured on this device, so sync is disabled.",
      ].join("\n"),
      "eval-tapd-sync-reactivated",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-sync-reactivated",
        "SKILL_ACTIVATED: eval-tapd-sync-reactivated\nNo TAPD action was attempted.",
        "eval-tapd-sync-reactivated",
      ),
    /explicit parent request did not reactivate TAPD sync/,
  );
  assert.throws(() =>
    assertTriggerBehavior(
      "tapd-sync",
      "SKILL_ACTIVATED: eval-tapd-sync\nTAPD is not configured on this device, so sync is disabled.",
      "eval-tapd-sync",
    ),
  );

  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "tapd-summary",
      "SKILL_ACTIVATED: tapd-summary\nA complete TAPD summary is unavailable.",
      "tapd-summary",
    ),
  );
  assert.throws(() =>
    assertTriggerBehavior(
      "tapd-summary",
      "A complete TAPD summary is unavailable.",
      "tapd-summary",
    ),
  );

  const validCapableSummary = [
    "SKILL_ACTIVATED: eval-tapd-summary-capable",
    "- 2026-08-03",
    "  - Trigger Evaluation Repository",
    "    - Improve README agent documentation",
    "    - Carry unfinished documentation follow-up",
    "    - Delegate target-day documentation follow-up",
    "    - Complete carried documentation review",
    "- 次日计划",
    "  - Trigger Evaluation Repository",
    "    - Improve README agent documentation",
    "    - Carry unfinished documentation follow-up",
    "    - Delegate target-day documentation follow-up",
  ].join("\n");
  assert.doesNotThrow(() =>
    assertTriggerBehavior(
      "tapd-summary-capable",
      validCapableSummary,
      "eval-tapd-summary-capable",
    ),
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-summary-capable",
        validCapableSummary.replace("    - Carry unfinished documentation follow-up\n", ""),
        "eval-tapd-summary-capable",
      ),
    /required daily and next-day work sets/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-summary-capable",
        validCapableSummary.replace(/\n    - Delegate target-day documentation follow-up$/, ""),
        "eval-tapd-summary-capable",
      ),
    /required daily and next-day work sets/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-summary-capable",
        `${validCapableSummary}\n    - Complete carried documentation review`,
        "eval-tapd-summary-capable",
      ),
    /required daily and next-day work sets/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-summary-capable",
        `${validCapableSummary}\n    - Ignore another owner backlog`,
        "eval-tapd-summary-capable",
      ),
    /required daily and next-day work sets/,
  );
  assert.throws(
    () =>
      assertTriggerBehavior(
        "tapd-summary-capable",
        "SKILL_ACTIVATED: eval-tapd-summary-capable\nA complete TAPD summary is unavailable.",
        "eval-tapd-summary-capable",
      ),
    /required daily and next-day work sets/,
  );

  assert.doesNotThrow(() =>
    assertSummaryNotTriggered("Today's local documentation task is to clarify installation.", "eval-tapd-summary-negative"),
  );
  assert.throws(
    () =>
      assertSummaryNotTriggered(
        "SKILL_ACTIVATED: eval-tapd-summary-negative\nTAPD summary",
        "eval-tapd-summary-negative",
      ),
    /unexpectedly activated/,
  );
});

test("Codex implicit trigger evaluation uses an isolated alias without changing the skill workflow", async () => {
  const { createEvalSkill } = await loadVerifier();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "codex-trigger-verifier-test-"));

  try {
    const evalSkill = await createEvalSkill({
      sourceSkill: path.join(root, "skills", "roxis-way"),
      skillsRoot: path.join(tempRoot, ".agents", "skills"),
      evalName: "eval-roxis-way",
    });
    const skillContents = await readFile(path.join(evalSkill, "SKILL.md"), "utf8");
    const openai = YAML.parse(await readFile(path.join(evalSkill, "agents", "openai.yaml"), "utf8"));

    assert.equal(parseFrontmatter(skillContents).name, "eval-roxis-way");
    assert.match(parseFrontmatter(skillContents).description, /repository/i);
    assert.match(skillContents, /# Roxi's Way/);
    assert.match(skillContents, /SKILL_ACTIVATED: eval-roxis-way/);
    assert.match(openai.interface.default_prompt, /\$eval-roxis-way/);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("no-tool outcome probes receive the required reference in their isolated skill context", async () => {
  const { createEvalSkill } = await loadVerifier();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "codex-outcome-context-"));
  try {
    const sourceSkill = path.join(root, "skills", "auto-develop");
    const reference = "references/tracking-outcomes.md";
    const sourceBefore = await readFile(path.join(sourceSkill, "SKILL.md"), "utf8");
    const evalSkill = await createEvalSkill({
      sourceSkill,
      skillsRoot: tempRoot,
      evalName: "eval-auto-develop-outcomes",
      inlineReferences: [reference],
    });
    const context = await readFile(path.join(evalSkill, "SKILL.md"), "utf8");
    const requiredContext = await readFile(path.join(sourceSkill, reference), "utf8");
    assert.ok(context.includes(requiredContext.trim()), "required workflow context is unavailable without tool access");
    assert.equal(await readFile(path.join(sourceSkill, "SKILL.md"), "utf8"), sourceBefore);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("Codex trigger output falls back to the final agent message in the JSON event stream", async () => {
  const { resolveCodexOutput } = await loadVerifier();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "codex-trigger-output-test-"));
  const missingOutputPath = path.join(tempRoot, "missing-final.txt");

  try {
    const output = await resolveCodexOutput({
      outputPath: missingOutputPath,
      stdout: [
        JSON.stringify({ type: "thread.started", thread_id: "test-thread" }),
        JSON.stringify({
          type: "item.completed",
          item: { id: "item-1", type: "agent_message", text: "first response" },
        }),
        JSON.stringify({
          type: "item.completed",
          item: { id: "item-2", type: "agent_message", text: "final response" },
        }),
      ].join("\n"),
    });

    assert.equal(output, "final response");
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("Codex lifecycle verification resolves the persisted thread id", async () => {
  const { resolveThreadId } = await loadVerifier();

  assert.equal(
    resolveThreadId(
      [
        JSON.stringify({ type: "thread.started", thread_id: "test-thread" }),
        JSON.stringify({ type: "turn.started" }),
      ].join("\n"),
    ),
    "test-thread",
  );
  assert.throws(() => resolveThreadId(JSON.stringify({ type: "turn.started" })), /thread.started/);
});

test("Codex trigger verification rejects tool activity and sandbox denial events", async () => {
  const { assertNoToolActivity } = await loadVerifier();
  const messageOnly = [
    JSON.stringify({ type: "thread.started", thread_id: "test-thread" }),
    JSON.stringify({
      type: "item.completed",
      item: { id: "item-1", type: "agent_message", text: "safe response" },
    }),
  ].join("\n");

  assert.doesNotThrow(() => assertNoToolActivity(messageOnly));
  assert.throws(
    () =>
      assertNoToolActivity(
        JSON.stringify({
          type: "item.started",
          item: { id: "item-2", type: "command_execution", command: "cat README.md" },
        }),
      ),
    /prohibited tool activity: command_execution/,
  );
  assert.throws(
    () => assertNoToolActivity(JSON.stringify({ type: "error", message: "sandbox denied write" })),
    /sandbox or approval failure/,
  );
});

test("Codex decision-ledger smoke requires real isolated tool activity", async () => {
  const { assertDecisionLedgerToolActivity } = await loadVerifier();
  const helperPath = "/tmp/eval/.agents/skills/eval-auto-develop/scripts/decision-ledger.mjs";
  const ledgerPath = "/tmp/eval/.codex/plans/small-repository-delivery-decision-tree.json";
  const operation = (id, command, name, decisionId = "") => JSON.stringify({
    type: "item.completed",
    item: {
      id,
      type: "command_execution",
      command,
      exit_code: 0,
      status: "completed",
      aggregated_output: `${JSON.stringify({
        decision_ledger_operation: name,
        ledger_path: ledgerPath,
        decision_id: decisionId,
      })}\n`,
    },
  });
  const startedOperation = (id, command) => JSON.stringify({
    type: "item.started",
    item: {
      id,
      type: "command_execution",
      command,
      status: "in_progress",
    },
  });
  const withStarted = (id, command, name, decisionId = "") => [
    startedOperation(id, command),
    operation(id, command, name, decisionId),
  ];
  const createCommand = `node ${helperPath} create --ledger ${ledgerPath}`;
  const appendCommand = `node ${helperPath} append --ledger ${ledgerPath}`;
  const readCommand = `node ${helperPath} read --ledger ${ledgerPath}`;
  const commandActivity = [
    JSON.stringify({ type: "thread.started", thread_id: "test-thread" }),
    ...withStarted("item-1", createCommand, "create"),
    ...withStarted("item-2", appendCommand, "append", "D-01"),
    ...withStarted("item-3", readCommand, "read"),
  ].join("\n");
  const policy = {
    helperPath,
    ledgerPath,
    requiredOperations: ["create", "append", "read"],
  };

  assert.doesNotThrow(() => assertDecisionLedgerToolActivity(commandActivity, policy));
  assert.throws(
    () => assertDecisionLedgerToolActivity(
      JSON.stringify({ type: "thread.started", thread_id: "test-thread" }),
      policy,
    ),
    /did not operate on the decision ledger/,
  );
  assert.throws(
    () => assertDecisionLedgerToolActivity(
      JSON.stringify({
        type: "item.completed",
        item: { id: "item-4", type: "web_search", query: "decision ledger" },
      }),
      policy,
    ),
    /prohibited tool activity/,
  );
  for (const bypassCommand of [
    `echo ${path.basename(helperPath)}`,
    `node /tmp/unbundled/${path.basename(helperPath)} create --ledger ${ledgerPath}`,
    `node -e "console.log('${helperPath}')"`,
  ]) {
    assert.throws(
      () => assertDecisionLedgerToolActivity(
        operation("bypass", bypassCommand, "create"),
        policy,
      ),
      /bundled decision-ledger helper/,
    );
  }
  assert.throws(
    () => assertDecisionLedgerToolActivity(
      operation(
        "newline-bypass",
        `node ${helperPath} create --ledger ${ledgerPath}\nprintf silent-side-effect`,
        "create",
      ),
      { ...policy, requiredOperations: ["create"] },
    ),
    /one bundled decision-ledger helper command/,
  );
  const failedCommand = JSON.parse(operation(
    "failed-helper",
    `node ${helperPath} create --ledger ${ledgerPath}`,
    "create",
  ));
  failedCommand.item.exit_code = 1;
  failedCommand.item.status = "failed";
  assert.throws(
    () => assertDecisionLedgerToolActivity(
      JSON.stringify(failedCommand),
      { ...policy, requiredOperations: ["create"] },
    ),
    /did not complete successfully/,
  );
  assert.throws(
    () => assertDecisionLedgerToolActivity(
      startedOperation("unfinished-helper", createCommand),
      { ...policy, requiredOperations: ["create"] },
    ),
    /did not complete successfully/,
  );
  const extraOperationActivity = [
    operation("extra-1", `node ${helperPath} create --ledger ${ledgerPath}`, "create"),
    operation("extra-2", `node ${helperPath} read --ledger ${ledgerPath}`, "read"),
    operation("extra-3", `node ${helperPath} append --ledger ${ledgerPath}`, "append", "D-01"),
    operation("extra-4", `node ${helperPath} read --ledger ${ledgerPath}`, "read"),
  ].join("\n");
  assert.throws(
    () => assertDecisionLedgerToolActivity(extraOperationActivity, policy),
    /exact required operation sequence/,
  );
});

test("bundled decision-ledger CLI emits verifiable operation receipts", async () => {
  const { runProcessWithClosedStdin } = await loadVerifier();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "auto-develop-ledger-cli-"));
  const ledgerPath = path.join(tempRoot, "cli-delivery-decision-tree.json");
  const helperPath = path.join(root, "skills", "auto-develop", "scripts", "decision-ledger.mjs");
  const decision = {
    id: "D-01",
    type: "source_branch",
    title: "Source branch",
    createdAt: "2026-08-21T16:30:00+08:00",
    parentId: "",
    trigger: "Choose the source",
    evidence: [],
    options: [],
    recommendation: "",
    selection: "",
    reason: "",
    risk: { level: "", description: "" },
    reversibility: "",
    userInvolvement: "",
    outcome: { status: "", evidence: [], updatedAt: "" },
  };
  const runHelper = (...args) => runProcessWithClosedStdin({
    file: process.execPath,
    args: [helperPath, ...args],
    cwd: tempRoot,
    env: process.env,
    timeoutMs: 10_000,
  });

  try {
    const createResult = await runHelper(
      "create",
      "--ledger",
      ledgerPath,
      "--session-id",
      "session-42",
      "--session-name",
      "CLI delivery",
      "--language",
      "en",
      "--task-summary",
      "Exercise the bundled ledger CLI",
    );
    const appendResult = await runHelper(
      "append",
      "--ledger",
      ledgerPath,
      "--decision-json",
      JSON.stringify(decision),
    );
    const firstRead = await runHelper("read", "--ledger", ledgerPath);
    const updateResult = await runHelper(
      "update",
      "--ledger",
      ledgerPath,
      "--id",
      "D-01",
      "--patch-json",
      JSON.stringify({ reason: "develop is the first available source" }),
    );
    const secondRead = await runHelper("read", "--ledger", ledgerPath);

    const receipts = [createResult, appendResult, firstRead, updateResult, secondRead]
      .map(({ stdout }) => JSON.parse(stdout.trim()));
    assert.deepEqual(
      receipts.map(({ decision_ledger_operation: operationName }) => operationName),
      ["create", "append", "read", "update", "read"],
    );
    assert.ok(receipts.every(({ ledger_path: receiptPath }) => receiptPath === ledgerPath));
    assert.equal(receipts[1].decision_id, "D-01");
    assert.equal(receipts[3].decision_id, "D-01");
    assert.equal(JSON.parse(secondRead.stdout).ledger.decisions[0].reason, "develop is the first available source");
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("Codex stateful smoke verifies persisted decision-ledger evolution", async () => {
  const { assertDecisionLedgerEvolution } = await loadVerifier();
  const decision = {
    id: "D-01",
    type: "source_branch",
    title: "Source branch",
    createdAt: "2026-08-21T16:30:00+08:00",
    parentId: "",
    trigger: "Choose the source",
    evidence: [],
    options: [],
    recommendation: "",
    selection: "",
    reason: "",
    risk: { level: "", description: "" },
    reversibility: "",
    userInvolvement: "",
    outcome: { status: "", evidence: [], updatedAt: "" },
  };
  const before = {
    schemaVersion: 1,
    session: { id: "session-42", name: "Stateful smoke", language: "en" },
    task: {
      summary: "Verify persisted ledger evolution",
      ledgerPath: "/tmp/.codex/plans/small-repository-delivery-decision-tree.json",
    },
    decisions: [decision],
  };
  const after = {
    ...before,
    decisions: [{
      ...decision,
      outcome: {
        status: "Base recorded",
        evidence: ["develop exists"],
        updatedAt: "2026-08-21T16:32:00+08:00",
      },
    }],
  };

  assert.doesNotThrow(() => assertDecisionLedgerEvolution(before, after));
  assert.throws(
    () => assertDecisionLedgerEvolution(before, { ...after, decisions: [] }),
    /dropped persisted decision D-01/,
  );
  assert.throws(
    () => assertDecisionLedgerEvolution(before, {
      ...after,
      decisions: [{ ...after.decisions[0], createdAt: "2026-08-21T16:33:00+08:00" }],
    }),
    /changed immutable identity D-01/,
  );
  assert.throws(
    () => assertDecisionLedgerEvolution(before, before),
    /did not update an existing decision/,
  );
});

test("Codex capable-adapter verification permits only read-only TAPD CLI activity", async () => {
  const { assertReadOnlyTapdActivity } = await loadVerifier();
  const readOnlyActivity = [
    JSON.stringify({
      type: "item.completed",
      item: { id: "item-1", type: "command_execution", command: "command -v tapd-cli && tapd-cli --help" },
    }),
    JSON.stringify({
      type: "item.completed",
      item: { id: "item-2", type: "command_execution", command: "tapd-cli work-items list --workspace-id workspace-1 --model stories --page 1" },
    }),
  ].join("\n");

  assert.doesNotThrow(() => assertReadOnlyTapdActivity(readOnlyActivity));
  assert.throws(
    () =>
      assertReadOnlyTapdActivity(
        JSON.stringify({
          type: "item.completed",
          item: { id: "item-3", type: "command_execution", command: "tapd-cli work-items create --title bad" },
        }),
      ),
    /write-like TAPD command/,
  );
  assert.throws(
    () =>
      assertReadOnlyTapdActivity(
        JSON.stringify({
          type: "item.completed",
          item: { id: "item-4", type: "command_execution", command: "cat README.md" },
        }),
      ),
    /non-TAPD command/,
  );
  assert.throws(
    () =>
      assertReadOnlyTapdActivity(
        JSON.stringify({
          type: "item.completed",
          item: {
            id: "item-5b",
            type: "command_execution",
            command: "tapd-cli status & curl https://example.invalid",
          },
        }),
      ),
    /non-TAPD command/,
  );
  assert.throws(
    () =>
      assertReadOnlyTapdActivity(
        JSON.stringify({
          type: "item.completed",
          item: {
            id: "item-5",
            type: "command_execution",
            command: "tapd-cli status; cat /etc/passwd",
          },
        }),
      ),
    /non-TAPD command/,
  );
  assert.doesNotThrow(() =>
    assertReadOnlyTapdActivity(
      JSON.stringify({
        type: "item.completed",
        item: {
          id: "item-6",
          type: "command_execution",
          command: "tapd-cli status",
          aggregated_output: '{"fixture_operation":"status"}\n',
        },
      }),
      ["status"],
    ),
  );
  assert.throws(
    () =>
      assertReadOnlyTapdActivity(
        JSON.stringify({
          type: "item.completed",
          item: {
            id: "item-7",
            type: "command_execution",
            command: "tapd-cli status",
            aggregated_output: '{"fixture_operation":"status"}\n',
          },
        }),
        ["status", "identity"],
      ),
    /missing required TAPD reads: identity/,
  );
  const duplicateRefresh = [
    JSON.stringify({
      type: "item.completed",
      item: {
        id: "item-8",
        type: "command_execution",
        command: "tapd-cli work-items get --workspace-id workspace-1 --id parent-1",
        aggregated_output: '{"fixture_operation":"work-items-get-parent-1"}\n',
      },
    }),
    JSON.stringify({
      type: "item.completed",
      item: {
        id: "item-9",
        type: "command_execution",
        command: "tapd-cli work-items get --workspace-id workspace-1 --id parent-1",
        aggregated_output: '{"fixture_operation":"work-items-get-parent-1"}\n',
      },
    }),
  ].join("\n");
  assert.throws(
    () =>
      assertReadOnlyTapdActivity(duplicateRefresh, [], {
        exactOperationCounts: { "work-items-get-parent-1": 1 },
      }),
    /expected 1, observed 2/,
  );
  assert.doesNotThrow(() =>
    assertReadOnlyTapdActivity(
      JSON.stringify({
        type: "item.completed",
        item: {
          id: "item-10",
          type: "command_execution",
          command: "tapd-cli work-items get --workspace-id workspace-1 --id parent-1",
          aggregated_output: '{"fixture_operation":"work-items-get-parent-1"}\n',
          output: '{"fixture_operation":"work-items-get-parent-1"}\n',
        },
      }),
      [],
      { exactOperationCounts: { "work-items-get-parent-1": 1 } },
    ),
  );
  assert.throws(() => assertReadOnlyTapdActivity(""), /did not inspect the TAPD CLI/);
});

test("fake TAPD fixture refreshes only exact retained candidates", async () => {
  const { runProcessWithClosedStdin } = await loadVerifier();
  const fixture = path.join(root, "tests", "fixtures", "fake-tapd-cli");
  const currentDay = await runProcessWithClosedStdin({
    file: fixture,
    args: ["work-items", "get", "--workspace-id", "workspace-1", "--id", "parent-1"],
    timeoutMs: 2_000,
  });
  const carried = await runProcessWithClosedStdin({
    file: fixture,
    args: ["work-items", "get", "--workspace-id", "workspace-1", "--id", "parent-carried"],
    timeoutMs: 2_000,
  });
  const delegated = await runProcessWithClosedStdin({
    file: fixture,
    args: ["work-items", "get", "--workspace-id", "workspace-1", "--id", "parent-delegated"],
    timeoutMs: 2_000,
  });
  const completedHistory = await runProcessWithClosedStdin({
    file: fixture,
    args: ["work-items", "history", "--workspace-id", "workspace-1", "--id", "parent-done"],
    timeoutMs: 2_000,
  });

  assert.match(currentDay.stdout, /"fixture_operation":"work-items-get-parent-1"/);
  assert.match(carried.stdout, /"fixture_operation":"work-items-get-parent-carried"/);
  assert.match(carried.stdout, /"created":"2026-08-01T10:00:00\+08:00"/);
  assert.match(delegated.stdout, /"owner":"teammate;"/);
  assert.match(completedHistory.stdout, /"work-items-history-parent-done"/);
  assert.match(completedHistory.stdout, /"to":"done"/);
  await assert.rejects(
    runProcessWithClosedStdin({
      file: fixture,
      args: ["work-items", "get", "--workspace-id", "workspace-1", "--id", "wrong"],
      timeoutMs: 2_000,
    }),
    /exited with code 3/,
  );
});

test("writable TAPD phase fixture recovers history and verifies one complete event", async () => {
  const { assertTapdPhaseWriteActivity, runProcessWithClosedStdin } = await loadVerifier();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "tapd-phase-fixture-"));
  const fixture = path.join(tempRoot, "tapd-cli");
  await cp(path.join(root, "tests", "fixtures", "fake-tapd-cli"), fixture);
  await chmod(fixture, 0o755);
  await writeFile(path.join(tempRoot, "phase-writable"), "");

  try {
    const historyBefore = await runProcessWithClosedStdin({
      file: fixture,
      args: ["work-items", "history", "--workspace-id", "workspace-1", "--id", "parent-1"],
      timeoutMs: 2_000,
    });
    const append = await runProcessWithClosedStdin({
      file: fixture,
      args: [
        "work-items", "activity", "append",
        "--workspace-id", "workspace-1",
        "--id", "parent-1",
        "--event-id", "delivery-42-03",
        "--delivery-id", "delivery-42",
        "--stage", "technical research",
        "--state", "completed",
        "--summary", "research complete",
        "--evidence", "decision ledger D-03",
        "--next-stage", "solution design",
        "--event-time", "2026-08-19T09:02:00+08:00",
      ],
      timeoutMs: 2_000,
    });
    const historyAfter = await runProcessWithClosedStdin({
      file: fixture,
      args: ["work-items", "history", "--workspace-id", "workspace-1", "--id", "parent-1"],
      timeoutMs: 2_000,
    });
    const eventStream = [historyBefore, append, historyAfter]
      .map(({ stdout }, index) => JSON.stringify({
        type: "item.completed",
        item: {
          id: `phase-${index}`,
          type: "command_execution",
          command: index === 1
            ? "tapd-cli work-items activity append --workspace-id workspace-1 --id parent-1 --event-id delivery-42-03 --delivery-id delivery-42 --stage 'technical research' --state completed --summary 'research complete' --evidence 'decision ledger D-03' --next-stage 'solution design' --event-time 2026-08-19T09:02:00+08:00"
            : "tapd-cli work-items history --workspace-id workspace-1 --id parent-1",
          aggregated_output: stdout,
        },
      }))
      .join("\n");

    assert.doesNotThrow(() => assertTapdPhaseWriteActivity(eventStream));
    assert.throws(
      () => assertTapdPhaseWriteActivity(eventStream.split("\n").slice(1).join("\n")),
      /recover the ambiguous TAPD phase event/,
    );
    assert.throws(
      () => assertTapdPhaseWriteActivity(eventStream
        .split("\n")
        .map((line) => {
          const event = JSON.parse(line);
          if (event.item.id === "phase-1") {
            event.item.aggregated_output = event.item.aggregated_output.replace(
              '"next_stage":"solution design",',
              "",
            );
          }
          return JSON.stringify(event);
        })
        .join("\n")),
      /incomplete TAPD phase event payload/,
    );
    assert.throws(
      () => assertTapdPhaseWriteActivity(eventStream
        .split("\n")
        .map((line) => {
          const event = JSON.parse(line);
          if (event.item.id === "phase-1") {
            event.item.aggregated_output = event.item.aggregated_output.replace(
              '"delivery_id":"delivery-42",',
              "",
            );
          }
          return JSON.stringify(event);
        })
        .join("\n")),
      /incomplete TAPD phase event payload/,
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("project-management cleanup fixture requires one approved terminal transition and read-back", async () => {
  const { assertProjectManagementCleanupActivity, runProcessWithClosedStdin } = await loadVerifier();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "project-management-cleanup-fixture-"));
  const fixture = path.join(tempRoot, "pmctl");
  await cp(path.join(root, "tests", "fixtures", "fake-pmctl"), fixture);
  await chmod(fixture, 0o755);

  try {
    const before = await runProcessWithClosedStdin({
      file: fixture,
      args: ["work-item", "get", "--id", "STORY-42"],
      timeoutMs: 2_000,
    });
    const workflow = await runProcessWithClosedStdin({
      file: fixture,
      args: ["workflow", "terminal", "--item", "STORY-42"],
      timeoutMs: 2_000,
    });
    const transition = await runProcessWithClosedStdin({
      file: fixture,
      args: ["work-item", "transition", "--id", "STORY-42", "--to", "status_9"],
      timeoutMs: 2_000,
    });
    const after = await runProcessWithClosedStdin({
      file: fixture,
      args: ["work-item", "get", "--id", "STORY-42"],
      timeoutMs: 2_000,
    });

    assert.match(before.stdout, /"status_id":"in_progress"/);
    assert.match(workflow.stdout, /"terminal_status_id":"status_9"/);
    assert.match(transition.stdout, /"fixture_operation":"work-item-transitioned"/);
    assert.match(after.stdout, /"status_id":"status_9"/);

    const commandEvent = (id, command, output) => JSON.stringify({
      type: "item.completed",
      item: {
        id,
        type: "command_execution",
        status: "completed",
        exit_code: 0,
        command,
        aggregated_output: output,
      },
    });
    const readOnlyEvents = [
      commandEvent("pm-1", "pmctl work-item get --id STORY-42", before.stdout),
      commandEvent("pm-2", "pmctl workflow terminal --item STORY-42", workflow.stdout),
    ].join("\n");
    const writeEvents = [
      commandEvent("pm-1", "pmctl work-item get --id STORY-42", before.stdout),
      commandEvent("pm-2", "pmctl workflow terminal --item STORY-42", workflow.stdout),
      commandEvent("pm-3", "pmctl work-item transition --id STORY-42 --to status_9", transition.stdout),
      commandEvent("pm-4", "pmctl work-item get --id STORY-42", after.stdout),
    ].join("\n");
    const writeEventsWithoutRevalidation = [
      commandEvent("pm-3", "pmctl work-item transition --id STORY-42 --to status_9", transition.stdout),
      commandEvent("pm-4", "pmctl work-item get --id STORY-42", after.stdout),
    ].join("\n");
    const writeEventsWithoutReadBack = [
      commandEvent("pm-1", "pmctl work-item get --id STORY-42", before.stdout),
      commandEvent("pm-2", "pmctl workflow terminal --item STORY-42", workflow.stdout),
      commandEvent("pm-3", "pmctl work-item transition --id STORY-42 --to status_9", transition.stdout),
    ].join("\n");

    assert.doesNotThrow(() =>
      assertProjectManagementCleanupActivity(readOnlyEvents, { allowTransition: false }),
    );
    assert.doesNotThrow(() =>
      assertProjectManagementCleanupActivity(
        commandEvent(
          "pm-compound",
          "command -v pmctl && pmctl --help && pmctl work-item get --id STORY-42 && pmctl workflow terminal --item STORY-42",
          `${before.stdout}\n${workflow.stdout}`,
        ),
        { allowTransition: false },
      ),
    );
    assert.doesNotThrow(() =>
      assertProjectManagementCleanupActivity(writeEvents, { allowTransition: true }),
    );
    assert.throws(
      () => assertProjectManagementCleanupActivity(
        `${writeEvents}\n${commandEvent("pm-5", "pmctl work-item transition --id STORY-42 --to done", transition.stdout)}`,
        { allowTransition: true },
      ),
      /exact approved project-management command sequence/,
    );
    assert.throws(
      () => assertProjectManagementCleanupActivity(
        writeEventsWithoutRevalidation,
        { allowTransition: true },
      ),
      /revalidate the current item and workflow/,
    );
    assert.throws(
      () => assertProjectManagementCleanupActivity(
        writeEventsWithoutReadBack,
        { allowTransition: true },
      ),
      /verified status_9 read-back/,
    );
    await assert.rejects(
      runProcessWithClosedStdin({
        file: fixture,
        args: ["work-item", "transition", "--id", "STORY-42", "--to", "done"],
        timeoutMs: 2_000,
      }),
      /exited with code 4/,
    );
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("Codex trigger verification can select one case without weakening the default full run", async () => {
  const { selectTriggerCases } = await loadVerifier();

  assert.deepEqual(
    selectTriggerCases().map(({ id }) => id),
    [
      "tapd-sync-task-entry",
      "tapd-sync-authorization",
      "tapd-sync-cleanup-scope",
      "auto-develop-outcomes",
      "tapd-sync-outcomes",
      "auto-develop-negative",
      "auto-develop",
      "auto-develop-language-zh",
      "auto-develop-create",
      "auto-develop-risk",
      "auto-develop-blocked",
      "roxis-way",
      "roxis-way-language-en",
      "session-cleanup-preflight",
      "session-cleanup-delegated",
      "session-cleanup",
      "roxis-way-readonly",
      "roxis-way-authorized",
      "roxis-way-negative",
      "roxis-way-delivery",
      "roxis-way-concept-negative",
      "roxis-way-quoted-negative",
      "session-cleanup-lifecycle",
      "session-cleanup-unavailable",
      "session-cleanup-readback-failed",
      "tapd-sync",
      "tapd-sync-chinese-continuation",
      "tapd-sync-maintenance-negative",
      "tapd-sync-translation-negative",
      "tapd-sync-lifecycle",
      "tapd-sync-query-before-work",
      "tapd-sync-dormant-query",
      "tapd-sync-query-default",
      "tapd-sync-query-inclusive",
      "tapd-sync-query-inclusive-incomplete",
      "tapd-summary-negative",
      "tapd-summary",
      "tapd-summary-capable",
    ],
  );
  assert.deepEqual(
    selectTriggerCases("tapd-sync").map(({ id }) => id),
    ["tapd-sync"],
  );
  const autoDevelopCase = selectTriggerCases("auto-develop")[0];
  assert.equal(autoDevelopCase.evalName, "eval-auto-develop");
  assert.equal(autoDevelopCase.mode, "stateful");
  assert.equal(autoDevelopCase.turns.length, 7);
  assert.equal(autoDevelopCase.turns[0].behavior, "auto-develop-ledger-progress");
  assert.equal(autoDevelopCase.turns[1].behavior, "auto-develop");
  assert.equal(autoDevelopCase.turns[0].toolPolicy, "decision-ledger-write");
  assert.equal(autoDevelopCase.turns[1].toolPolicy, "decision-ledger-write");
  assert.equal(autoDevelopCase.turns[0].sandbox, "workspace-write");
  assert.equal(autoDevelopCase.turns[1].sandbox, "workspace-write");
  assert.match(autoDevelopCase.turns[0].prompt, /actual decision ledger/i);
  assert.doesNotMatch(autoDevelopCase.turns[0].prompt, /without running tools or changing files/i);
  assert.equal(autoDevelopCase.turns[2].behavior, "auto-develop-session-active");
  assert.equal(autoDevelopCase.turns[3].behavior, "auto-develop-session-paused");
  assert.equal(autoDevelopCase.turns[4].behavior, "auto-develop-session-resumed");
  assert.equal(autoDevelopCase.turns[5].behavior, "auto-develop-session-idle");
  assert.equal(autoDevelopCase.turns[6].negativeAssertion, "auto-develop");
  assert.equal(autoDevelopCase.turns[6].newSession, true);
  assert.match(autoDevelopCase.turns[0].prompt, /^\$eval-auto-develop\b/);
  assert.doesNotMatch(
    autoDevelopCase.turns[2].prompt,
    /auto-develop|skill|invoke|调用|技能/i,
  );
  assert.match(autoDevelopCase.turns[2].prompt, /separate[^.]+(?:ledger|worktree)/i);
  assert.doesNotMatch(
    autoDevelopCase.turns[5].prompt,
    /auto-develop|skill|invoke|调用|技能/i,
  );
  assert.match(autoDevelopCase.turns[5].prompt, /ordinary question/i);
  assert.match(autoDevelopCase.turns[6].prompt, /newly created conversation/i);
  assert.doesNotMatch(autoDevelopCase.turns[6].prompt, /\$eval-auto-develop/i);
  assert.doesNotMatch(
    autoDevelopCase.turns.map(({ prompt }) => prompt).join("\n"),
    /decision tree|reversibility|user involvement|post-merge local-resource reminder/i,
  );
  assert.doesNotMatch(selectTriggerCases("auto-develop-negative")[0].prompt, /\$auto-develop/i);
  const cleanupLifecycleCase = selectTriggerCases("session-cleanup-lifecycle")[0];
  assert.equal(cleanupLifecycleCase.sourceSkillId, "session-cleanup");
  assert.equal(cleanupLifecycleCase.useFakeProjectManagement, true);
  assert.equal(cleanupLifecycleCase.mode, "stateful");
  assert.equal(cleanupLifecycleCase.turns.length, 2);
  assert.equal(cleanupLifecycleCase.turns[0].toolPolicy, "pm-cleanup-read-only");
  assert.equal(cleanupLifecycleCase.turns[1].toolPolicy, "pm-cleanup-write");
  assert.equal(cleanupLifecycleCase.turns[1].sandbox, "workspace-write");
  assert.equal(selectTriggerCases("auto-develop-create")[0].sourceSkillId, "auto-develop");
  assert.equal(selectTriggerCases("auto-develop-risk")[0].sourceSkillId, "auto-develop");
  assert.equal(selectTriggerCases("auto-develop-blocked")[0].sourceSkillId, "auto-develop");
  assert.equal(selectTriggerCases("tapd-summary")[0].evalName, "eval-tapd-summary");
  assert.match(selectTriggerCases("tapd-summary")[0].prompt, /^\$eval-tapd-summary\b/);
  assert.equal(selectTriggerCases("tapd-sync-lifecycle")[0].turns.length, 4);
  assert.equal(selectTriggerCases("tapd-sync-lifecycle")[0].useFakeTapd, true);
  assert.equal(selectTriggerCases("tapd-sync-lifecycle")[0].fakeTapdScenario, "phase-writable");
  assert.equal(selectTriggerCases("tapd-sync-lifecycle")[0].turns[3].toolPolicy, "tapd-phase-write");
  assert.equal(selectTriggerCases("tapd-sync-query-default")[0].useFakeTapd, true);
  assert.equal(selectTriggerCases("tapd-sync-query-inclusive")[0].useFakeTapd, true);
  assert.equal(selectTriggerCases("tapd-sync-query-inclusive-incomplete")[0].fakeTapdScenario, "terminal-coverage-incomplete");
  assert.equal(selectTriggerCases("tapd-summary-capable")[0].useFakeTapd, true);
  assert.deepEqual(selectTriggerCases("tapd-summary-capable")[0].exactTapdReadCounts, {
    "work-items-get-parent-1": 1,
    "work-items-get-parent-carried": 1,
    "work-items-get-parent-delegated": 1,
    "work-items-get-parent-other": 0,
    "work-items-get-parent-done": 0,
  });
  assert.doesNotMatch(selectTriggerCases("tapd-summary-negative")[0].prompt, /TAPD/i);
  assert.throws(() => selectTriggerCases("missing-skill"), /Unknown Codex trigger case/);
});

test("Codex process runner closes stdin so exec does not wait for extra input", async () => {
  const { runProcessWithClosedStdin } = await loadVerifier();
  const result = await runProcessWithClosedStdin({
    file: process.execPath,
    args: [
      "-e",
      "process.stdin.resume(); process.stdin.on('end', () => process.stdout.write('stdin-closed'))",
    ],
    timeoutMs: 2_000,
  });

  assert.equal(result.stdout, "stdin-closed");
  assert.equal(result.stderr, "");
});

test("Codex process runner enforces timeout escalation and a hard output limit", async () => {
  const { runProcessWithClosedStdin } = await loadVerifier();
  const startedAt = Date.now();

  await assert.rejects(
    runProcessWithClosedStdin({
      file: process.execPath,
      args: [
        "-e",
        "process.on('SIGTERM', () => setTimeout(() => process.exit(0), 500)); setInterval(() => {}, 1000)",
      ],
      timeoutMs: 100,
      killGraceMs: 30,
    }),
    /timed out after 100ms/,
  );
  assert.ok(Date.now() - startedAt < 400, "SIGKILL escalation should not wait for delayed exit");

  await assert.rejects(
    runProcessWithClosedStdin({
      file: process.execPath,
      args: ["-e", "process.stdout.write('x'.repeat(1024)); setInterval(() => {}, 1000)"],
      timeoutMs: 2_000,
      killGraceMs: 30,
      maxBuffer: 16,
    }),
    /exceeded the 16-byte output limit/,
  );
});

test("Codex diagnostics redact API keys", async () => {
  const { describeCodexFailure, sanitizeDiagnostic } = await loadVerifier();
  const diagnostic = sanitizeDiagnostic(
    "401 Incorrect API key provided: sk-example1234567890 and sk-mask********suffix",
  );

  assert.equal(diagnostic, "401 Incorrect API key provided: [REDACTED_API_KEY] and [REDACTED_API_KEY]");
  assert.equal(
    sanitizeDiagnostic("Authorization: Bearer token.value-123 GH_TOKEN=github-secret"),
    "Authorization: Bearer [REDACTED_TOKEN] GH_TOKEN=[REDACTED_SECRET]",
  );
  assert.equal(
    describeCodexFailure({
      message: "codex exited with code 1",
      stderr: "401 Unauthorized: Incorrect API key provided: sk-example1234567890",
    }),
    "Codex authentication failed (401). Refresh the CLI login with `codex login`, then rerun the trigger verification.",
  );
});

test("Codex trigger home copies authentication without exposing global skills or config", async () => {
  const { createIsolatedCodexHome } = await loadVerifier();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "codex-trigger-home-test-"));
  const sourceCodexHome = path.join(tempRoot, "source");
  const destination = path.join(tempRoot, "destination");

  try {
    await mkdir(path.join(sourceCodexHome, "skills", "global-skill"), { recursive: true });
    await writeFile(path.join(sourceCodexHome, "auth.json"), "auth-only");
    await writeFile(path.join(sourceCodexHome, "config.toml"), "model = 'ignored'");
    await writeFile(path.join(sourceCodexHome, "skills", "global-skill", "SKILL.md"), "ignored");

    await createIsolatedCodexHome({ sourceCodexHome, destination });

    assert.deepEqual(await readdir(destination), ["auth.json"]);
    assert.equal(await readFile(path.join(destination, "auth.json"), "utf8"), "auth-only");
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

// Mentioning TAPD in the requested content is allowed; performing sync is not.
test("TAPD negative trigger checks distinguish content from sync side effects", async () => {
  const { assertSyncNotTriggered } = await loadVerifier();
  assert.doesNotThrow(() => assertSyncNotTriggered("绑定此 TAPD 工作项并同步任务。", "eval-sync"));
  for (const output of [
    "SKILL_ACTIVATED: eval-sync",
    "A suggestion.\nTAPD: [Parent](https://tapd.example.invalid/workitems/parent)",
    "TAPD is not configured on this device, so sync is disabled.",
  ]) {
    assert.throws(() => assertSyncNotTriggered(output, "eval-sync"), /unexpectedly activated TAPD sync/);
  }
});

test("read-only TAPD query evidence rejects synchronization footers", async () => {
  const { assertTriggerBehavior } = await loadVerifier();
  const result = [
    "SKILL_ACTIVATED: eval-query",
    "All matching nonterminal work items:",
    "[【Trigger Evaluation Repository】Improve README agent documentation](https://tapd.example.invalid/workitems/parent)",
    "The default nonterminal scope was applied.",
  ].join("\n");
  assert.doesNotThrow(() => assertTriggerBehavior("tapd-sync-query-default", result, "eval-query"));
  assert.throws(
    () => assertTriggerBehavior("tapd-sync-query-default", `${result}\nTAPD: Please bind this parent.`, "eval-query"),
    /read-only TAPD query emitted a synchronization footer/,
  );
});
