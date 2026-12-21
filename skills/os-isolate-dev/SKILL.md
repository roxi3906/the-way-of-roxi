---
name: os-isolate-dev
description: Apply task environment isolation and launch-script rules only when the actual target project name exactly matches open-science (case-sensitive). Auto-trigger in open-science after development lands (proactively prepare a manual-run isolated directory and show it only in the first reply after landing), when asked to organize 隔离环境, 隔离配置, 隔离启动 (or isolated env/config/launch), or for local launch scripts, Python/micromamba prep, and verification. Do not apply to open-science-usecases, aipoch-web, similarly named projects, generic environment questions, or requests to author, translate, or discuss this skill itself.
---

# Open Science Isolated Development

Keep environment preparation separate from everyday application startup. Apply these rules only after the project gate passes.

Use the same project gate and workflow in every host runtime. Accept host-supported explicit invocation without requiring a product-specific invocation prefix; automatic selection must also satisfy the project gate.

## Exact Project Gate

- Resolve the actual target repository name from trusted task context or local repository identity. A linked worktree belongs to its underlying repository regardless of directory name. From a Git remote, extract the repository name and strip only `.git`.
- Require exact, case-sensitive equality with `open-science`. Reject substring, prefix, fuzzy, case-insensitive, or display-name matches (`open-science-usecases`, `my-open-science`, `open-science-web`, `Open-Science`, `Open Science`, `aipoch-web`).
- Mentions of `open-science` in docs, quotes, dependencies, or neighboring directories do not establish the target project. Authoring, translating, or discussing this skill in another repository never activates it.
- If repository identity is unknown or conflicting, resolve it first. For any nonmatching project, skip this skill completely—even when the user mentions `隔离环境`, `隔离配置`, `隔离启动`, or names this skill explicitly.

## Trigger Rules and Task Choice

Auto-trigger only after the exact `open-science` gate passes:

- **Explicit isolation requests**: Activate when the user asks to organize, configure, or set up `隔离环境`, `隔离配置`, `隔离启动`, or English equivalents (isolated environment, isolated config, isolated launch/startup, local launch script). Treat the request as direct approval to enable isolation for this task; prepare `.dev-isolate/<purpose-name>/` and its launcher immediately without asking a redundant yes/no confirmation.
- **Post-implementation landing**: Activate when concrete code or feature development lands in `open-science`. Unless isolation was explicitly declined for this task, proactively organize the ready-to-run isolated directory `.dev-isolate/<purpose-name>/` (verified isolated config, runtime settings, and executable `start.sh`) for manual running without waiting to be asked.
- **First-reply-only display after landing**: Present the post-landing manual-run handoff (directory, direct run command, verification state, unverified paths, missing prerequisites) **only in the first response immediately after development lands**. Do not repeat it on subsequent follow-up turns of the same task unless the user explicitly asks again (for example, `隔离环境`, `隔离配置`, `隔离启动`, or the run command/path) or a newly landed change materially updates the isolated directory, configuration, runtime, or launch script.
- **Pre-landing runtime tasks**: For pre-landing preparation, local launch, Notebook init/repair, or verification where isolation was neither requested nor decided yet, ask once per task whether to enable isolated configuration and wait for an explicit answer. Do not treat silence as consent.
- **Choice persistence**: Reuse a confirmed or declined choice across continuation, testing, and delivery of the same task; never inherit another task's choice. If isolation is explicitly declined, use existing configuration and never create or silently switch to an isolated directory, while keeping preparation/startup separation and truthful verification.

## Prepare an Isolated Environment

When isolation is enabled:

