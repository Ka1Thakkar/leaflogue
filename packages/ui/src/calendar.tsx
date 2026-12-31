"use client";

import { DayPicker } from "react-day-picker";

/** The month a DatePicker shows. Its own file, so its code loads when a calendar is first opened. */
export default function Calendar({ selected, min, max, onSelect }: {
  readonly selected?: Date;
  readonly min?: Date;
  readonly max?: Date;
  readonly onSelect: (date: Date | undefined) => void;
}) {
  return <DayPicker className="ui-calendar" mode="single" selected={selected} defaultMonth={selected} autoFocus showOutsideDays fixedWeeks
    onSelect={onSelect} disabled={[...(min ? [{ before: min }] : []), ...(max ? [{ after: max }] : [])]} />;
}
