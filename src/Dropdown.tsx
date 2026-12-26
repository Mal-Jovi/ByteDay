import { useRef, useState } from "react";
import * as Select from "@radix-ui/react-select";
import { CaretRight, Check } from "./icons";

type Props = {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
};

export function Dropdown({ label, value, options, onChange }: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // Radix reserves the empty string for clearing the selection. Prefix every
  // option so the editor's empty "No goal" value is selectable as well.
  return (
    <Select.Root
      value={"v:" + value}
      onValueChange={(v) => onChange(v.slice(2))}
      open={open}
      onOpenChange={setOpen}
    >
      <Select.Trigger
        ref={trigger}
        aria-label={label}
        className="dropdown-trigger"
      >
        <Select.Value />
        <Select.Icon>
          <CaretRight />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal
        container={trigger.current?.closest("dialog") ?? undefined}
      >
        <Select.Content
          position="popper"
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="dropdown-menu"
        >
          <Select.Viewport>
            {options.map((option) => (
              <Select.Item
                key={option.value}
                value={"v:" + option.value}
                className="dropdown-option"
              >
                <Select.ItemText>{option.label}</Select.ItemText>
                <Select.ItemIndicator>
                  <Check />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
