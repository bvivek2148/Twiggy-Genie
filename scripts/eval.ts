import 'dotenv/config';
import { runEvalSuite } from '../server/evals.js';

async function main() {
  const args = process.argv.slice(2);
  const runAll = args.includes('--all');
  const limitArg = args.find((a) => a.startsWith('--limit='));
  const limit = runAll ? 40 : limitArg ? Number(limitArg.split('=')[1]) : 25;

  console.log(`\nRunning Twiggy Genie evaluation suite on ${limit} sample intents...\n`);
  const summary = await runEvalSuite({
    limit,
    concurrency: 2,
    onProgress: (done, total, latest) => {
      const tag = latest.passed ? 'PASS' : 'FAIL';
      console.log(
        `[${String(done).padStart(2)}/${total}] ${tag} #${latest.id} (${latest.tool_calls} tools, ${(latest.latency_ms / 1000).toFixed(2)}s) — ${latest.text}`
      );
      if (!latest.passed) {
        console.log(`       Violations: ${latest.constraint_violations.join(', ') || 'check failed'}`);
        for (const c of latest.checks.filter((x) => !x.passed)) {
          console.log(`       - ${c.name}: ${c.detail}`);
        }
      }
    },
  });

  console.log('\n================ EVAL SUMMARY ================');
  console.log(`Run ID:                ${summary.id}`);
  console.log(`Model:                 ${summary.model}`);
  console.log(`Intents Evaluated:     ${summary.total_intents}`);
  console.log(`Task Success Rate:     ${summary.task_success_rate}% (${summary.passed_count}/${summary.total_intents})`);
  console.log(`Constraint Violations: ${summary.constraint_violation_count} (${summary.constraint_violation_rate}%)`);
  console.log(`Avg Tool Calls:        ${summary.avg_tool_calls}`);
  console.log(`Avg Latency:           ${(summary.avg_latency_ms / 1000).toFixed(2)}s (p95 ${(summary.p95_latency_ms / 1000).toFixed(2)}s)`);
  console.log(`Est. Total Cost:       $${summary.total_est_cost_usd.toFixed(5)}`);
  console.log('==============================================\n');
}

main().catch((err) => {
  console.error('Eval runner failed:', err);
  process.exit(1);
});
