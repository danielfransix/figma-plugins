import { Textarea } from "@ds/ui/textarea";
export function TextareaExample() {
  return (
    <div className="flex w-[380px] flex-col gap-3 p-2">
      <Textarea placeholder="Describe the component you want..." />
      <Textarea defaultValue="Make the header sticky and add a subtle border." />
      <Textarea disabled defaultValue="Disabled" />
    </div>
  );
}
