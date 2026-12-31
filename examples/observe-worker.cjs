// Loaded only by the demo and tests, in an isolated working directory.
const fs = require("node:fs");
const path = require("node:path");

if (path.basename(process.argv[1]) === "check.cjs") {
  process.on("exit", (code) => {
    fs.writeFileSync("worker-exit.tmp", String(code));
    fs.renameSync("worker-exit.tmp", "worker-exit");
  });
}
