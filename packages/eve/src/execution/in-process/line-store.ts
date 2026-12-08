import type { SessionLineStore } from "#execution/session-line-store.js";
import { isStoredLine } from "#protocol/session-events/envelope.js";

const lineDecoder = new TextDecoder();

function endsSession(chunk: Uint8Array): boolean {
  const text = lineDecoder.decode(chunk);
  if (!text.includes('"session.ended"')) return false;
  try {
    const parsed: unknown = JSON.parse(text);
    return (
      isStoredLine(parsed) &&
      "facts" in parsed &&
      parsed.facts.some(
        (fact) =>
          fact !== null &&
          typeof fact === "object" &&
          (fact as { readonly type?: unknown }).type === "session.ended",
      )
    );
  } catch {
    return false;
  }
}

interface MemoryStream {
  readonly chunks: Uint8Array[];
  closed: boolean;
  ended: boolean;
  expired: boolean;
  readonly waiters: Set<() => void>;
}

export interface MemoryLineStore extends SessionLineStore {
  open(sessionId: string): WritableStream<Uint8Array>;
  append(sessionId: string, chunk: Uint8Array): boolean;
  expire(sessionId: string): void;
  sessions(): readonly string[];
}

export function createMemoryLineStore(): MemoryLineStore {
  const streams = new Map<string, MemoryStream>();
  const streamOf = (sessionId: string): MemoryStream => {
    const stream = streams.get(sessionId);
    if (stream === undefined) {
      throw Object.assign(new Error(`Session "${sessionId}" has no stream here.`), {
        name: "WorkflowRunNotFoundError",
      });
    }
    if (stream.expired) {
      throw Object.assign(new Error(`Session "${sessionId}" has expired.`), {
        name: "StreamExpiredError",
      });
    }
    return stream;
  };
  const wake = (stream: MemoryStream): void => {
    for (const resolve of stream.waiters) resolve();
    stream.waiters.clear();
  };

  return {
    sessions: () => [...streams.keys()],
    expire(sessionId) {
      const stream = streams.get(sessionId);
      if (stream === undefined) return;
      stream.chunks.length = 0;
      stream.closed = true;
      stream.ended = true;
      stream.expired = true;
      wake(stream);
    },
    async assertReadable(sessionId) {
      streamOf(sessionId);
    },
    async tail(sessionId) {
      return streamOf(sessionId).chunks.length - 1;
    },
    append(sessionId, chunk) {
      const stream = streams.get(sessionId);
      if (stream === undefined || stream.closed || stream.ended || stream.expired) return false;
      stream.chunks.push(chunk.slice());
      wake(stream);
      return true;
    },
    open(sessionId) {
      if (streams.has(sessionId)) throw new Error(`Session "${sessionId}" already has a stream.`);
      const stream: MemoryStream = {
        chunks: [],
        closed: false,
        ended: false,
        expired: false,
        waiters: new Set(),
      };
      streams.set(sessionId, stream);
      return new WritableStream<Uint8Array>({
        write(chunk) {
          if (!stream.ended && endsSession(chunk)) stream.ended = true;
          stream.chunks.push(chunk.slice());
          wake(stream);
        },
        close() {
          stream.closed = true;
          stream.ended = true;
          wake(stream);
        },
      });
    },
    readable(sessionId, startIndex = 0) {
      const stream = streamOf(sessionId);
      let next = startIndex < 0 ? Math.max(0, stream.chunks.length + startIndex) : startIndex;
      let cancelled = false;
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          while (!cancelled) {
            const chunk = stream.chunks[next];
            if (chunk !== undefined) {
              next += 1;
              controller.enqueue(chunk);
              return;
            }
            if (stream.closed) {
              controller.close();
              return;
            }
            await new Promise<void>((resolve) => stream.waiters.add(resolve));
          }
        },
        cancel() {
          cancelled = true;
          wake(stream);
        },
      });
    },
  };
}
