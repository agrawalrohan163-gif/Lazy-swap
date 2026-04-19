import { Queue } from "bullmq";
import { Redis as IORedis } from "ioredis";

const redisUrl = process.env.REDIS_URL;

if (!redisUrl) {
  throw new Error("Missing REDIS_URL for BullMQ connection");
}

export const redisConnection = new IORedis(redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
});

export const confirmationQueue = new Queue("confirmations", { connection: redisConnection });
export const refundQueue = new Queue("refunds", { connection: redisConnection });
