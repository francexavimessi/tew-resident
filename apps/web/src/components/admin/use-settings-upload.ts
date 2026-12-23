import { type Settings, settingsSchema } from '@tew-resident/shared/schemas/settings';
import { useEffect, useRef, useState } from 'react';

import { type ApiError, toApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';
import { uploadRequest } from '@/lib/api/upload';
import { waitWhileBusy } from '@/lib/api/wait-while-busy';
import { pictureProblem } from '@/lib/pictures';

import { NO_NOTICE } from './ResultBar';
import { readSettings, useSettings } from './settings-state';

/** A picture that was chosen, with an address to show it before it is sent. */
export interface ChosenPicture {
  file: File;
  url: string;
}

/** One picture that is chosen, looked at and then sent as part of the settings. */
export function useSettingsUpload() {
  const { onSettings, say } = useSettings();
  const [chosen, setChosen] = useState<ChosenPicture | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const isRunning = useRef(false);

  const url = chosen?.url;
  useEffect(() => {
    if (url === undefined) return undefined;
    return () => URL.revokeObjectURL(url);
  }, [url]);

  async function choose(file: File) {
    if (isRunning.current) return;
    setError(null);
    const found = await pictureProblem(file);
    setProblem(found);
    setChosen(found === null ? { file, url: URL.createObjectURL(file) } : null);
  }

  /** Sends what was chosen. `isDone` tells from the settings whether it is there. */
  async function send(
    method: 'POST' | 'PUT',
    path: `/api/${string}`,
    fields: Readonly<Record<string, string>>,
    isDone: (now: Settings) => boolean,
    message: string,
  ) {
    if (!chosen || isRunning.current) return;
    isRunning.current = true;
    say(NO_NOTICE);
    setError(null);
    setProgress('กำลังส่งรูป');
    try {
      const body = new FormData();
      // Before the file: the API has read them by the time it comes.
      for (const [name, value] of Object.entries(fields)) body.set(name, value);
      body.set('file', chosen.file);
      const saved = await sendOnce(
        () =>
          waitWhileBusy(
            () =>
              uploadRequest(method, path, {
                body,
                schema: settingsSchema,
                onProgress: (sent) =>
                  setProgress(
                    sent < 1 ? `ส่งแล้ว ${Math.floor(sent * 100)}%` : 'ส่งครบแล้ว กำลังย่อและบันทึกรูป',
                  ),
              }),
            { onBusy: () => setProgress('ระบบกำลังทำรูปอื่นอยู่ จะส่งให้อีกครั้งเอง') },
          ),
        async () => {
          const now = await readSettings();
          return isDone(now) ? now : undefined;
        },
      );
      if (!saved) return;
      setChosen(null);
      onSettings(saved);
      say({ message });
    } catch (failure) {
      setError(toApiError(failure));
    } finally {
      isRunning.current = false;
      setProgress(null);
    }
  }

  return {
    chosen,
    /** Why the last file could not be chosen. */
    problem,
    error,
    /** Null: nothing is being sent. */
    progress,
    choose,
    send,
    drop: () => {
      if (!isRunning.current) setChosen(null);
      setError(null);
    },
  };
}
