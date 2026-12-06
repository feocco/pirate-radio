import { pathToFileURL } from "node:url";

export const REQUIRED_CI_JOBS = ["test", "qa", "image"];

const GITHUB_API_TIMEOUT_MS = 15_000;

export function decidePublish(input) {
  if (input.eventName === "workflow_run") {
    if (input.triggerEvent !== "push" || input.headBranch !== "main") {
      return { ok: false, reason: "image publish follows a push to main" };
    }
  } else if (input.eventName !== "workflow_dispatch") {
    return { ok: false, reason: "image publish is not triggered by this event" };
  }
  if (input.conclusion !== "success") {
    return { ok: false, reason: `CI conclusion is ${input.conclusion ?? "missing"}` };
  }
  for (const name of REQUIRED_CI_JOBS) {
    const found = input.jobs.filter((job) => job.name === name);
    if (found.length === 0) return { ok: false, reason: `CI job ${name} did not run` };
    if (found.some((job) => job.conclusion !== "success")) {
      return { ok: false, reason: `CI job ${name} did not succeed` };
    }
  }
  return { ok: true };
}

async function github(token, path) {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "pirate-radio-publish-gate",
    },
    signal: AbortSignal.timeout(GITHUB_API_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`GitHub ${path} returned ${response.status}`);
  }
  return response.json();
}

export async function loadPublishInput({ token, repository, eventName, headSha, headBranch, triggerEvent, runId }) {
  if (!token) throw new Error("GITHUB_TOKEN is required to read CI");
  if (!repository) throw new Error("GITHUB_REPOSITORY is required");
  if (!headSha) throw new Error("HEAD_SHA is required");

  const run = runId
    ? await github(token, `/repos/${repository}/actions/runs/${runId}`)
    : await latestRun(token, repository, headSha);
  if (run.head_sha !== headSha) {
    throw new Error(`CI run ${run.id} is for ${run.head_sha}, not ${headSha}`);
  }
  if (run.status !== "completed") {
    throw new Error(`CI run ${run.id} is ${run.status}`);
  }
  const listed = await github(token, `/repos/${repository}/actions/runs/${run.id}/jobs?per_page=100`);
  const jobs = Array.isArray(listed.jobs) ? listed.jobs : [];
  if (typeof listed.total_count === "number" && listed.total_count > jobs.length) {
    throw new Error("CI job list was truncated");
  }
  return {
    eventName,
    triggerEvent: triggerEvent || run.event,
    headBranch: headBranch || run.head_branch,
    conclusion: run.conclusion,
    jobs: jobs.map((job) => ({ name: job.name, conclusion: job.conclusion })),
  };
}

async function latestRun(token, repository, headSha) {
  const listed = await github(
    token,
    `/repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${encodeURIComponent(headSha)}&per_page=5`,
  );
  const runs = Array.isArray(listed.workflow_runs) ? listed.workflow_runs : [];
  const run = runs[0];
  if (!run) throw new Error(`no CI run for ${headSha}`);
  return run;
}

async function main() {
  const input = await loadPublishInput({
    token: process.env.GITHUB_TOKEN || process.env.GH_TOKEN,
    repository: process.env.GITHUB_REPOSITORY,
    eventName: process.env.GITHUB_EVENT_NAME,
    headSha: process.env.HEAD_SHA,
    headBranch: process.env.HEAD_BRANCH,
    triggerEvent: process.env.TRIGGER_EVENT,
    runId: process.env.CI_RUN_ID,
  });
  const decision = decidePublish(input);
  if (!decision.ok) {
    console.error(decision.reason);
    process.exit(1);
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
