import { runEvalSuite } from '../src/engine/evalRunner';

const verbose = process.argv.includes('--verbose');
const report = runEvalSuite();

if (verbose) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const summary = {
    total: report.total,
    passed: report.passed,
    failed: report.failed,
    sha256: report.sha256,
  };
  console.log(JSON.stringify(summary, null, 2));
}

if (report.failed > 0) {
  process.exit(1);
}
