import { startConfirmationWorker } from "./confirmationWorker.js";
import { startRefundWorker } from "./refundWorker.js";
import { startTtlExpiryWorker } from "./ttlExpiryWorker.js";

const confirmationWorker = startConfirmationWorker();
const refundWorker = startRefundWorker();
startTtlExpiryWorker();

console.log("All workers started");

process.on("SIGTERM", async () => {
  await confirmationWorker.close();
  await refundWorker.close();
  process.exit(0);
});
