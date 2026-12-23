'use client';

import {
  type FormEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { z } from 'zod';

import { ApiError, readApiError } from '@/lib/api/error';

/** Thai message by the name of the field. */
export type FieldErrors = Readonly<Partial<Record<string, string>>>;

export interface ApiFormOptions<Schema extends z.ZodType> {
  /** Checks the fields, by their `name`, before anything is sent: the API's own schema. */
  schema: Schema;
  /** Fields that can have several values, such as checkboxes with one name: always an array. */
  lists?: readonly string[];
  /**
   * Sends the parsed values. The form is busy until this settles; return `goTo(…)` to stay busy
   * while the next page loads. An ApiError is shown in the form.
   */
  send: (values: z.output<Schema>) => Promise<unknown>;
}

export interface ApiForm {
  /** Spread on <form>. */
  props: {
    ref: RefObject<HTMLFormElement | null>;
    onSubmit: (event: FormEvent<HTMLFormElement>) => void;
    /** The messages are ours, in Thai. */
    noValidate: true;
    /** Nothing sends this form without JavaScript; if a browser ever did, not into the URL. */
    method: 'post';
  };
  /** Messages of the fields. */
  errors: FieldErrors;
  /** For FormError: what belongs to no field of the form. */
  error: ApiError | null;
  isSending: boolean;
  /** False in the server's HTML, until JavaScript runs. */
  isReady: boolean;
}

interface Failure {
  errors: FieldErrors;
  error: ApiError | null;
}

const NO_FAILURE: Failure = { errors: {}, error: null };
const never = () => () => undefined;

function messagesOf(error: z.ZodError): FieldErrors {
  const errors: Record<string, string> = {};
  for (const { path, message } of error.issues) errors[path.join('.')] ??= message;
  return errors;
}

/** Splits an API error into what the form can show at a field and what goes above it. */
function toFailure(error: ApiError, form: HTMLFormElement): Failure {
  const entries = Object.entries(error.fields ?? {});
  const errors = Object.fromEntries(entries.filter(([name]) => form.elements.namedItem(name)));
  const [other] = entries.filter(([name]) => !(name in errors));
  if (other) {
    return { errors, error: new ApiError(error.status, error.code, other[1]) };
  }
  return { errors, error: entries.length > 0 ? null : error };
}

/**
 * State of a form that sends one request to the API. The inputs are uncontrolled: what a visitor or
 * a password manager filled in before JavaScript ran is kept, and nothing typed is ever lost to an
 * error. After a failure the focus goes to the first field in error, or else to FormError.
 */
export function useApiForm<Schema extends z.ZodType>({
  schema,
  lists = [],
  send,
}: ApiFormOptions<Schema>): ApiForm {
  const ref = useRef<HTMLFormElement>(null);
  const isBusy = useRef(false);
  const [isSending, setSending] = useState(false);
  const [failure, setFailure] = useState(NO_FAILURE);
  const isReady = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

  useEffect(() => {
    if (failure === NO_FAILURE) return;
    ref.current
      ?.querySelector<HTMLElement>('[aria-invalid="true"], [data-slot="form-error"]')
      ?.focus();
  }, [failure]);

  async function submit(form: HTMLFormElement) {
    const typed = new FormData(form);
    const parsed = schema.safeParse({
      ...Object.fromEntries(typed),
      ...Object.fromEntries(lists.map((name) => [name, typed.getAll(name)])),
    });
    if (!parsed.success) {
      setFailure({ errors: messagesOf(parsed.error), error: null });
      return;
    }
    setFailure(NO_FAILURE);
    setSending(true);
    try {
      await send(parsed.data);
    } catch (error) {
      const isAnswer = error instanceof ApiError;
      setFailure(toFailure(isAnswer ? error : readApiError(500, undefined), form));
      // A mistake in our own code: say something, and still let it be seen.
      if (!isAnswer) throw error;
    } finally {
      setSending(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // A ref, not the state: two presses can come before the next render.
    if (isBusy.current) return;
    isBusy.current = true;
    void submit(event.currentTarget).finally(() => {
      isBusy.current = false;
    });
  }

  return {
    props: { ref, onSubmit, noValidate: true, method: 'post' },
    ...failure,
    isSending,
    isReady,
  };
}