- Use `.dev-isolate/<purpose-name>/` under the current project worktree root for all isolated launch scripts, configuration, application data, temporary files, logs, and newly created runtime environments. Derive `<purpose-name>` from the final slash-delimited component of the current Git branch, so `feat/user/onboarding-flow` uses `.dev-isolate/onboarding-flow/`. Keep one directory level. On a purpose-name collision across active branches, append a short stable hash derived from the full branch name. If HEAD is detached, ask which named branch to use first. Verify Git ignores the directory before writing anything there.
- Use absolute paths, resolve symlinks, and verify task-owned destinations stay inside this task directory. Never modify shared Python environments or contaminate existing dev or production data.
- Cover all application and child-process paths: `OPEN_SCIENCE_USER_DATA`, `OPEN_SCIENCE_CONFIG_ROOT`, `OPEN_SCIENCE_INSTALLATION_STATE_ROOT`, `TMPDIR`, `TMP`, and `TEMP`. Verify effective application `dataRoot` stays inside the task directory; env vars alone are insufficient.
- Respect config-root precedence (`OPEN_SCIENCE_E2E_STORAGE_ROOT` > `OPEN_SCIENCE_CONFIG_ROOT` > `OPEN_SCIENCE_STORAGE_ROOT` in non-packaged mode only). Pin `OPEN_SCIENCE_E2E_STORAGE_ROOT` (and `OPEN_SCIENCE_STORAGE_ROOT`, or unset conflicting values) to the task's `OPEN_SCIENCE_CONFIG_ROOT` so startup neither inherits another task's config nor scans legacy `$HOME` data folders.
- Sanitize inherited host state and confine auxiliary caches: `unset ELECTRON_RUN_AS_NODE` (prevents Electron from starting in Node-only mode inside Electron-based terminals/IDEs); `unset PYTHONHOME PYTHONPATH VIRTUAL_ENV CONDA_PREFIX`; export `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, and `PYTHONUSERBASE` inside the task directory (keep login `HOME` intact on macOS so native Keychain access continues to work).
- Confine micromamba/conda runtime state inside the task directory by exporting `MAMBA_ROOT_PREFIX`, `CONDA_PKGS_DIRS`, `CONDA_ENVS_PATH`, and `MAMBA_NO_RC=true`.
- Set `OPEN_SCIENCE_ALLOW_MULTI_INSTANCE=1` for parallel dev instances. Configure `OPEN_SCIENCE_WEB_PORT` and `OPEN_SCIENCE_BROWSER_IMPORT_DISCOVERY_PORT` when needed. Check ports during preparation or verification and update callers if the discovery port changes; a port conflict disabling a required function is not successful startup.
- Prepare every required startup resource before handoff (during preparation, never inside `start.sh`): create isolated subdirectories beforehand, create and verify any macOS short temp symlink alias required by Unix socket path-length limits, ensure required Node/package-manager binaries are resolvable on `PATH`, and confirm worktree startup prerequisites (`node_modules`, generated Prisma client, built workspace packages needed by `run dev`) are ready.

## Prepare Python and micromamba Separately

- Configure and verify Python and micromamba independently; neither substitutes for the other. Never modify a shared Python environment.
- **micromamba**: Check for an existing executable local binary first (isolated task dir, local/bundled app resources, or `PATH`). When isolation is enabled and no executable local `micromamba` is detected, **automatically install `micromamba` into the isolated directory during preparation** (for example, `.dev-isolate/<purpose-name>/runtime/bin/micromamba`)—preferring the repository's pinned installer (`node scripts/fetch-micromamba.mjs <subdir> <destPath>`) when available, otherwise installing the official platform release and marking it executable. Verify executability (`--version`), set `OPEN_SCIENCE_MICROMAMBA_BIN` to that verified absolute path for launch scripts and any app/init/repair/recovery/E2E runs involving Notebooks, and verify its environments, caches, and temp data stay inside the task directory via `MAMBA_ROOT_PREFIX`, `CONDA_PKGS_DIRS`, `CONDA_ENVS_PATH`, and `MAMBA_NO_RC=true`.
- **Python interpreter**: Prefer an existing executable local Python interpreter. When isolation is enabled and no usable local Python interpreter is detected, **automatically install an isolated Python environment inside `.dev-isolate/<purpose-name>/` during preparation** (for example, via the prepared `micromamba` into `.dev-isolate/<purpose-name>/runtime/python` using isolated `MAMBA_ROOT_PREFIX` and `CONDA_PKGS_DIRS`) and verify executability (`--version`). Register and enable the verified interpreter in the task's isolated app settings when isolation is enabled, or use the interpreter registered in existing app settings when declined.
- Separate app settings, launch variables, and test variables. `OPEN_SCIENCE_TEST_PYTHON` and `OPEN_SCIENCE_TEST_PY_ENV` are test-only and do not select the app's interpreter. Changing `PATH` does not rebind an existing Notebook's interpreter.
- Inspect actual supported interfaces before calling a variable a launch option. If no launch variable selects the interpreter, explain the limitation and use the interpreter registered in the selected app settings; never simulate support by writing settings inside the launch script.
- Keep auto-installation strictly in agent preparation—never add auto-install, download, or repair logic to `start.sh`. If isolated installation of `micromamba` or Python fails (for example, offline environment or unsupported architecture), report the exact missing prerequisite and blocker rather than falling back to shared config.

## Deliver a Simple Launch Script

- With isolation enabled, provide `.dev-isolate/<purpose-name>/start.sh` as the default client entrypoint invoking `run dev` with the project's package manager.
- Add another entrypoint only when the user explicitly requests another platform: create `start-<platform>.sh` (for example, `start-web.sh`) in the same branch directory, keep `start.sh` as the client entrypoint, and reuse the branch's prepared environment.
- Keep launch settings identical across all platform scripts in the same project worktree and branch (paths, env vars, interpreter, micromamba, ports, working directory); only the final startup command may differ. Update platform scripts together when settings change.
- Make each script directly executable with launch settings grouped at the top so the user runs it directly without supplying env vars or extra prep steps.
- Restrict the script to declaring paths/parameters, unsetting conflicting host vars, exporting env vars, changing working directory, and invoking the existing startup command. Keep it simple without wrapper or orchestration layers.
- Never let the script install, download, upgrade, or repair dependencies; create Python/micromamba environments; write, modify, or migrate app config; register interpreters; or run probes, self-checks, port checks, tests, or E2E. Perform preparation and verification separately as the agent (this restricts script-added logic, not normal behavior of the project's existing startup command).
- Never gate everyday startup on a self-check. Provide a separate self-check or E2E entrypoint when needed and explain its purpose. Reuse consistent paths and interpreter settings across dev, test, and E2E without making normal startup run tests or mutate config.
- For launch-script-only requests, stay scoped: do not redesign app config, change business code, or commit task-specific config, logs, or test data unless explicitly requested.

## Verify and Report Precisely

- During preparation or a separate self-check, verify actual storage paths (`dataRoot`, config, user data, installation state, temp/alias), host env sanitization (`ELECTRON_RUN_AS_NODE` unset, `MAMBA_*`/`CONDA_*` isolated), worktree `run dev` prerequisites, the registered and enabled Python interpreter, and `micromamba` path/executability (noting whether each was reused locally or auto-installed into `.dev-isolate/<purpose-name>/`). Variable assignments or file existence alone are insufficient. Never print credentials.
- For launch-script changes, verify shell syntax, actual command and env passed to startup, and absence of unintended config writes or dependency handling. When isolated, also verify exact purpose-based paths, client `run dev`, and identical settings across platform entrypoints with only the final command differing. A substitute startup command may safely capture args/env without launching the full app. Avoid dumping unrelated env vars or secrets.
- Keep four conclusions strictly separate: **script and argument validation passed**, **isolation self-check passed**, **application started successfully**, and **target functionality verified**. Earlier evidence never proves a later stage.
- When delivering a runnable environment, verify the task's functional path as well as startup (Notebook init/repair tasks must exercise that operation). Static or parameter-only checks cannot claim Notebooks or the full app work.
- At handoff, report concisely: direct command to run the script, isolated directory/config location, verified scope (including Python/micromamba source), unverified paths, and concrete missing prerequisites—never asking the user to repeat completed prep. For post-landing development handoffs, display this summary **only in the first response after landing** unless explicitly re-requested or materially changed.
