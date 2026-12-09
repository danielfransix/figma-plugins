import { Checkbox } from "@ds/ui/checkbox";
import { Label } from "@ds/ui/label";
export function CheckboxExample() {
  return (
    <div className="flex w-[380px] flex-col gap-3 p-2">
      <Label><Checkbox /> Unchecked</Label>
      <Label><Checkbox defaultChecked /> Checked</Label>
      <Label><Checkbox indeterminate /> Indeterminate</Label>
      <Label><Checkbox aria-invalid="true" defaultChecked /> Invalid</Label>
      <Label><Checkbox disabled defaultChecked /> Disabled</Label>
    </div>
  );
}
