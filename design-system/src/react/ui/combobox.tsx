"use client";

import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import type * as React from "react";
import { usePortalProps } from "@ds/lib/portal-container";
import { cn } from "@ds/lib/utils";
import { ChevronsUpDownIcon } from "@ds/ui/icons";

export const Combobox: typeof ComboboxPrimitive.Root = ComboboxPrimitive.Root;

export type ComboboxInputGroupProps = ComboboxPrimitive.InputGroup.Props & React.RefAttributes<HTMLDivElement>;

export function ComboboxInputGroup({ className, ...props }: ComboboxInputGroupProps): React.ReactElement {
  return (
    <ComboboxPrimitive.InputGroup
      data-slot="combobox-input-group"
      className={state => cn(
        "relative inline-flex w-full min-w-0 items-center rounded-lg border border-transparent bg-[var(--ds-control-bg)] text-base text-foreground shadow-none ring-0 transition-colors not-data-disabled:not-data-readonly:not-has-focus:hover:border-[var(--ds-border-strong)] has-focus:border-[var(--ds-border-strong)] data-disabled:cursor-not-allowed data-disabled:text-muted-foreground has-[[aria-invalid=true]]:bg-[var(--ds-control-danger)] sm:text-sm",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

export type ComboboxInputProps = Omit<ComboboxPrimitive.Input.Props, "size"> & React.RefAttributes<HTMLInputElement> & { size?: "sm" | "default" | "lg" };

export function ComboboxInput({ className, size = "default", ...props }: ComboboxInputProps): React.ReactElement {
  return (
    <ComboboxPrimitive.Input
      data-slot="combobox-input"
      className={state => cn(
        "h-8.5 w-full min-w-0 flex-1 rounded-[inherit] bg-transparent px-[calc(--spacing(3)-1px)] text-[var(--ds-text)] leading-8.5 caret-[var(--ds-focus)] outline-none ring-0 shadow-none placeholder:text-[var(--ds-text-secondary)] disabled:cursor-not-allowed disabled:text-[var(--ds-text-secondary)] aria-invalid:caret-[var(--ds-danger)] aria-invalid:text-[var(--ds-danger)] sm:h-7.5 sm:leading-7.5",
        size === "sm" && "h-7.5 px-[calc(--spacing(2.5)-1px)] leading-7.5 sm:h-6.5 sm:leading-6.5",
        size === "lg" && "h-9.5 leading-9.5 sm:h-8.5 sm:leading-8.5",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

export function ComboboxTrigger({ className, children, ...props }: ComboboxPrimitive.Trigger.Props & React.RefAttributes<HTMLButtonElement>): React.ReactElement {
  return (
    <ComboboxPrimitive.Trigger
      data-slot="combobox-trigger"
      aria-label="Show options"
      className={state => cn(
        "me-0.5 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none focus-visible:outline-2 focus-visible:outline-[var(--ds-focus)] focus-visible:outline-offset-2 not-data-disabled:hover:text-foreground data-disabled:cursor-not-allowed data-disabled:text-muted-foreground",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    >
      {children ?? <ChevronsUpDownIcon aria-hidden="true" className="size-4" />}
    </ComboboxPrimitive.Trigger>
  );
}

export type ComboboxPopupProps = ComboboxPrimitive.Popup.Props & React.RefAttributes<HTMLDivElement> & {
  portalProps?: ComboboxPrimitive.Portal.Props;
  anchor?: ComboboxPrimitive.Positioner.Props["anchor"];
  side?: ComboboxPrimitive.Positioner.Props["side"];
  sideOffset?: ComboboxPrimitive.Positioner.Props["sideOffset"];
  align?: ComboboxPrimitive.Positioner.Props["align"];
  alignOffset?: ComboboxPrimitive.Positioner.Props["alignOffset"];
};

export function ComboboxPopup({ className, portalProps, anchor, side = "bottom", sideOffset = 4, align = "start", alignOffset = 0, ...props }: ComboboxPopupProps): React.ReactElement {
  return (
    <ComboboxPrimitive.Portal {...usePortalProps(portalProps)}>
      <ComboboxPrimitive.Positioner anchor={anchor} side={side} sideOffset={sideOffset} align={align} alignOffset={alignOffset} className="z-50" data-slot="combobox-positioner">
        <ComboboxPrimitive.Popup
          data-slot="combobox-popup"
          className={state => cn(
            "ds-floating-panel relative flex w-(--anchor-width) max-w-[calc(100vw-2rem)] min-w-0 origin-(--transform-origin) flex-col rounded-xl border-0 bg-[var(--ds-overlay-bg)] p-2 font-sans text-sm text-foreground shadow-xl/20 outline-none",
            typeof className === "function" ? className(state) : className,
          )}
          {...props}
        />
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

export function ComboboxList({ className, ...props }: ComboboxPrimitive.List.Props & React.RefAttributes<HTMLDivElement>): React.ReactElement {
  return (
    <ComboboxPrimitive.List
      data-slot="combobox-list"
      className={state => cn(
        "min-h-0 min-w-0 max-h-[max(0px,min(23rem,calc(var(--available-height)_-_1rem)))] overflow-y-auto p-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

export function ComboboxItem({ className, selected, ...props }: ComboboxPrimitive.Item.Props & React.RefAttributes<HTMLDivElement> & { selected?: boolean }): React.ReactElement {
  return (
    <ComboboxPrimitive.Item
      data-slot="combobox-item"
      className={state => cn(
        "block min-h-8 min-w-0 cursor-default rounded-sm px-2 py-1 text-base outline-none data-disabled:pointer-events-none data-disabled:text-muted-foreground not-data-disabled:hover:bg-[var(--ds-overlay-hover)] not-data-disabled:data-highlighted:bg-[var(--ds-overlay-hover)] data-selected:font-medium data-selected:bg-[var(--ds-overlay-selected)] sm:min-h-7 sm:text-sm [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        selected && "bg-[var(--ds-overlay-selected)] font-medium",
        typeof className === "function" ? className(state) : className,
      )}
      {...props}
    />
  );
}

export function ComboboxGroup(props: ComboboxPrimitive.Group.Props & React.RefAttributes<HTMLDivElement>): React.ReactElement {
  return <ComboboxPrimitive.Group data-slot="combobox-group" {...props} />;
}

export function ComboboxGroupLabel({ className, ...props }: ComboboxPrimitive.GroupLabel.Props & React.RefAttributes<HTMLDivElement>): React.ReactElement {
  return <ComboboxPrimitive.GroupLabel data-slot="combobox-group-label" className={state => cn("px-2 py-1.5 font-medium text-muted-foreground text-xs", typeof className === "function" ? className(state) : className)} {...props} />;
}

export function ComboboxSeparator({ className, ...props }: ComboboxPrimitive.Separator.Props & React.RefAttributes<HTMLDivElement>): React.ReactElement {
  return <ComboboxPrimitive.Separator data-slot="combobox-separator" className={state => cn("mx-2 my-1 h-px bg-border", typeof className === "function" ? className(state) : className)} {...props} />;
}

export function ComboboxEmpty({ className, ...props }: ComboboxPrimitive.Empty.Props & React.RefAttributes<HTMLDivElement>): React.ReactElement {
  return <ComboboxPrimitive.Empty data-slot="combobox-empty" className={state => cn("px-2 py-2 text-xs text-muted-foreground empty:p-0", typeof className === "function" ? className(state) : className)} {...props} />;
}

export { ComboboxPrimitive };
