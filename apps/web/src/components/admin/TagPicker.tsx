import { CheckboxGroup } from '@/components/ui/field';

import { EmptyCatalogNote } from './EmptyCatalogNote';
import { type RoomCatalog, tagOptions } from './room-catalog';

export interface TagPickerProps {
  /** Every tag, also those that are no longer offered. */
  tags: RoomCatalog['tags'];
  defaultValues?: readonly string[] | undefined;
  error?: string | undefined;
}

const LEGEND = 'จุดเด่นของห้อง';

/** The highlight tags of a room. In a form: list `tagIds` in `lists`. */
export function TagPicker({ tags, defaultValues = [], error }: TagPickerProps) {
  const options = tagOptions(tags, defaultValues);
  if (options.length === 0) return <EmptyCatalogNote legend={LEGEND} what="จุดเด่น" />;
  return (
    <CheckboxGroup
      name="tagIds"
      legend={LEGEND}
      options={options}
      defaultValues={defaultValues}
      error={error}
    />
  );
}
