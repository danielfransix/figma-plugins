import { Spinner } from "@ds/ui/spinner";
export function SpinnerExample() {
  return (
    <div className="flex w-[380px] items-center gap-4 p-2">
      <Spinner className="size-3" />
      <Spinner className="size-4" />
      <Spinner className="size-6" />
      <Spinner className="size-8 text-muted-foreground" />
      <span className="flex items-center gap-2 text-sm">
        <Spinner className="size-4" /> Generating...
      </span>
    </div>
  );
}
