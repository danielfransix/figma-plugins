import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  SelectButton,
} from "@ds/ui/select";
const models = [
  { label: "Claude Sonnet", value: "sonnet" },
  { label: "Claude Opus", value: "opus" },
  { label: "Claude Haiku", value: "haiku" },
];
export function SelectExample() {
  return (
    <div className="flex w-[380px] flex-col gap-3 p-2">
      <Select items={models} defaultValue="sonnet">
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {models.map((m) => (
            <SelectItem key={m.value} value={m.value}>
              {m.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <Select items={models}>
        <SelectTrigger size="sm">
          <SelectValue placeholder="Choose a model" />
        </SelectTrigger>
        <SelectPopup>
          {models.map((m) => (
            <SelectItem key={m.value} value={m.value}>
              {m.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <Select items={models} disabled defaultValue="opus">
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          <SelectItem value="opus">Claude Opus</SelectItem>
        </SelectPopup>
      </Select>
      <SelectButton size="lg">Static select button</SelectButton>
    </div>
  );
}
