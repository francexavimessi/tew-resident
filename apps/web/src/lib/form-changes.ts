type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const isBox = (field: Field): field is HTMLInputElement =>
  field instanceof HTMLInputElement && (field.type === 'checkbox' || field.type === 'radio');

function valueOf(field: Field): string {
  if (isBox(field)) return String(field.checked);
  // A path that starts with C:\\fakepath\\, or nothing.
  return field.value;
}

/** What the HTML says. A select that says nothing is taken as it is. */
function defaultOf(field: Field): string {
  if (isBox(field)) return String(field.defaultChecked);
  if (field instanceof HTMLSelectElement) {
    return [...field.options].find((option) => option.defaultSelected)?.value ?? field.value;
  }
  return field.type === 'file' ? '' : field.defaultValue;
}

const fieldsIn = (root: Element) =>
  root.querySelectorAll<Field>('form :is(input, textarea, select)');

export interface FormChanges {
  /** Remembers the fields that are new. Call it before somebody can change them. */
  look: (root: Element) => void;
  /** Whether a field in a form is not as it was. */
  isAny: (root: Element) => boolean;
}

/**
 * Tells whether somebody has changed the forms of a part of the page. The defaults in the HTML do
 * not say it alone: React moves them along for a field with a `value` or a new `defaultValue`.
 */
export function createFormChanges(): FormChanges {
  const first = new WeakMap<Field, string>();
  return {
    look: (root) => {
      for (const field of fieldsIn(root)) {
        if (!first.has(field)) first.set(field, valueOf(field));
      }
    },
    isAny: (root) =>
      [...fieldsIn(root)].some(
        (field) => valueOf(field) !== (first.get(field) ?? defaultOf(field)),
      ),
  };
}
