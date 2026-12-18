import WebSocket from 'ws';
import type { EventSource, TwinEvent } from './events';

type Sink = (event: TwinEvent) => void;

/**
 * Fire-and-forget telemetry publisher. Events are buffered until the hub is reachable,
 * so the gate never blocks on the twin being up.
 */
export class Telemetry {
  private socket?: WebSocket;
  private queue: string[] = [];
  private closed = false;
  private sinks: Sink[] = [];

  constructor(private readonly src: EventSource, private readonly url?: string, private readonly echo = process.env.TELEMETRY_ECHO === '1') {
    if (url) this.connect();
  }

  addSink(sink: Sink): void {
    this.sinks.push(sink);
  }

  emit(type: string, data: Record<string, unknown> = {}): TwinEvent {
    const event: TwinEvent = { ts: Date.now(), src: this.src, type, ...data };
    for (const sink of this.sinks) sink(event);
    if (this.echo) process.stdout.write(`[${this.src}] ${type} ${JSON.stringify(data)}\n`);
    const line = JSON.stringify(event);
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(line);
    else if (this.url) this.queue.push(line);
    return event;
  }

  async flush(timeoutMs = 1500): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.url && (this.queue.length || (this.socket && this.socket.bufferedAmount > 0)) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  close(): void {
    this.closed = true;
    this.socket?.close();
  }

  private connect(): void {
    if (this.closed || !this.url) return;
    const socket = new WebSocket(this.url);
    socket.on('open', () => {
      this.socket = socket;
      for (const line of this.queue.splice(0)) socket.send(line);
    });
    socket.on('error', () => undefined);
    socket.on('close', () => {
      this.socket = undefined;
      if (!this.closed) setTimeout(() => this.connect(), 500);
    });
  }
}
