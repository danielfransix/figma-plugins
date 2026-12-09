import { Radio, RadioGroup } from "@ds/ui/radio-group";
import { Label } from "@ds/ui/label";
export function RadioGroupExample() {
  return (
    <div className="flex w-[380px] gap-10 p-2">
      <RadioGroup defaultValue="frame">
        <Label><Radio value="frame" /> Selected frame</Label>
        <Label><Radio value="page" /> Whole page</Label>
        <Label><Radio value="file" /> Entire file</Label>
      </RadioGroup>
      <RadioGroup defaultValue="a" disabled>
        <Label><Radio value="a" /> Disabled on</Label>
        <Label><Radio value="b" /> Disabled off</Label>
      </RadioGroup>
    </div>
  );
}
