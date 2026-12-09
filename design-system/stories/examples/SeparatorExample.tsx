import { Separator } from "@ds/ui/separator";
export function SeparatorExample() {
  return (
    <div className="flex w-[380px] flex-col gap-3 p-2 text-sm">
      <span>Above</span>
      <Separator />
      <span>Below</span>
      <div className="flex h-5 items-center gap-3">
        <span>Docs</span>
        <Separator orientation="vertical" />
        <span>Source</span>
        <Separator orientation="vertical" />
        <span>Support</span>
      </div>
    </div>
  );
}
