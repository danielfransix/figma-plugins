import { Button } from "@ds/ui/button";
import { PlusIcon, SettingsIcon } from "@ds/ui/icons";

const variants = ["default", "secondary", "outline", "ghost", "link", "destructive", "destructive-outline"] as const;

// Icon sizes are square and hold an icon, not a label.
export function ButtonExample() {
  return (
    <div className="flex w-[420px] flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {variants.map((variant) => <Button key={variant} variant={variant}>{variant}</Button>)}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs">xs</Button>
        <Button size="sm">sm</Button>
        <Button>default</Button>
        <Button size="lg">lg</Button>
        <Button size="xl">xl</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="icon-xs" aria-label="Add"><PlusIcon /></Button>
        <Button size="icon-sm" aria-label="Add"><PlusIcon /></Button>
        <Button size="icon" aria-label="Settings"><SettingsIcon /></Button>
        <Button size="icon-lg" aria-label="Settings"><SettingsIcon /></Button>
        <Button size="icon-xl" aria-label="Settings"><SettingsIcon /></Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button loading>loading</Button>
        <Button disabled>disabled</Button>
      </div>
      <div className="flex flex-col items-start gap-2 text-left">
        <Button className="w-full">Start chat</Button>
        <Button size="sm"><PlusIcon />Create chat</Button>
        <Button size="xs">Save</Button>
        <Button size="xs" disabled>Save</Button>
        <Button className="w-full" loading>Continuing…</Button>
      </div>
    </div>
  );
}
