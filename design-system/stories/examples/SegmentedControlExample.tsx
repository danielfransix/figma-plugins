import { SegmentedControl, SegmentedControlItem } from "@ds/ui/segmented-control";
export function SegmentedControlExample() {
  return (
    <div className="flex w-[380px] flex-col gap-3 p-2">
      <SegmentedControl>
        <SegmentedControlItem data-checked="">Chat</SegmentedControlItem>
        <SegmentedControlItem>History</SegmentedControlItem>
        <SegmentedControlItem>Settings</SegmentedControlItem>
      </SegmentedControl>
      <SegmentedControl size="sm">
        <SegmentedControlItem>Light</SegmentedControlItem>
        <SegmentedControlItem data-checked="">Dark</SegmentedControlItem>
        <SegmentedControlItem>System</SegmentedControlItem>
      </SegmentedControl>
      <SegmentedControl size="lg">
        <SegmentedControlItem data-checked="">Frames</SegmentedControlItem>
        <SegmentedControlItem disabled>Pages</SegmentedControlItem>
      </SegmentedControl>
    </div>
  );
}
