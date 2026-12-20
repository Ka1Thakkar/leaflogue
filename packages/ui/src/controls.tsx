"use client";

import { Children, Fragment, createContext, isValidElement, useContext, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import * as MenuPrimitive from "@radix-ui/react-dropdown-menu";
import { Icon } from "./icons";

/** Keep a popup in its native dialog/popover top layer. */
export function controlPortalRoot(anchor: HTMLElement | null): HTMLElement | undefined {
  return anchor?.closest<HTMLElement>("dialog, [popover]") ?? undefined;
}

// Encode every value so the empty-string "All…" option remains a real option.
const encode = (value: string | number) => `choice:${value}`;
const decode = (value: string) => value.slice("choice:".length);

function choiceLabel(children: ReactNode, value: string): ReactNode {
  for (const child of Children.toArray(children)) {
    if (!isValidElement<{ value?: string | number; children?: ReactNode }>(child)) continue;
    if (child.type === SelectItem && String(child.props.value) === value) return child.props.children;
    if (child.type === Fragment) {
      const label = choiceLabel(child.props.children, value);
      if (label !== undefined) return label;
    }
  }
  return undefined;
}

export interface SelectProps extends Omit<ComponentPropsWithoutRef<"button">, "value" | "defaultValue" | "onChange" | "children" | "type"> {
  readonly value?: string | number;
  readonly defaultValue?: string | number;
  readonly onValueChange?: (value: string) => void;
  readonly children: ReactNode;
  readonly placeholder?: string;
  /** Custom trigger content; menu options retain their full accessible labels. */
  readonly valueLabel?: ReactNode;
  readonly required?: boolean;
}

/** One themed, keyboard-accessible picker for every app. Form values stay raw. */
export function Select({ value, defaultValue = "", onValueChange, children, placeholder = "Choose…", valueLabel, name, disabled, required, className = "", ...props }: SelectProps) {
  const [localValue, setLocalValue] = useState(String(defaultValue));
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const chosen = value === undefined ? localValue : String(value);
  return (
    <SelectPrimitive.Root value={required && chosen === "" ? "" : encode(chosen)} disabled={disabled} required={required} onValueChange={(next) => {
      const raw = decode(next);
      setLocalValue(raw);
      onValueChange?.(raw);
    }}>
      {name && <input type="hidden" name={name} value={chosen} disabled={disabled} />}
      <SelectPrimitive.Trigger {...props} value={chosen} ref={setTrigger} className={`ui-select ${className}`}>
        <SelectPrimitive.Value>{valueLabel ?? choiceLabel(children, chosen) ?? placeholder}</SelectPrimitive.Value>
        <SelectPrimitive.Icon className="ui-control-chevron"><Icon name="chevron-down" size={14} /></SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal container={controlPortalRoot(trigger)}>
        <SelectPrimitive.Content className="ui-popup ui-select-popup" position="popper" sideOffset={5} collisionPadding={12}>
          <SelectPrimitive.ScrollUpButton className="ui-select-scroll">↑</SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className="ui-popup-items">{children}</SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="ui-select-scroll">↓</SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

export function SelectItem({ value, children, ...props }: Omit<ComponentPropsWithoutRef<typeof SelectPrimitive.Item>, "value"> & { readonly value: string | number }) {
  return <SelectPrimitive.Item {...props} data-value={String(value)} value={encode(value)} className="ui-popup-item">
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    <SelectPrimitive.ItemIndicator className="ui-popup-check">✓</SelectPrimitive.ItemIndicator>
  </SelectPrimitive.Item>;
}

const MenuAnchor = createContext<HTMLButtonElement | null>(null);

export function Menu({ trigger, children, label }: { readonly trigger: ReactNode; readonly children: ReactNode; readonly label?: string }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return <MenuAnchor.Provider value={anchor}><MenuPrimitive.Root modal={false}>
    <MenuPrimitive.Trigger asChild ref={setAnchor}>{trigger}</MenuPrimitive.Trigger>
    <MenuPrimitive.Portal container={controlPortalRoot(anchor)}>
      <MenuPrimitive.Content className="ui-popup ui-menu-popup" aria-label={label} sideOffset={5} collisionPadding={12} align="end">{children}</MenuPrimitive.Content>
    </MenuPrimitive.Portal>
  </MenuPrimitive.Root></MenuAnchor.Provider>;
}

export function MenuItem({ className = "", onSelect, ...props }: ComponentPropsWithoutRef<typeof MenuPrimitive.Item>) {
  const anchor = useContext(MenuAnchor);
  return <MenuPrimitive.Item {...props} className={`ui-popup-item ${className}`} onSelect={event => { anchor?.focus(); onSelect?.(event); }} />;
}
export function MenuSeparator() { return <MenuPrimitive.Separator className="ui-popup-separator" />; }
/** A menu item that opens a short menu of its own beside it, such as a passage's colours. */
export function MenuSub({ label, children }: { readonly label: ReactNode; readonly children: ReactNode }) {
  return <MenuPrimitive.Sub>
    <MenuPrimitive.SubTrigger className="ui-popup-item">{label}<span className="ui-popup-check" aria-hidden="true"><Icon name="chevron-right" size={14} /></span></MenuPrimitive.SubTrigger>
    <MenuPrimitive.Portal>
      <MenuPrimitive.SubContent className="ui-popup ui-menu-popup" sideOffset={4} collisionPadding={12}>{children}</MenuPrimitive.SubContent>
    </MenuPrimitive.Portal>
  </MenuPrimitive.Sub>;
}

/**
 * A menu for whatever is inside it, opened where it was right-clicked, or by
 * the context-menu key or Shift+F10 on a focused element inside. It is the
 * same menu as `Menu`, so `MenuItem` and `MenuSeparator` work in it; closing
 * it puts focus back on the element it was opened from.
 */
export function ContextMenu({ children, content, label }: { readonly children: ReactNode; readonly content: ReactNode; readonly label?: string }) {
  const [at, setAt] = useState<{ readonly x: number; readonly y: number }>();
  const from = useRef<HTMLElement | null>(null);
  const open = (x: number, y: number, element: HTMLElement | null) => { from.current = element; setAt({ x, y }); };
  return <MenuAnchor.Provider value={null}>
    <div className="ui-context-target"
      onContextMenu={event => { event.preventDefault(); open(event.clientX, event.clientY, (event.target as Element).closest<HTMLElement>("a, button, [tabindex]")); }}
      onKeyDown={event => {
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
        event.preventDefault();
        const element = event.target as HTMLElement;
        const box = element.getBoundingClientRect();
        open(box.left + 12, box.top + 12, element);
      }}>
      {children}
    </div>
    <MenuPrimitive.Root modal={false} open={at !== undefined} onOpenChange={next => { if (!next) setAt(undefined); }}>
      {/* A point-sized anchor where the menu was asked for, kept in the body: inside a
          container query or a transformed ancestor, "fixed" would be measured from that box instead of the window. */}
      <MenuPrimitive.Portal forceMount>
        <MenuPrimitive.Trigger asChild><span aria-hidden="true" tabIndex={-1} style={{ position: "fixed", left: at?.x ?? 0, top: at?.y ?? 0, width: 0, height: 0, pointerEvents: "none" }} /></MenuPrimitive.Trigger>
      </MenuPrimitive.Portal>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Content className="ui-popup ui-menu-popup" aria-label={label} align="start" sideOffset={2} collisionPadding={12}
          onCloseAutoFocus={event => { event.preventDefault(); from.current?.focus(); }}>{content}</MenuPrimitive.Content>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  </MenuAnchor.Provider>;
}
