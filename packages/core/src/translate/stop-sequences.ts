import type { IRResponse, IRStreamEvent } from './ir.js';

/*
 * Stop sequences the destination doesn't take: OpenAI's reasoning models
 * refuse `stop` altogether, and every provider has a limit on how many. A
 * reply that ran past one would break the app that asked for it (an agent
 * that stops at "\nObservation:" would read an observation the model made
 * up), so Byoky ends the reply there itself. The rest is still read, for its
 * token counts, and not passed on.
 */

interface Match {
  /** Where the sequence starts: the reply ends here. */
  start: number;
  sequence: string;
}

/** The sequence that is complete first in `text`, as a provider would stop at it. */
function firstMatch(text: string, stops: readonly string[]): Match | null {
  let best: Match | null = null;
  let bestEnd = Infinity;
  for (const sequence of stops) {
    const start = text.indexOf(sequence);
    if (start < 0) continue;
    const end = start + sequence.length;
    if (end < bestEnd || (end === bestEnd && best && start < best.start)) {
      best = { start, sequence };
      bestEnd = end;
    }
  }
  return best;
}

/** How many characters at the end of `text` could be the beginning of a sequence. */
function possibleStart(text: string, stops: readonly string[]): number {
  let longest = 0;
  for (const sequence of stops) {
    for (let n = Math.min(sequence.length - 1, text.length); n > longest; n--) {
      if (text.endsWith(sequence.slice(0, n))) {
        longest = n;
        break;
      }
    }
  }
  return longest;
}

/** `ir` up to the first stop sequence in its text; as it is when there is none. */
export function cutResponse(ir: IRResponse, stops: readonly string[]): IRResponse {
  for (const [i, block] of ir.content.entries()) {
    if (block.type !== 'text') continue;
    const match = firstMatch(block.text, stops);
    if (!match) continue;
    return {
      ...ir,
      content: [...ir.content.slice(0, i), { ...block, text: block.text.slice(0, match.start) }],
      stopReason: 'stop_sequence',
      stopSequence: match.sequence,
    };
  }
  return ir;
}

/** The same for a stream's events. Text that could be the start of a sequence waits for what follows. */
export function createStreamCutter(stops: readonly string[]): (events: IRStreamEvent[]) => IRStreamEvent[] {
  /** Text not passed on yet, by open text block. */
  const held = new Map<number, string>();
  /** Every block the app has seen start and not end. */
  const open = new Set<number>();
  let cutAt: string | null = null;

  function release(out: IRStreamEvent[], index: number): void {
    const text = held.get(index);
    held.delete(index);
    if (text) out.push({ type: 'text_delta', index, text });
  }

  function step(event: IRStreamEvent, out: IRStreamEvent[]): void {
    switch (event.type) {
      case 'content_block_start':
        if (cutAt !== null) return;
        open.add(event.index);
        if (event.block.type === 'text') held.set(event.index, '');
        out.push(event);
        return;
      case 'text_delta': {
        if (!open.has(event.index)) return;
        const text = (held.get(event.index) ?? '') + event.text;
        // One that is cut already: a second text block runs on until it ends.
        const match = cutAt === null ? firstMatch(text, stops) : null;
        if (match) {
          cutAt = match.sequence;
          held.set(event.index, text.slice(0, match.start));
          release(out, event.index);
          open.delete(event.index);
          out.push({ type: 'content_block_stop', index: event.index });
          return;
        }
        const wait = cutAt === null ? possibleStart(text, stops) : 0;
        held.set(event.index, text.slice(text.length - wait));
        if (text.length > wait) out.push({ type: 'text_delta', index: event.index, text: text.slice(0, text.length - wait) });
        return;
      }
      case 'content_block_stop':
        if (!open.delete(event.index)) return;
        release(out, event.index);
        out.push(event);
        return;
      case 'tool_input_delta':
      case 'thinking_delta':
      case 'thinking_signature':
        if (open.has(event.index)) out.push(event);
        return;
      case 'message_delta':
        for (const index of [...held.keys()]) release(out, index);
        out.push(cutAt !== null && event.stopReason ? { ...event, stopReason: 'stop_sequence', stopSequence: cutAt } : event);
        return;
      case 'message_stop':
      case 'error':
        for (const index of [...held.keys()]) release(out, index);
        out.push(event);
        return;
      default:
        out.push(event);
    }
  }

  return (events) => {
    const out: IRStreamEvent[] = [];
    for (const event of events) step(event, out);
    return out;
  };
}
