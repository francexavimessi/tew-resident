import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

/** What the prompts read from: a terminal, or a file or pipe. */
export type PromptInput = NodeJS.ReadableStream & { isTTY?: boolean };

/** Ctrl+C, or the input ended before the answer. */
export class PromptAborted extends Error {
  constructor() {
    super('aborted');
    this.name = 'PromptAborted';
  }
}

export interface Prompter {
  readonly interactive: boolean;
  /** The next line. With `hidden`, nothing of what is typed appears, not even its length. */
  ask(label: string, options?: { hidden?: boolean }): Promise<string>;
  /** Puts the terminal back as it was. */
  close(): void;
}

/**
 * Asks questions on a terminal. From a pipe it takes one line per question and prints no labels.
 * On a terminal readline switches the terminal's own echo off for as long as the prompter is open
 * and draws the typed text itself, through a stream that is muted for hidden answers.
 */
export function createPrompter(input: PromptInput, output: NodeJS.WritableStream): Prompter {
  const interactive = input.isTTY === true;
  let muted = false;
  const screen = new Writable({
    write(chunk: Buffer, _encoding, done) {
      if (!muted) output.write(chunk);
      done();
    },
  });
  const lines = createInterface({
    input,
    ...(interactive ? { output: screen } : {}),
    terminal: interactive,
    historySize: 0,
  });

  // Lines can arrive before they are asked for (pasted, or from a pipe).
  const waiting: string[] = [];
  let ended = false;
  let answer: { resolve(line: string): void; reject(error: Error): void } | undefined;
  lines.on('line', (line) => {
    if (answer) answer.resolve(line);
    else waiting.push(line);
    answer = undefined;
  });
  lines.on('SIGINT', () => lines.close());
  lines.on('close', () => {
    ended = true;
    answer?.reject(new PromptAborted());
    answer = undefined;
  });

  return {
    interactive,
    async ask(label, { hidden = false } = {}) {
      const next = () =>
        new Promise<string>((resolve, reject) => {
          const line = waiting.shift();
          if (line !== undefined) resolve(line);
          else if (ended) reject(new PromptAborted());
          else answer = { resolve, reject };
        });
      if (!interactive) return next();

      if (hidden) {
        muted = true;
        output.write(label);
      } else {
        lines.setPrompt(label);
        lines.prompt();
      }
      try {
        return await next();
      } finally {
        muted = false;
        if (hidden || ended) output.write('\n');
      }
    },
    close: () => lines.close(),
  };
}
