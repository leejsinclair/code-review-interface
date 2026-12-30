// Polite live-region announcements, throttled (R17). `write` puts text in the one
// aria-live region. `now` announces at once, for the reviewer's own action; `background` is for news that
// arrives by itself and waits until the last announcement has had its interval, so it never cuts one off; `stream` announces only the text
// added since the last announcement, at most once per interval; `done` flushes
// nothing and says "Answer complete".

export interface AnnouncerOptions {
  intervalMs: number;
}

export interface Announcer {
  now(text: string): void;
  background(text: string): void;
  stream(text: string): void;
  done(): void;
}

export const ANSWER_COMPLETE = 'Answer complete';

export function createAnnouncer(write: (text: string) => void, options: AnnouncerOptions): Announcer {
  let announced = 0;
  let latest = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastAt = Number.NEGATIVE_INFINITY;
  let waiting: string[] = [];
  let holding: ReturnType<typeof setTimeout> | undefined;

  /** Writes, then keeps background news back for one interval. */
  const writeAndHold = (text: string): void => {
    write(text);
    if (holding !== undefined) clearTimeout(holding);
    holding = setTimeout(() => {
      holding = undefined;
      const next = waiting.join(' ');
      waiting = [];
      if (next !== '') writeAndHold(next);
    }, options.intervalMs);
  };

  const flush = (): void => {
    timer = undefined;
    const added = latest.slice(announced);
    if (added.trim() === '') return;
    announced = latest.length;
    lastAt = Date.now();
    write(added);
  };

  const cancel = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  return {
    now: writeAndHold,
    background(text) {
      if (holding === undefined) writeAndHold(text);
      else waiting.push(text);
    },
    stream(text) {
      latest = text;
      if (timer !== undefined) return;
      const wait = Math.max(0, lastAt + options.intervalMs - Date.now());
      if (wait === 0) flush();
      else timer = setTimeout(flush, wait);
    },
    done() {
      cancel();
      latest = '';
      announced = 0;
      lastAt = Number.NEGATIVE_INFINITY;
      write(ANSWER_COMPLETE);
    },
  };
}
