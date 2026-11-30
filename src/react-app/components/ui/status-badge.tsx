import type { ComponentProps } from "react";
import { cn } from "cn";

export function StatusBadge({
  success = false,
  className,
  ...props
}: ComponentProps<"span"> & { success?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex w-fit rounded-full px-2 py-0.5 text-xs font-medium",
        success ? "bg-success text-success-foreground" : "bg-muted text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}
