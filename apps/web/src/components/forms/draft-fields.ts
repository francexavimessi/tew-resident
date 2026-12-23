/** The text fields of a form, for keeping and putting back what was typed (lib/draft.ts). */
export const textFieldOf = (form: HTMLFormElement, name: string) => {
  const field = form.elements.namedItem(name);
  return field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field : null;
};

/** Fills the empty fields. One that has text keeps it: the browser or the visitor was first. */
export function fillEmptyFields<Name extends string>(
  form: HTMLFormElement,
  names: readonly Name[],
  values: Readonly<Record<Name, string>>,
): void {
  for (const name of names) {
    const field = textFieldOf(form, name);
    if (field?.value === '') field.value = values[name];
  }
}
