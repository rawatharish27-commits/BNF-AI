Use the Markdown plan for implementation order. backlog.csv is the editable work queue. inventory.csv is a file manifest, not a claim that each file passed semantic review. observations.txt is the original probe output. tests.txt contains the test-run summary.

Reproduce only in a disposable clean copy of the original project with no credentials or real database. Use Node 24.24.0. Place audit.mjs at the project root. Keep the data directory. No live services are required. This probe uses the built JavaScript and imports the store, which initializes local state. Do not run it in your working installation.

npm install --ignore-scripts --no-audit --no-fund
npm run lint
npm run build
node audit.mjs
node --import tsx --test --test-concurrency=2 tests/*.test.ts firestore.rules.test.ts

The last command uses shell glob expansion in bash. After repairing the lockfile use npm ci in a new working copy. The original install workaround may resolve different versions over time. The probe only prints observations. Convert the examples to assertions before changing source. The dates in the resampling rows are UTC. The final offline columns mean attempted requests, poll timestamp present, core error and retained candle data.
