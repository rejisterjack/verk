"use client";

import type { Key } from "@heroui/react";

import { Label, ListBox, Select } from "@heroui/react";
import { useEffect, useRef, useState } from "react";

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
  const [uncontrolledKey, setUncontrolledKey] = useState<Key | null>(
    defaultValue ?? null,
  );

  useEffect(() => {
    if (!controlled) setUncontrolledKey(defaultValue ?? null);
  }, [controlled, defaultValue]);

  const submittedValue = controlled ? (value ?? null) : uncontrolledKey;
  const hiddenRef = useRef<HTMLInputElement>(null);

  function handleChange(key: Key | null) {
    if (!controlled) setUncontrolledKey(key);
    const next = key == null ? "" : String(key);

    if (hiddenRef.current) hiddenRef.current.value = next;
    onChange?.(key);
  }

  return (
    <>
      {name ? (
        <input
          ref={hiddenRef}
          defaultValue={submittedValue == null ? "" : String(submittedValue)}
          name={name}
          type="hidden"
        />
      ) : null}
      <Select
        {...(controlled
          ? { value: value ?? null, onChange: handleChange }
          : {
              defaultValue: defaultValue ?? undefined,
              onChange: handleChange,
            })}
        aria-label={hideLabel ? (ariaLabel ?? label) : ariaLabel}
        className={className}
        fullWidth={fullWidth}
        isDisabled={isDisabled}
        isRequired={isRequired}
        placeholder={
          hideLabel ? (placeholder ?? label) : (placeholder ?? "Select…")
        }
      >
        {hideLabel ? null : <Label>{label}</Label>}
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
    </>
  );
}
