import { Switch } from "@ds/ui/switch";
import { Label } from "@ds/ui/label";
export function SwitchExample() {
  return (
    <div className="flex w-[380px] flex-col gap-3 p-2">
      <Label><Switch /> Off</Label>
      <Label><Switch defaultChecked /> On</Label>
      <Label><Switch disabled /> Disabled off</Label>
      <Label><Switch disabled defaultChecked /> Disabled on</Label>
    </div>
  );
}
