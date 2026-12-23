import type { Amenity } from '@tew-resident/shared/schemas/catalog';

import { AmenityIcon } from '@/components/room/AmenityIcon';
import { CheckboxGroup } from '@/components/ui/field';

import { EmptyCatalogNote } from './EmptyCatalogNote';

export interface AmenityPickerProps {
  /** Every amenity of the dorm. */
  amenities: readonly Amenity[];
  legend: string;
  hint?: string;
  defaultValues?: readonly string[] | undefined;
  error?: string | undefined;
}

/** The amenities of a room or a room type. In a form: list `amenityIds` in `lists`. */
export function AmenityPicker({ amenities, legend, ...group }: AmenityPickerProps) {
  if (amenities.length === 0) {
    return <EmptyCatalogNote legend={legend} what="สิ่งอำนวยความสะดวก" />;
  }
  return (
    <CheckboxGroup
      name="amenityIds"
      legend={legend}
      options={amenities.map(({ id, label, icon }) => ({
        value: id,
        label,
        icon: <AmenityIcon name={icon} className="size-4 shrink-0 text-primary" />,
      }))}
      {...group}
    />
  );
}
