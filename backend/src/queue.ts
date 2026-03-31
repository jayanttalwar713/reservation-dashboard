/**
 * Serial async queue with:
 * - Concurrency of 1 (safe for rate-limited APIs)
 * - Global rate-limit awareness (pauses until window clears)
 * - Exponential backoff with jitter on failure
 * - Job deduplication by ID
 */

import { getRateLimitedUntil } from "./guestApi";

type Job = {
  id: string;
  fn: () => Promise<void>;
  retries: number;
};

const MAX_RETRIES = 8;
const BASE_BACKOFF_MS = 1000;

const queue: Job[] = [];
const inFlight = new Set<string>();
let processing = false;


// Priority enqueue — puts job at the FRONT instead of the back
export function enqueuePriority(id: string, fn: () => Promise<void>): void {
  if (inFlight.has(id) || queue.some((j) => j.id === id)) {
    console.log(`[Queue] Skipping duplicate priority job: ${id}`);
    return;
  }

  // Find where backfill jobs start and insert before them
  const firstBackfillIndex = queue.findIndex((j) => j.id.startsWith("guest:"));

  if (firstBackfillIndex === -1) {
    // No backfill jobs, just push normally
    queue.push({ id, fn, retries: 0 });
  } else {
    // Insert before backfill jobs
    queue.splice(firstBackfillIndex, 0, { id, fn, retries: 0 });
  }

  console.log(`[Queue] Priority enqueued job: ${id} (queue length: ${queue.length})`);

  if (!processing) {
    void processQueue();
  }
}


export function enqueue(id: string, fn: () => Promise<void>): void {
  // Deduplicate: skip if already queued or currently running
  if (inFlight.has(id) || queue.some((j) => j.id === id)) {
    console.log(`[Queue] Skipping duplicate job: ${id}`);
    return;
  }

  queue.push({ id, fn, retries: 0 });
  console.log(`[Queue] Enqueued job: ${id} (queue length: ${queue.length})`);

  if (!processing) {
    void processQueue();
  }
}


async function processQueue(): Promise<void> {
  processing = true;

  while (queue.length > 0) {
    const until = getRateLimitedUntil();
    if (until !== null) {
      // Wait EXACTLY until the window expires — no extra buffer
      // The token bucket handles smoothing, we don't need padding here
      const wait = Math.max(0, until - Date.now());
      console.log(`[Queue] Rate limited — sleeping exactly ${Math.round(wait / 1000)}s`);
      await sleep(wait);
      continue;
    }

    const job = queue.shift()!;
    inFlight.add(job.id);

    try {
      await job.fn();
      // In the catch block inside processQueue:
    } catch (err) {
      const errMsg = String(err);
      const isNetworkError = errMsg.includes("ECONNREFUSED") ||
        errMsg.includes("ENOTFOUND") ||
        errMsg.includes("fetch failed");
      const isRateLimit = errMsg.includes("Rate limited");

      // Network errors get more retries than logic errors
      const maxRetries = isNetworkError ? 15 : MAX_RETRIES;

      if (job.retries < maxRetries) {
        const delay = isRateLimit
          ? Math.max(0, (getRateLimitedUntil() ?? Date.now()) - Date.now())
          : isNetworkError
            ? Math.min(30_000, BASE_BACKOFF_MS * Math.pow(2, job.retries)) // cap at 30s
            : BASE_BACKOFF_MS * Math.pow(2, job.retries) + Math.random() * 500;

        console.log(
          `[Queue] Job ${job.id} failed (${isRateLimit ? "rate limit" : isNetworkError ? "network" : "error"}) — retry ${job.retries + 1} in ${Math.round(delay)}ms`
        );
        job.retries++;
        await sleep(delay);
        queue.unshift(job);
        inFlight.delete(job.id);
        continue;
      } else {
        console.error(`[Queue] Job ${job.id} permanently dropped after ${job.retries} retries`);
      }
    }
    // } catch (err) {
    //   if (job.retries < MAX_RETRIES) {
    //     // Only use exponential backoff for real failures
    //     // NOT for rate limits — those are handled by the rate limit window
    //     const isRateLimit = String(err).includes("Rate limited");
    //     const delay = isRateLimit
    //       ? Math.max(0, (getRateLimitedUntil() ?? Date.now()) - Date.now())
    //       : BASE_BACKOFF_MS * Math.pow(2, job.retries) + Math.random() * 500;

    //     console.log(
    //       `[Queue] Job ${job.id} failed (${isRateLimit ? "rate limit" : "error"}) — retrying in ${Math.round(delay)}ms`
    //     );
    //     job.retries++;
    //     await sleep(delay);
    //     queue.unshift(job);
    //     inFlight.delete(job.id);
    //     continue;
    //   } else {
    //     console.error(`[Queue] Job ${job.id} dropped after ${MAX_RETRIES} retries`);
    //   }
    // }

    inFlight.delete(job.id);
    await sleep(25); // minimal gap between requests
  }

  processing = false;
}

// async function processQueue(): Promise<void> {
//   processing = true;

//   while (queue.length > 0) {
//     const until = getRateLimitedUntil();
//     if (until !== null) {
//       const wait = Math.max(0, until - Date.now()) + 200;
//       // Only log once, then actually sleep the full duration
//       console.log(`[Queue] Rate limited — sleeping ${Math.round(wait / 1000)}s`);
//       await sleep(wait);
//       // After sleeping the full window, clear and continue
//       continue;
//     }

//     const job = queue.shift()!;
//     inFlight.add(job.id);

//     try {
//       await job.fn();
//     } catch (err) {
//       if (job.retries < MAX_RETRIES) {
//         const delay =
//           BASE_BACKOFF_MS * Math.pow(2, job.retries) + Math.random() * 500;
//         console.log(
//           `[Queue] Job ${job.id} failed — retrying in ${Math.round(delay)}ms (attempt ${job.retries + 1}/${MAX_RETRIES})`
//         );
//         job.retries++;
//         await sleep(delay);
//         queue.unshift(job);
//         inFlight.delete(job.id);
//         continue;
//       } else {
//         console.error(`[Queue] Job ${job.id} dropped after ${MAX_RETRIES} retries`);
//       }
//     }

//     inFlight.delete(job.id);
//     await sleep(25);
//   }

//   processing = false;
// }

// async function processQueue(): Promise<void> {
//   processing = true;

//   while (queue.length > 0) {
//     // If we're globally rate limited, wait for the window to clear
//     const until = getRateLimitedUntil();
//     if (until !== null) {
//       const wait = Math.max(0, until - Date.now()) + 200;
//       console.log(`[Queue] Rate limited globally — pausing ${wait}ms`);
//       await sleep(wait);
//       continue;
//     }

//     const job = queue.shift()!;
//     inFlight.add(job.id);

//     try {
//       await job.fn();
//     } catch (err) {
//       if (job.retries < MAX_RETRIES) {
//         const delay =
//           BASE_BACKOFF_MS * Math.pow(2, job.retries) + Math.random() * 500;
//         console.log(
//           `[Queue] Job ${job.id} failed — retrying in ${Math.round(delay)}ms (attempt ${job.retries + 1
//           }/${MAX_RETRIES})`
//         );
//         job.retries++;
//         await sleep(delay);
//         queue.unshift(job); // put back at front of queue
//         inFlight.delete(job.id);
//         continue;
//       } else {
//         console.error(
//           `[Queue] Job ${job.id} failed after ${MAX_RETRIES} retries — dropping`
//         );
//       }
//     }

//     inFlight.delete(job.id);

//     // Small polite gap between API calls
//     await sleep(25);
//   }

//   processing = false;
// }

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}