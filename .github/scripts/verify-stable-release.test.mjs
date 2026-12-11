import { strict as assert } from "node:assert";
import { test } from "node:test";
import { verifyStableRelease } from "./verify-stable-release.mjs";

const spec = { repository: "example/fork", branch: "main", sha: "a".repeat(40) };
const repo = `/repos/${spec.repository}`;
const success = { status: "completed", conclusion: "success" };
const ciJobs = ["verify (macos-26)", "verify (ubuntu-latest)", "verify (windows-latest)", "actionlint"];
const run = (id, changes) => ({
  id, run_number: id, run_attempt: 1, head_sha: spec.sha, head_branch: spec.branch, event: "push",
  head_repository: { full_name: spec.repository }, ...success, ...changes,
});
const job = name => ({ name, ...success });

function fixture(options = {}) {
  let headReads = 0;
  const ciRuns = options.ciRuns ?? [run(1)];
  const dockerRuns = options.dockerRuns ?? [run(2)];
  return async (path, search) => {
    if (path === repo) return { fork: true, default_branch: options.defaultBranch ?? spec.branch };
    if (path === `${repo}/branches/main`) {
      return { commit: { sha: options.stale || (options.advance && ++headReads > 1) ? "b".repeat(40) : spec.sha } };
    }
    if (path.endsWith("/runs")) {
      assert.deepEqual(search, { head_sha: spec.sha, branch: spec.branch, event: "push", per_page: "100" });
      const list = path.includes("docker-bridge-ci.yml") ? dockerRuns : ciRuns;
      return { workflow_runs: list, total_count: options.runCount ?? list.length };
    }
    if (path.endsWith("/jobs")) {
      assert.deepEqual(search, { per_page: "100" });
      const [, runId, attempt] = /\/runs\/(\d+)\/attempts\/(\d+)\/jobs$/.exec(path);
      const selectedJobs = Number(runId) === 2 ? [job("verify")] : (options.ciJobs ?? ciJobs.map(job));
      const jobs = selectedJobs.map(item => ({ head_sha: spec.sha, run_id: Number(runId), run_attempt: Number(attempt), ...item }));
      return { jobs, total_count: jobs.length };
    }
    const id = Number(path.split("/").at(-1));
    assert.ok(id, `unexpected API path: ${path}`);
    return options.rerun ? run(id, { run_attempt: 2 }) : run(id);
  };
}

test("requires both named push workflows and all required jobs on the exact SHA", async () => {
  assert.deepEqual(await verifyStableRelease(fixture(), spec), [
    "ci.yml #1 (attempt 1)", "docker-bridge-ci.yml #2 (attempt 1)",
  ]);
});

for (const [name, options, message] of [
  ["no Docker push workflow", { dockerRuns: [] }, /no verifiable push run/],
  ["successful PR instead of push", { ciRuns: [run(1, { event: "pull_request" })] }, /no verifiable push run/],
  ["successful manual run instead of push", { ciRuns: [run(1, { event: "workflow_dispatch" })] }, /no verifiable push run/],
  ["success from another commit", { ciRuns: [run(1, { head_sha: "b".repeat(40) })] }, /no verifiable push run/],
  ["success from another branch", { ciRuns: [run(1, { head_branch: "review" })] }, /no verifiable push run/],
  ["newest run pending despite an earlier success", { ciRuns: [run(3, { status: "queued", conclusion: null }), run(1)] }, /push run has not passed/],
  ["newest run failed despite an earlier success", { dockerRuns: [run(2), run(4, { conclusion: "failure" })] }, /push run has not passed/],
  ["successful run skipped a required job", { ciJobs: ciJobs.map(name => name === "actionlint" ? { ...job(name), conclusion: "skipped" } : job(name)) }, /required job "actionlint" did not pass/],
  ["successful job from another commit", { ciJobs: ciJobs.map(name => name === "actionlint" ? { ...job(name), head_sha: "b".repeat(40) } : job(name)) }, /required job "actionlint" did not pass/],
  ["successful job from another run", { ciJobs: ciJobs.map(name => name === "actionlint" ? { ...job(name), run_id: 99 } : job(name)) }, /required job "actionlint" did not pass/],
  ["successful job from an older attempt", { ciJobs: ciJobs.map(name => name === "actionlint" ? { ...job(name), run_attempt: 0 } : job(name)) }, /required job "actionlint" did not pass/],
  ["incomplete jobs on a rerun", { ciJobs: [job("actionlint")] }, /rerun all jobs/],
  ["default branch changed", { defaultBranch: "new-main" }, /current default branch/],
  ["head already moved", { stale: true }, /no longer the head/],
  ["head advances while looking up checks", { advance: true }, /no longer the head/],
  ["run restarts during verification", { rerun: true }, /run changed during verification/],
  ["truncated API result", { runCount: 120 }, /incomplete workflow-run data/],
]) {
  test(`rejects ${name}`, async () => {
    await assert.rejects(verifyStableRelease(fixture(options), spec), message);
  });
}

test("does not treat an unavailable API as success", async () => {
  await assert.rejects(verifyStableRelease(async () => { throw new Error("API unavailable"); }, spec), /API unavailable/);
});
