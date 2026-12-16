"use client";

import type { Key } from "@heroui/react";

import { Label, ListBox, Select } from "@heroui/react";

export type SelectOption = { id: string; label: string };

type SelectFieldProps = {
  label: string;
  options: SelectOption[];
  name?: string;
  placeholder?: string;
  defaultValue?: Key | null;
  value?: Key | null;
  onChange?: (key: Key | null) => void;
  isRequired?: boolean;
  isDisabled?: boolean;
  clearable?: boolean;
  fullWidth?: boolean;
  hideLabel?: boolean;
  className?: string;
  triggerClassName?: string;
  size?: "sm" | "md";
  "aria-label"?: string;
};

/** Stock HeroUI Select composition — no style overrides. */
export function SelectField({
  label,
  options,
  name,
  placeholder,
  defaultValue,
  value,
  onChange,
  isRequired,
  isDisabled,
  clearable,
  fullWidth = true,
  hideLabel = false,
  className,
  triggerClassName,
  size = "md",
  "aria-label": ariaLabel,
}: SelectFieldProps) {
  const controlled = value !== undefined;
  const compact = size === "sm";

  return (
    <Select
      {...(controlled
        ? { value: value ?? null }
        : { defaultValue: defaultValue ?? undefined })}
      aria-label={hideLabel ? (ariaLabel ?? label) : ariaLabel}
      className={className}
      fullWidth={fullWidth}
      isDisabled={isDisabled}
      isRequired={isRequired}
      // Forwarded so React Aria's hidden native <select> carries the name and
      // submits the selected key with the form — and so the form field has a
      // name attribute (DevTools: "A form field element should have an id or
      // name attribute").
      name={name}
      placeholder={
        hideLabel ? (placeholder ?? label) : (placeholder ?? "Select…")
      }
      onChange={(key) => onChange?.(key)}
    >
      {hideLabel ? null : (
        <Label
          className={
            compact ? "!text-[12px] !font-medium !text-muted" : undefined
          }
        >
          {label}
        </Label>
      )}
      <Select.Trigger
        className={[
          "min-w-0",
          compact &&
            "!h-7 !min-h-7 !items-center !gap-1 !px-2.5 !py-0 !text-[12px] !leading-none [&_.select__value]:!flex [&_.select__value]:!h-full [&_.select__value]:!items-center [&_.select__value]:!text-[12px] [&_.select__value]:!leading-none [&>svg]:!static [&>svg]:!m-0 [&>svg]:!top-auto [&_.select__indicator]:!size-3.5 [&_.select__clear-button]:!size-4",
          triggerClassName,
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <Select.Value className="min-w-0 truncate" />
        {clearable ? <Select.ClearButton /> : null}
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {options.map((option) => (
            <ListBox.Item
              key={option.id}
              id={option.id}
              textValue={option.label}
            >
              {option.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
