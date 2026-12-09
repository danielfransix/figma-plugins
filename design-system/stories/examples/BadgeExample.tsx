import { Badge } from "@ds/ui/badge";

export function BadgeExample() {
  return (
    <div className="flex w-[360px] flex-wrap items-center gap-2">
      {(["default", "secondary", "outline", "info", "success", "warning", "error", "destructive"] as const).map((variant) => (
        <Badge key={variant} variant={variant}>{variant}</Badge>
      ))}
    </div>
  );
}
