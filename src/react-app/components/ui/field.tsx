import type { ComponentProps } from "react";

export function Field(props: ComponentProps<"div">) {
  return (
    <div
      role="group"
      data-slot="field"
      className="flex w-full flex-col gap-2 data-[invalid=true]:text-destructive"
      {...props}
    />
  );
}

export function FieldLabel(props: ComponentProps<"label">) {
  return <label data-slot="field-label" className="font-medium" {...props} />;
}

export function FieldError(props: ComponentProps<"p">) {
  return <p data-slot="field-error" role="alert" className="text-sm text-destructive" {...props} />;
}
