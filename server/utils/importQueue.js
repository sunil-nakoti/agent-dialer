// ============================================================
// 📚 LEARNING: What is an Async Job Queue & Why Do We Need It?
// ============================================================
//
// PROBLEM:
//   HTTP has a timeout. Browsers and servers both give up waiting
//   after about 30–120 seconds depending on configuration.
//
//   Importing 1,000,000 contacts with batch inserts takes ~20–60 seconds.
//   Even with our improvements, the browser may hit a timeout and show an error,
//   even though the server is still working fine in the background.
//
// SOLUTION — The Job Queue Pattern:
//   Instead of: Client waits → Server works → Client gets result  (risky timeout)
//
//   We do:
//     1. Client sends file    → Server says "OK, job started, here's your jobId: abc123"
//                               (responds in <1 second — no timeout risk)
//     2. Server keeps working in the background (continues batch inserts)
//     3. Client polls every 2 seconds: "Hey, how's job abc123 doing?"
//     4. Server returns: { status: 'processing', progress: 45, total: 100 }
//     5. When done: { status: 'completed', imported: 95000, failed: 5 }
//
// This is the same pattern used by:
//   - YouTube (video processing jobs)
//   - Stripe (webhook delivery jobs)
//   - AWS (long-running Lambda jobs)
//   - Any system where work takes longer than a single HTTP request
//
// ============================================================
// 📚 LEARNING: In-Memory vs Persistent Queue
// ============================================================
//
// We use a simple in-memory Map() here (jobs stored in RAM).
//
// PROS of in-memory:
//   - Zero extra dependencies (no Redis, no database needed)
//   - Instant reads/writes
//   - Simple to understand and debug
//
// CONS of in-memory:
//   - If the server RESTARTS during an import, the job data is lost
//   - Won't work if you have multiple server instances (load balancing)
//
// For production at scale, you'd use:
//   - Bull (npm package) + Redis  ← most popular Node.js solution
//   - BullMQ (newer version of Bull)
//   - AWS SQS, Google Cloud Tasks, etc.
//
// For your use case (single server, moderate scale), in-memory is perfect.
// ============================================================

// The jobs Map is like a dictionary: { "abc123": { status, progress, ... } }
// Map is used instead of a plain object {} because:
//   - Map.delete() doesn't leave memory holes like delete obj[key]
//   - Map.size gives you count without Object.keys()
//   - Map is slightly faster for frequent get/set operations
const jobs = new Map();

// ─────────────────────────────────────────────────────────────
// createJob — Called when a new import starts
// Returns a unique job ID that the client receives immediately
// ─────────────────────────────────────────────────────────────
function createJob() {
    // Generate a unique ID for this import job.
    // We combine a timestamp (guarantees rough ordering) with a random number
    // (guarantees uniqueness even if two imports start in the same millisecond).
    // Example output: "job_1709461234567_0.8273"
    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2)}`;

    // Create the initial job record
    const job = {
        id: jobId,
        status: 'pending',      // pending → processing → completed / failed
        progress: 0,              // how many rows processed so far
        total: 0,              // total rows in the CSV (set when streaming starts)
        imported: 0,              // successfully inserted into MongoDB
        failed: 0,              // rows that failed validation
        failedRecords: [],          // details of failed rows (for error reporting)
        startedAt: new Date(),     // useful for monitoring how long imports take
        completedAt: null,
        error: null,           // stores error message if the whole job crashes
    };

    // Store in our in-memory Map
    jobs.set(jobId, job);

    console.log(`[ImportQueue] Job created: ${jobId}`);
    return jobId;
}

// ─────────────────────────────────────────────────────────────
// updateJob — Called during processing to update progress
// The frontend polls this data every 2 seconds to show a progress bar
// ─────────────────────────────────────────────────────────────
function updateJob(jobId, updates) {
    const job = jobs.get(jobId);
    if (!job) {
        console.warn(`[ImportQueue] Tried to update unknown job: ${jobId}`);
        return;
    }
    // Object.assign merges "updates" into the existing job object
    // Example: updateJob('abc', { progress: 5000, imported: 4995 })
    //   → job.progress becomes 5000, job.imported becomes 4995, other fields unchanged
    Object.assign(job, updates);
    jobs.set(jobId, job);
}

// ─────────────────────────────────────────────────────────────
// getJob — Called by the status polling endpoint
// Returns the current snapshot of the job for the client
// ─────────────────────────────────────────────────────────────
function getJob(jobId) {
    return jobs.get(jobId) || null;  // returns null if not found (invalid jobId)
}

// ─────────────────────────────────────────────────────────────
// completeJob — Called when all rows are processed
// ─────────────────────────────────────────────────────────────
function completeJob(jobId, result) {
    updateJob(jobId, {
        status: 'completed',
        completedAt: new Date(),
        imported: result.imported,
        failed: result.failed,
        failedRecords: result.failedRecords || [],
        progress: result.total,  // mark 100%
        total: result.total,
    });
    console.log(`[ImportQueue] Job completed: ${jobId} | Imported: ${result.imported} | Failed: ${result.failed}`);

    // Auto-cleanup: remove the job from memory after 10 minutes
    // so our Map doesn't grow forever with old completed jobs
    setTimeout(() => {
        jobs.delete(jobId);
        console.log(`[ImportQueue] Job cleaned up: ${jobId}`);
    }, 10 * 60 * 1000); // 10 minutes in milliseconds
}

// ─────────────────────────────────────────────────────────────
// failJob — Called if the import crashes entirely
// ─────────────────────────────────────────────────────────────
function failJob(jobId, errorMessage) {
    updateJob(jobId, {
        status: 'failed',
        completedAt: new Date(),
        error: errorMessage,
    });
    console.error(`[ImportQueue] Job failed: ${jobId} | Error: ${errorMessage}`);
}

// Export all functions so the controller can use them
module.exports = { createJob, updateJob, getJob, completeJob, failJob };
