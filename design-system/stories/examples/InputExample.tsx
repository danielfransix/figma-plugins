import { Input } from "@ds/ui/input";
export function InputExample() {
  return (
    <div className="flex w-[380px] flex-col gap-3 p-2">
      <Input placeholder="Search layers" />
      <Input size="sm" defaultValue="Primary button" />
      <Input size="lg" placeholder="Large input" />
      <Input defaultValue="not-a-token" aria-invalid="true" />
      <Input disabled defaultValue="Disabled" />
    </div>
  );
}
