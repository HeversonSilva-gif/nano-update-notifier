import updateNotifier from "../../dist/index.js";

const notifier = updateNotifier(JSON.parse(process.argv[2]));
console.log(JSON.stringify(notifier.update ?? null));
