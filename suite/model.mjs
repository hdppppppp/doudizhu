import { DealerError } from '../dealer/dist/types.js';

// Keep a cancelled HTTP request from starting another inference while Python is still busy.
export class ModelClient {
  constructor({ baseUrl = 'http://127.0.0.1:8001', token, queueCapacity = 4, timeoutMs = 5000 } = {}) {
    this.baseUrl = baseUrl;
    this.token = token;
    this.capacity = queueCapacity;
    this.timeoutMs = timeoutMs;
    this.active = false;
    this.queue = [];
    this.stopped = false;
  }
  async health() {
    const response = await fetch(this.baseUrl + '/healthz', { signal: AbortSignal.timeout(1500) });
    if (!response.ok) throw new DealerError('MODEL_UNAVAILABLE', 503);
    const body = await response.json();
    return { status: body.status, model: body.model, modelSha256: body.model_sha256, device: body.device,
      threads: body.threads, busy: body.busy, queued: this.queue.length };
  }
  decide(body) {
    if (this.stopped) return Promise.reject(new DealerError('MODEL_STOPPED', 503));
    if (this.active && this.queue.length >= this.capacity) return Promise.reject(new DealerError('MODEL_QUEUE_FULL', 503));
    return new Promise((resolve, reject) => {
      const task = { body, resolve, reject, deadline: Date.now() + this.timeoutMs };
      if (!this.active) { this.active = true; void this.run(task); }
      else {
        task.timer = setTimeout(() => {
          const index = this.queue.indexOf(task);
          if (index >= 0) this.queue.splice(index, 1);
          reject(new DealerError('MODEL_QUEUE_TIMEOUT', 504));
        }, this.timeoutMs);
        this.queue.push(task);
      }
    });
  }
  async run(task) {
    clearTimeout(task.timer);
    try {
      const remaining = task.deadline - Date.now();
      if (remaining <= 0) throw new DealerError('MODEL_QUEUE_TIMEOUT', 504);
      const response = await fetch(this.baseUrl + '/v1/decide', {
        method: 'POST', headers: { Authorization: 'Bearer ' + this.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(task.body), signal: AbortSignal.timeout(remaining),
      });
      // Don't relay arbitrary exception bodies, which may contain private observations.
      if (!response.ok) throw new DealerError('MODEL_' + response.status,
        [409, 413, 422, 503, 504].includes(response.status) ? response.status : 503);
      task.resolve(await response.json());
    } catch (error) {
      task.reject(error instanceof DealerError ? error : new DealerError('MODEL_UNAVAILABLE', 503));
    } finally {
      const next = this.queue.shift();
      if (next) void this.run(next);
      else this.active = false;
    }
  }
  close() {
    this.stopped = true;
    for (const task of this.queue.splice(0)) {
      clearTimeout(task.timer); task.reject(new DealerError('MODEL_STOPPED', 503));
    }
  }
}
