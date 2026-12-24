import { PROTOCOL } from './sim/protocol.js';

const URL_ = import.meta.env.VITE_SERVER_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
const WAKE_PATH = '/api/wake';       // exists only on AWS, where the server sleeps when unused
const WAKE_FOR = 150_000;            // ms to keep trying while the server starts
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'; // CloudFront signs requests to Lambda and needs the hash of the (empty) body

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

function dial() {
  return new Promise((ok, no) => {
    const ws = new WebSocket(URL_);
    ws.binaryType = 'arraybuffer';
    const timer = setTimeout(() => { ws.close(); no(new Error('timeout')); }, 6000);
    ws.onopen = () => { clearTimeout(timer); ok(ws); };
    ws.onerror = () => { clearTimeout(timer); no(new Error('refused')); };
  });
}

/** Asks for the server to be started. True when something is there to start it. */
async function wake() {
  try {
    const res = await fetch(WAKE_PATH, { method: 'POST', headers: { 'x-amz-content-sha256': EMPTY_SHA256 } });
    return res.ok && !!(await res.json()).state;
  } catch { return false; }
}

/** The connection to the server. `handlers` maps message names to functions. */
export class Net {
  constructor(handlers) { this.handlers = handlers; }

  get open() { return this.ws?.readyState === WebSocket.OPEN; }

  /** Connects, starting the server first if it is asleep. */
  async connect(onStatus) {
    const since = performance.now();
    this.abandoned = false;
    for (let tries = 0; !this.abandoned; tries++) {
      try {
        const ws = await dial();
        if (this.abandoned) { ws.close(); return false; }
        this.#attach(ws);
        return true;
      } catch (err) {
        if (this.abandoned) return false;
        // Asking again now and then covers a server that was just shutting down the first time.
        if (tries % 5 === 0 && !(await wake()) && tries === 0) throw err;
        if (performance.now() - since > WAKE_FOR) throw err;
        onStatus?.(Math.round((performance.now() - since) / 1000));
        await wait(2500);
      }
    }
    return false;
  }

  #attach(ws) {
    this.ws = ws;
    ws.onmessage = ({ data }) => {
      if (this.ws !== ws) return;
      if (typeof data !== 'string') { this.handlers.snapshot?.(data); return; }
      const m = JSON.parse(data);
      this.handlers[m.t]?.(m);
    };
    ws.onclose = () => { if (this.ws === ws) { this.ws = null; this.handlers.closed?.(); } };
  }

  hello(name) { this.send({ t: 'hello', v: PROTOCOL, name }); }
  send(m) { if (this.open) this.ws.send(m instanceof ArrayBuffer ? m : JSON.stringify(m)); }

  close() {
    this.abandoned = true;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
