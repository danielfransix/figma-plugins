import { Label } from "@ds/ui/label";
import { Input } from "@ds/ui/input";
export function LabelExample() {
  return (
    <div className="flex w-[380px] flex-col gap-4 p-2">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="lbl-name">Component name</Label>
        <Input id="lbl-name" placeholder="Button" />
      </div>
      <Label>Plain label</Label>
      <Label className="text-muted-foreground">Muted label</Label>
    </div>
  );
}
