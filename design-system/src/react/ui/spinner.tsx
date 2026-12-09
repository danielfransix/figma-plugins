import { Loader2Icon } from "@ds/ui/icons";
import type React from "react";
import { cn } from "@ds/lib/utils";

export function Spinner({
  className,
  ...props
}: React.ComponentProps<typeof Loader2Icon>): React.ReactElement {
  return (
    <Loader2Icon
      aria-label="Loading"
      className={cn("animate-spin motion-reduce:animate-none", className)}
      role="status"
      {...props}
    />
  );
}
