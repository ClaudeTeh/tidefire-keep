import { readFileSync } from 'node:fs';

const report = JSON.parse(readFileSync('e2e/artifacts/lighthouse-report.json', 'utf8'));

for (const [catId, cat] of Object.entries(report.categories)) {
  console.log(`\n========================================`);
  console.log(`CATEGORY: ${cat.title} (${(cat.score * 10).toFixed(2)}/10)`);
  console.log(`========================================`);
  
  for (const ref of cat.auditRefs) {
    const audit = report.audits[ref.id];
    if (audit.score !== null && audit.score < 0.9) {
      console.log(`\n[FAIL] ${ref.id} (Score: ${audit.score})`);
      console.log(`  Title: ${audit.title}`);
      console.log(`  Description: ${audit.description}`);
      if (audit.explanation) console.log(`  Explanation: ${audit.explanation}`);
      if (audit.displayValue) console.log(`  Value: ${audit.displayValue}`);
      
      if (audit.details && audit.details.items && audit.details.items.length) {
        console.log(`  Failing items (up to 5):`);
        audit.details.items.slice(0, 5).forEach((item, idx) => {
          let desc = '';
          if (item.node) desc = `Node: ${item.node.nodeLabel || item.node.selector}`;
          else if (item.url) desc = `URL: ${item.url}`;
          else desc = JSON.stringify(item);
          console.log(`    ${idx + 1}. ${desc}`);
        });
      }
    }
  }
}
